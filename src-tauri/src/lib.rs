mod audio;
mod config;
mod win32;

use crate::audio::{list_audio_devices, start_audio_engine, SpectrumChannel};
use crate::config::{load_config, save_config, AppConfig, AudioDeviceInfo, MonitorInfo};
use crate::win32::{apply_overlay_window, is_foreground_fullscreen, list_monitors};
use parking_lot::RwLock;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};

pub struct AppState {
    pub config: Arc<RwLock<AppConfig>>,
    pub config_path: PathBuf,
    pub spectrum_channel: SpectrumChannel,
    pub edit_mode: Arc<AtomicBool>,
    pub stop_flag: Arc<AtomicBool>,
}

fn sync_overlay_window(app: &AppHandle, config: &AppConfig, edit_mode: bool) {
    let Some(overlay) = app.get_webview_window("overlay") else {
        return;
    };

    if !config.window.visible {
        let _ = overlay.hide();
        return;
    }

    let monitors = list_monitors();
    let monitor = monitors
        .get(config.window.monitor_index)
        .or_else(|| monitors.first())
        .cloned()
        .unwrap_or(MonitorInfo {
            index: 0,
            name: "Primary".to_string(),
            is_primary: true,
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            work_x: 0,
            work_y: 0,
            work_width: 1920,
            work_height: 1040,
        });

    let _ = overlay.show();

    #[cfg(windows)]
    {
        if let Ok(hwnd) = overlay.hwnd() {
            let _ = apply_overlay_window(
                hwnd.0 as isize,
                &monitor,
                &config.window.layer_mode,
                edit_mode,
                config.window.exclude_from_capture,
            );
        }
    }

    let _ = app.emit_to("overlay", "monitor-updated", &monitor);
}

#[tauri::command]
fn get_config(state: State<'_, AppState>) -> AppConfig {
    state.config.read().clone()
}

#[tauri::command]
fn update_config(
    app: AppHandle,
    state: State<'_, AppState>,
    new_config: AppConfig,
) -> Result<AppConfig, String> {
    let prev_window = state.config.read().window.clone();
    {
        let mut cfg = state.config.write();
        *cfg = new_config.clone();
    }
    let _ = save_config(&state.config_path, &new_config);

    let window_changed = prev_window.visible != new_config.window.visible
        || prev_window.layer_mode != new_config.window.layer_mode
        || prev_window.monitor_index != new_config.window.monitor_index
        || prev_window.exclude_from_capture != new_config.window.exclude_from_capture;

    if window_changed {
        let edit_mode = state.edit_mode.load(Ordering::Relaxed);
        sync_overlay_window(&app, &new_config, edit_mode);
    }

    let _ = app.emit("config-updated", &new_config);
    Ok(new_config)
}

#[tauri::command]
fn get_monitors() -> Vec<MonitorInfo> {
    list_monitors()
}

#[tauri::command]
fn get_audio_devices() -> Vec<AudioDeviceInfo> {
    list_audio_devices()
}

#[tauri::command]
fn subscribe_spectrum(
    state: State<'_, AppState>,
    on_frame: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    let mut ch = state.spectrum_channel.write();
    *ch = Some(on_frame);
    Ok(())
}

#[tauri::command]
fn set_edit_mode(app: AppHandle, state: State<'_, AppState>, enabled: bool) -> Result<bool, String> {
    state.edit_mode.store(enabled, Ordering::Relaxed);
    let cfg = state.config.read().clone();
    sync_overlay_window(&app, &cfg, enabled);
    let _ = app.emit("edit-mode-changed", enabled);
    Ok(enabled)
}

#[tauri::command]
fn get_edit_mode(state: State<'_, AppState>) -> bool {
    state.edit_mode.load(Ordering::Relaxed)
}

#[tauri::command]
fn sync_overlay_now(app: AppHandle, state: State<'_, AppState>) {
    let cfg = state.config.read().clone();
    let edit_mode = state.edit_mode.load(Ordering::Relaxed);
    sync_overlay_window(&app, &cfg, edit_mode);
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_settings = MenuItem::with_id(app, "show_settings", "打开控制台", true, None::<&str>)?;
    let toggle_visible = MenuItem::with_id(app, "toggle_visible", "显示 / 隐藏频谱", true, None::<&str>)?;
    let toggle_layer = MenuItem::with_id(app, "toggle_layer", "切换 置顶层 / 壁纸层", true, None::<&str>)?;
    let toggle_edit = MenuItem::with_id(app, "toggle_edit", "开启 / 锁定 拖拽位置模式", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出 EdgePulse", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_settings,
            &toggle_visible,
            &toggle_layer,
            &toggle_edit,
            &sep,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("EdgePulse - 屏幕边缘音乐频谱")
        .show_menu_on_left_click(false);

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder
        .on_menu_event(|app, event| {
            let state = app.state::<AppState>();
            match event.id.as_ref() {
                "show_settings" => {
                    if let Some(win) = app.get_webview_window("settings") {
                        let _ = win.show();
                        let _ = win.unminimize();
                        let _ = win.set_focus();
                    }
                }
                "toggle_visible" => {
                    let mut cfg = state.config.write();
                    cfg.window.visible = !cfg.window.visible;
                    let cloned = cfg.clone();
                    drop(cfg);
                    let _ = save_config(&state.config_path, &cloned);
                    let edit = state.edit_mode.load(Ordering::Relaxed);
                    sync_overlay_window(app, &cloned, edit);
                    let _ = app.emit("config-updated", &cloned);
                }
                "toggle_layer" => {
                    let mut cfg = state.config.write();
                    cfg.window.layer_mode = if cfg.window.layer_mode == "topmost_overlay" {
                        "desktop_wallpaper".to_string()
                    } else {
                        "topmost_overlay".to_string()
                    };
                    let cloned = cfg.clone();
                    drop(cfg);
                    let _ = save_config(&state.config_path, &cloned);
                    let edit = state.edit_mode.load(Ordering::Relaxed);
                    sync_overlay_window(app, &cloned, edit);
                    let _ = app.emit("config-updated", &cloned);
                }
                "toggle_edit" => {
                    let next = !state.edit_mode.load(Ordering::Relaxed);
                    state.edit_mode.store(next, Ordering::Relaxed);
                    let cfg = state.config.read().clone();
                    sync_overlay_window(app, &cfg, next);
                    let _ = app.emit("edit-mode-changed", next);
                }
                "quit" => {
                    state.stop_flag.store(true, Ordering::Relaxed);
                    app.exit(0);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("settings") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
        })
        .build(app)?;

    Ok(())
}

fn start_fullscreen_watcher(
    app: AppHandle,
    config: Arc<RwLock<AppConfig>>,
    edit_mode: Arc<AtomicBool>,
    stop_flag: Arc<AtomicBool>,
) {
    thread::Builder::new()
        .name("edgepulse-fs-watch".to_string())
        .spawn(move || {
            let mut hidden_by_fs = false;
            while !stop_flag.load(Ordering::Relaxed) {
                thread::sleep(Duration::from_millis(750));
                let cfg = config.read().clone();
                let is_editing = edit_mode.load(Ordering::Relaxed);
                let should_check = cfg.window.visible
                    && cfg.window.fullscreen_auto_hide
                    && cfg.window.layer_mode == "topmost_overlay"
                    && !is_editing;

                if should_check {
                    let fs = is_foreground_fullscreen();
                    if fs && !hidden_by_fs {
                        if let Some(overlay) = app.get_webview_window("overlay") {
                            let _ = overlay.hide();
                        }
                        hidden_by_fs = true;
                    } else if !fs && hidden_by_fs {
                        sync_overlay_window(&app, &cfg, false);
                        hidden_by_fs = false;
                    }
                } else if hidden_by_fs {
                    if cfg.window.visible {
                        sync_overlay_window(&app, &cfg, is_editing);
                    }
                    hidden_by_fs = false;
                }
            }
        })
        .ok();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    env_logger::init();

    tauri::Builder::default()
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| PathBuf::from("."));
            let config_path = config_dir.join("config.json");
            let initial_config = load_config(&config_path);

            let config_arc = Arc::new(RwLock::new(initial_config.clone()));
            let spectrum_channel: SpectrumChannel = Arc::new(RwLock::new(None));
            let edit_mode = Arc::new(AtomicBool::new(false));
            let stop_flag = Arc::new(AtomicBool::new(false));

            app.manage(AppState {
                config: config_arc.clone(),
                config_path,
                spectrum_channel: spectrum_channel.clone(),
                edit_mode: edit_mode.clone(),
                stop_flag: stop_flag.clone(),
            });

            // Setup system tray
            let _ = setup_tray(app.handle());

            // Configure overlay window on startup
            sync_overlay_window(app.handle(), &initial_config, false);

            // Start WASAPI Loopback + FFT background thread
            start_audio_engine(config_arc.clone(), spectrum_channel, stop_flag.clone());

            // Start fullscreen auto-hide watcher
            start_fullscreen_watcher(
                app.handle().clone(),
                config_arc,
                edit_mode,
                stop_flag,
            );

            // Clicking close on settings window hides to tray instead of quitting
            if let Some(settings_win) = app.get_webview_window("settings") {
                let win_clone = settings_win.clone();
                settings_win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = win_clone.hide();
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            update_config,
            get_monitors,
            get_audio_devices,
            subscribe_spectrum,
            set_edit_mode,
            get_edit_mode,
            sync_overlay_now,
        ])
        .run(tauri::generate_context!())
        .expect("error while running EdgePulse");
}
