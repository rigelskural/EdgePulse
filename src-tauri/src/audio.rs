use crate::config::{AppConfig, AudioDeviceInfo};
use parking_lot::RwLock;
use realfft::RealFftPlanner;
use std::f32::consts::PI;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};
use tauri::ipc::{Channel, InvokeResponseBody};

#[cfg(windows)]
use windows::{
    core::{GUID, PCWSTR, PWSTR},
    Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
    Win32::Media::Audio::{
        eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDevice, IMMDeviceEnumerator,
        MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK, DEVICE_STATE_ACTIVE, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
        WAVE_FORMAT_PCM,
    },
    Win32::Media::KernelStreaming::{KSDATAFORMAT_SUBTYPE_PCM, WAVE_FORMAT_EXTENSIBLE},
    Win32::Media::Multimedia::{KSDATAFORMAT_SUBTYPE_IEEE_FLOAT, WAVE_FORMAT_IEEE_FLOAT},
    Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED, STGM_READ,
    },
    Win32::System::Com::StructuredStorage::PropVariantClear,
};

const FFT_SIZE: usize = 2048;

pub type SpectrumChannel = Arc<RwLock<Option<Channel<InvokeResponseBody>>>>;

pub fn list_audio_devices() -> Vec<AudioDeviceInfo> {
    #[cfg(windows)]
    {
        unsafe { list_audio_devices_win() }
    }
    #[cfg(not(windows))]
    {
        vec![AudioDeviceInfo {
            id: "default".to_string(),
            name: "Default Output".to_string(),
            is_default: true,
        }]
    }
}

#[cfg(windows)]
unsafe fn pwstr_to_string(pwstr: PWSTR) -> String {
    if pwstr.is_null() {
        return String::new();
    }
    let s = pwstr.to_string().unwrap_or_default();
    CoTaskMemFree(Some(pwstr.0 as *const _));
    s
}

#[cfg(windows)]
unsafe fn get_device_friendly_name(device: &IMMDevice) -> String {
    if let Ok(store) = device.OpenPropertyStore(STGM_READ) {
        if let Ok(mut prop) = store.GetValue(&PKEY_Device_FriendlyName) {
            let text = prop.to_string();
            let _ = PropVariantClear(&mut prop);
            if !text.is_empty() {
                return text;
            }
        }
    }
    "Unknown Audio Output".to_string()
}

#[cfg(windows)]
unsafe fn list_audio_devices_win() -> Vec<AudioDeviceInfo> {
    let mut result = vec![AudioDeviceInfo {
        id: "default".to_string(),
        name: "跟随系统默认输出（自动切换）".to_string(),
        is_default: true,
    }];

    let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
    let need_uninit = hr.is_ok();

    let enumerator: Result<IMMDeviceEnumerator, _> =
        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL);
    if let Ok(enumerator) = enumerator {
        let default_id = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .ok()
            .and_then(|dev| dev.GetId().ok().map(|p| pwstr_to_string(p)))
            .unwrap_or_default();

        if let Ok(collection) = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) {
            if let Ok(count) = collection.GetCount() {
                for i in 0..count {
                    if let Ok(device) = collection.Item(i) {
                        let id = device
                            .GetId()
                            .ok()
                            .map(|p| pwstr_to_string(p))
                            .unwrap_or_default();
                        if !id.is_empty() {
                            let name = get_device_friendly_name(&device);
                            let is_def = id == default_id;
                            result.push(AudioDeviceInfo {
                                id,
                                name,
                                is_default: is_def,
                            });
                        }
                    }
                }
            }
        }
    }

    if need_uninit {
        CoUninitialize();
    }
    result
}

pub fn start_audio_engine(
    config: Arc<RwLock<AppConfig>>,
    channel: SpectrumChannel,
    stop_flag: Arc<AtomicBool>,
) {
    thread::Builder::new()
        .name("edgepulse-audio".to_string())
        .spawn(move || {
            #[cfg(windows)]
            {
                run_audio_loop_win(config, channel, stop_flag);
            }
            #[cfg(not(windows))]
            {
                let _ = (config, channel, stop_flag);
            }
        })
        .expect("Failed to spawn audio thread");
}

#[cfg(windows)]
struct WasapiSession {
    audio_client: IAudioClient,
    capture_client: IAudioCaptureClient,
    sample_rate: u32,
    channels: usize,
    bits_per_sample: u16,
    is_float: bool,
    endpoint_id: String,
}

#[cfg(windows)]
impl Drop for WasapiSession {
    fn drop(&mut self) {
        unsafe {
            let _ = self.audio_client.Stop();
        }
    }
}

#[cfg(windows)]
unsafe fn open_wasapi_loopback(
    enumerator: &IMMDeviceEnumerator,
    requested_device_id: &str,
) -> Option<WasapiSession> {
    let device: IMMDevice = if requested_device_id == "default" || requested_device_id.is_empty() {
        enumerator.GetDefaultAudioEndpoint(eRender, eConsole).ok()?
    } else {
        let wide: Vec<u16> = requested_device_id
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        enumerator
            .GetDevice(PCWSTR::from_raw(wide.as_ptr()))
            .or_else(|_| enumerator.GetDefaultAudioEndpoint(eRender, eConsole))
            .ok()?
    };

    let endpoint_id = device
        .GetId()
        .ok()
        .map(|p| pwstr_to_string(p))
        .unwrap_or_default();

    let audio_client: IAudioClient = device.Activate(CLSCTX_ALL, None).ok()?;
    let mix_fmt_ptr: *mut WAVEFORMATEX = audio_client.GetMixFormat().ok()?;
    if mix_fmt_ptr.is_null() {
        return None;
    }

    let mix_fmt = *mix_fmt_ptr;
    let sample_rate = mix_fmt.nSamplesPerSec;
    let channels = (mix_fmt.nChannels as usize).max(1);
    let bits_per_sample = mix_fmt.wBitsPerSample;

    let is_float = if mix_fmt.wFormatTag as u32 == WAVE_FORMAT_IEEE_FLOAT {
        true
    } else if mix_fmt.wFormatTag as u32 == WAVE_FORMAT_PCM {
        false
    } else if mix_fmt.wFormatTag as u32 == WAVE_FORMAT_EXTENSIBLE {
        let ext = *(mix_fmt_ptr as *const WAVEFORMATEXTENSIBLE);
        let sub_format: GUID = std::ptr::addr_of!(ext.SubFormat).read_unaligned();
        sub_format == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT || sub_format != KSDATAFORMAT_SUBTYPE_PCM
    } else {
        bits_per_sample == 32
    };

    // 50ms buffer duration in 100-nanosecond units
    let buffer_duration: i64 = 500_000;
    let init_res = audio_client.Initialize(
        AUDCLNT_SHAREMODE_SHARED,
        AUDCLNT_STREAMFLAGS_LOOPBACK,
        buffer_duration,
        0,
        mix_fmt_ptr,
        None,
    );
    CoTaskMemFree(Some(mix_fmt_ptr as *const _));

    if init_res.is_err() {
        return None;
    }

    let capture_client: IAudioCaptureClient = audio_client.GetService().ok()?;
    if audio_client.Start().is_err() {
        return None;
    }

    Some(WasapiSession {
        audio_client,
        capture_client,
        sample_rate,
        channels,
        bits_per_sample,
        is_float,
        endpoint_id,
    })
}

#[cfg(windows)]
unsafe fn drain_wasapi_into_ring(
    session: &WasapiSession,
    ring: &mut [f32; FFT_SIZE],
    write_pos: &mut usize,
) -> Result<bool, ()> {
    let mut got_audio = false;
    loop {
        let packet_len = match session.capture_client.GetNextPacketSize() {
            Ok(n) => n,
            Err(_) => return Err(()),
        };
        if packet_len == 0 {
            break;
        }

        let mut data_ptr: *mut u8 = std::ptr::null_mut();
        let mut num_frames: u32 = 0;
        let mut flags: u32 = 0;

        if session
            .capture_client
            .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
            .is_err()
        {
            return Err(());
        }

        let is_silent = (flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0 || data_ptr.is_null();
        let frames = num_frames as usize;

        if is_silent {
            for _ in 0..frames {
                ring[*write_pos] = 0.0;
                *write_pos = (*write_pos + 1) % FFT_SIZE;
            }
        } else {
            let ch = session.channels;
            let bytes_per_sample = (session.bits_per_sample / 8) as usize;
            let frame_bytes = ch * bytes_per_sample;
            if frame_bytes > 0 {
                let raw = std::slice::from_raw_parts(data_ptr, frames * frame_bytes);
                for f in 0..frames {
                    let mut sum = 0.0f32;
                    for c in 0..ch {
                        let off = f * frame_bytes + c * bytes_per_sample;
                        let sample = if session.is_float && bytes_per_sample == 4 {
                            f32::from_le_bytes([raw[off], raw[off + 1], raw[off + 2], raw[off + 3]])
                        } else if bytes_per_sample == 2 {
                            let v = i16::from_le_bytes([raw[off], raw[off + 1]]);
                            v as f32 / 32768.0
                        } else if bytes_per_sample == 4 {
                            let v = i32::from_le_bytes([
                                raw[off],
                                raw[off + 1],
                                raw[off + 2],
                                raw[off + 3],
                            ]);
                            v as f32 / 2147483648.0
                        } else {
                            0.0
                        };
                        sum += sample;
                    }
                    let mono = sum / ch as f32;
                    if mono.abs() > 1e-4 {
                        got_audio = true;
                    }
                    ring[*write_pos] = mono;
                    *write_pos = (*write_pos + 1) % FFT_SIZE;
                }
            }
        }

        if session.capture_client.ReleaseBuffer(num_frames).is_err() {
            return Err(());
        }
    }
    Ok(got_audio)
}

#[cfg(windows)]
fn run_audio_loop_win(
    config_lock: Arc<RwLock<AppConfig>>,
    channel_lock: SpectrumChannel,
    stop_flag: Arc<AtomicBool>,
) {
    unsafe {
        let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let need_uninit = hr.is_ok();

        let enumerator: Option<IMMDeviceEnumerator> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok();

        let mut planner = RealFftPlanner::<f32>::new();
        let r2c = planner.plan_fft_forward(FFT_SIZE);
        let mut fft_input = r2c.make_input_vec();
        let mut fft_output = r2c.make_output_vec();
        let mut scratch = r2c.make_scratch_vec();

        // Precompute Hann window
        let hann: Vec<f32> = (0..FFT_SIZE)
            .map(|i| 0.5 * (1.0 - (2.0 * PI * i as f32 / (FFT_SIZE as f32 - 1.0)).cos()))
            .collect();

        let mut ring = [0.0f32; FFT_SIZE];
        let mut write_pos: usize = 0;

        let mut smoothed_bands: Vec<f32> = vec![0.0; 128];
        let mut agc_peak: f32 = 0.25;
        let mut last_sound_time = Instant::now() - Duration::from_secs(10);
        let mut last_packet_time = Instant::now() - Duration::from_secs(10);
        let mut was_silent = true;
        let mut last_device_check = Instant::now();
        let mut active_requested_id = String::new();
        let mut session: Option<WasapiSession> = None;
        let start_time = Instant::now();

        while !stop_flag.load(Ordering::Relaxed) {
            let loop_start = Instant::now();

            let (audio_cfg, target_fps) = {
                let cfg = config_lock.read();
                (cfg.audio.clone(), cfg.window.target_fps.clamp(20, 144))
            };

            let band_count = audio_cfg.band_count.clamp(16, 128);
            if smoothed_bands.len() != band_count {
                smoothed_bands.resize(band_count, 0.0);
            }

            let frame_duration = Duration::from_secs_f64(1.0 / target_fps as f64);

            // Check if requested device changed or default device switched
            if !audio_cfg.demo_mode {
                let should_check_default = last_device_check.elapsed() >= Duration::from_millis(600);
                if session.is_none()
                    || active_requested_id != audio_cfg.device_id
                    || should_check_default
                {
                    if should_check_default {
                        last_device_check = Instant::now();
                    }
                    if let Some(ref en) = enumerator {
                        let need_reopen = if session.is_none() || active_requested_id != audio_cfg.device_id {
                            true
                        } else if audio_cfg.device_id == "default" {
                            // Check if default endpoint ID changed
                            let current_default_id = en
                                .GetDefaultAudioEndpoint(eRender, eConsole)
                                .ok()
                                .and_then(|d| d.GetId().ok().map(|p| pwstr_to_string(p)))
                                .unwrap_or_default();
                            session
                                .as_ref()
                                .map(|s| !current_default_id.is_empty() && s.endpoint_id != current_default_id)
                                .unwrap_or(true)
                        } else {
                            false
                        };

                        if need_reopen {
                            session = open_wasapi_loopback(en, &audio_cfg.device_id);
                            active_requested_id = audio_cfg.device_id.clone();
                            ring.fill(0.0);
                        }
                    }
                }
            }

            let mut bass_energy: f32 = 0.0;
            let mut peak_level: f32 = 0.0;
            let mut is_silent = false;

            if audio_cfg.demo_mode {
                // Smooth synthetic music beat animation for silent preview
                let t = start_time.elapsed().as_secs_f32();
                let beat = ((t * 2.15 * PI).sin() * 0.5 + 0.5).powf(2.2);
                let sub_beat = ((t * 4.3 * PI + 0.8).sin() * 0.5 + 0.5).powf(3.0);
                for i in 0..band_count {
                    let frac = i as f32 / band_count as f32;
                    let low_boost = (-((frac - 0.12) * 5.0).powi(2)).exp() * (0.55 + 0.45 * beat);
                    let mid_wave =
                        ((frac * 9.0 - t * 3.6).sin() * 0.5 + 0.5) * (0.28 + 0.35 * sub_beat);
                    let high_sparkle =
                        ((frac * 23.0 + t * 6.5).cos() * 0.5 + 0.5) * 0.22 * (1.0 - frac * 0.3);
                    let val = ((low_boost + mid_wave + high_sparkle) * audio_cfg.gain * 0.72)
                        .clamp(0.0, 1.0);
                    let alpha = if val > smoothed_bands[i] {
                        audio_cfg.attack.clamp(0.05, 0.99)
                    } else {
                        audio_cfg.decay.clamp(0.03, 0.95)
                    };
                    smoothed_bands[i] = smoothed_bands[i] + (val - smoothed_bands[i]) * alpha;
                    if smoothed_bands[i] > peak_level {
                        peak_level = smoothed_bands[i];
                    }
                    if i < (band_count / 6).max(2) {
                        bass_energy += smoothed_bands[i];
                    }
                }
                bass_energy = (bass_energy / (band_count / 6).max(2) as f32).clamp(0.0, 1.0);
                last_sound_time = Instant::now();
            } else {
                let mut sample_rate = 48000.0f32;
                let mut had_audio_packet = false;

                if let Some(ref sess) = session {
                    sample_rate = sess.sample_rate.max(8000) as f32;
                    match drain_wasapi_into_ring(sess, &mut ring, &mut write_pos) {
                        Ok(got_audio) => {
                            had_audio_packet = got_audio;
                            if got_audio {
                                last_packet_time = Instant::now();
                                last_sound_time = Instant::now();
                            }
                        }
                        Err(_) => {
                            // Device invalidated or disconnected
                            session = None;
                            ring.fill(0.0);
                        }
                    }
                }

                // Only decay ring buffer when WASAPI has genuinely stopped delivering audio (>60ms)
                // Avoids 10-20ms WASAPI packet cadence jitter causing micro-flickers at 60/120fps.
                if !had_audio_packet && last_packet_time.elapsed() >= Duration::from_millis(60) {
                    for s in ring.iter_mut() {
                        *s *= 0.90;
                    }
                }

                // Copy chronological ring buffer with Hann window
                for i in 0..FFT_SIZE {
                    let idx = (write_pos + i) % FFT_SIZE;
                    fft_input[i] = ring[idx] * hann[i];
                }

                if r2c
                    .process_with_scratch(&mut fft_input, &mut fft_output, &mut scratch)
                    .is_ok()
                {
                    let nyquist = sample_rate * 0.5;
                    let min_f = audio_cfg.min_freq_hz.clamp(16.0, 400.0);
                    let max_f = audio_cfg.max_freq_hz.clamp(min_f + 500.0, nyquist.min(20000.0));
                    let log_min = min_f.ln();
                    let log_max = max_f.ln();
                    let bin_hz = sample_rate / FFT_SIZE as f32;
                    let max_bin = fft_output.len() - 1;

                    let mut raw_bands = vec![0.0f32; band_count];
                    let mut frame_max = 0.0f32;

                    for b in 0..band_count {
                        let f0 = (log_min + (log_max - log_min) * (b as f32 / band_count as f32)).exp();
                        let f1 = (log_min + (log_max - log_min) * ((b + 1) as f32 / band_count as f32)).exp();

                        let mut start_bin = ((f0 / bin_hz).floor() as usize).clamp(1, max_bin);
                        let mut end_bin = ((f1 / bin_hz).ceil() as usize).clamp(start_bin, max_bin);
                        if end_bin < start_bin {
                            std::mem::swap(&mut start_bin, &mut end_bin);
                        }

                        let mut mag_sum = 0.0f32;
                        let mut mag_peak = 0.0f32;
                        let count = (end_bin - start_bin + 1) as f32;
                        for k in start_bin..=end_bin {
                            let c = fft_output[k];
                            let m = (c.re * c.re + c.im * c.im).sqrt() / (FFT_SIZE as f32 * 0.25);
                            mag_sum += m;
                            if m > mag_peak {
                                mag_peak = m;
                            }
                        }
                        let mag = mag_sum / count * 0.55 + mag_peak * 0.45;

                        // Perceptual frequency tilt: gently boost mids & highs so highs stay expressive
                        let frac = b as f32 / band_count as f32;
                        let tilt = 0.72 + frac.powf(0.85) * 1.45;
                        // Logarithmic loudness compression
                        let perceptual = (1.0 + mag * tilt * 24.0).ln() / (1.0 + 24.0f32).ln();
                        raw_bands[b] = perceptual;
                        if perceptual > frame_max {
                            frame_max = perceptual;
                        }
                    }

                    // Dynamic AGC & sensitive sound-activity tracking (keeps empty beats alive)
                    if frame_max > 0.0025 {
                        last_sound_time = Instant::now();
                        if audio_cfg.auto_gain {
                            if frame_max > agc_peak {
                                agc_peak = agc_peak * 0.75 + frame_max * 0.25;
                            } else {
                                agc_peak = (agc_peak * 0.994).max(0.18);
                            }
                        }
                    } else {
                        agc_peak = (agc_peak * 0.996).max(0.22);
                    }

                    let agc_scale = if audio_cfg.auto_gain {
                        (0.88 / agc_peak.max(0.18)).clamp(0.65, 2.8)
                    } else {
                        1.0
                    };

                    // Frame-rate normalized attack/decay so 60fps & 120fps feel identical and smooth
                    let fps_scale = 60.0 / target_fps as f32;
                    let base_attack = audio_cfg.attack.clamp(0.08, 0.98);
                    let base_decay = audio_cfg.decay.clamp(0.03, 0.85);
                    let attack = 1.0 - (1.0 - base_attack).powf(fps_scale);
                    let decay = 1.0 - (1.0 - base_decay).powf(fps_scale);
                    let bass_bins = (band_count / 6).max(2);

                    for b in 0..band_count {
                        let target = (raw_bands[b] * agc_scale * audio_cfg.gain).clamp(0.0, 1.0);
                        let alpha = if target > smoothed_bands[b] {
                            attack
                        } else {
                            // Softer landing near the baseline so empty beats glide smoothly instead of snapping to 0
                            let tail_factor = 0.45 + 0.55 * smoothed_bands[b].min(1.0);
                            decay * tail_factor
                        };
                        let next = smoothed_bands[b] + (target - smoothed_bands[b]) * alpha;
                        smoothed_bands[b] = if next < 0.0015 { 0.0 } else { next };

                        if smoothed_bands[b] > peak_level {
                            peak_level = smoothed_bands[b];
                        }
                        if b < bass_bins {
                            bass_energy += smoothed_bands[b];
                        }
                    }
                    bass_energy = (bass_energy / bass_bins as f32).clamp(0.0, 1.0);

                    // Hysteresis silence detection: prevents flashing during musical rests / empty beats
                    let silence_elapsed = last_sound_time.elapsed().as_secs_f32();
                    let min_timeout = audio_cfg.silence_timeout_sec.max(1.5);
                    if was_silent {
                        // Wake up immediately when real sound arrives
                        if frame_max > 0.004 || peak_level > 0.02 {
                            was_silent = false;
                        }
                    } else if silence_elapsed >= min_timeout && peak_level < 0.01 {
                        was_silent = true;
                    }
                    is_silent = was_silent;
                }
            }

            // Pack ultra-compact binary packet: [bass, peak, is_silent, band_count, ...bands]
            let mut payload = Vec::with_capacity(4 + band_count);
            payload.push((bass_energy * 255.0).round() as u8);
            payload.push((peak_level * 255.0).round() as u8);
            payload.push(if is_silent { 1 } else { 0 });
            payload.push(band_count as u8);
            for &v in &smoothed_bands[..band_count] {
                payload.push((v * 255.0).round() as u8);
            }

            // Push via Tauri binary channel if subscribed
            {
                let ch_guard = channel_lock.read();
                if let Some(ref ch) = *ch_guard {
                    let _ = ch.send(InvokeResponseBody::Raw(payload));
                }
            }

            let elapsed = loop_start.elapsed();
            if elapsed < frame_duration {
                thread::sleep(frame_duration - elapsed);
            }
        }

        drop(session);
        if need_uninit {
            CoUninitialize();
        }
    }
}
