use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EdgeFlags {
    pub top: bool,
    pub bottom: bool,
    pub left: bool,
    pub right: bool,
}

impl Default for EdgeFlags {
    fn default() -> Self {
        Self {
            top: true,
            bottom: true,
            left: true,
            right: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub rotation_deg: f64,
}

impl Default for FreeRect {
    fn default() -> Self {
        Self {
            x: 240.0,
            y: 680.0,
            width: 800.0,
            height: 180.0,
            rotation_deg: 0.0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutConfig {
    /// "edge_docked" | "free_placement"
    pub mode: String,
    pub edges: EdgeFlags,
    pub avoid_taskbar: bool,
    pub thickness_px: f64,
    pub margin_px: f64,
    pub length_ratio: f64,
    /// "center" | "start" | "end"
    pub alignment: String,
    /// "inward" | "outward" | "both"
    pub direction: String,
    pub corner_radius_px: f64,
    pub mirror: bool,
    pub free_rect: FreeRect,
}

impl Default for LayoutConfig {
    fn default() -> Self {
        Self {
            mode: "edge_docked".to_string(),
            edges: EdgeFlags::default(),
            avoid_taskbar: true,
            thickness_px: 72.0,
            margin_px: 0.0,
            length_ratio: 1.0,
            alignment: "center".to_string(),
            direction: "inward".to_string(),
            corner_radius_px: 12.0,
            mirror: true,
            free_rect: FreeRect::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceConfig {
    /// "bars" | "glow" | "wave" | "led" | "particles"
    pub effect_type: String,
    /// Optional overlay particles on top of primary effect
    pub enable_particles_overlay: bool,
    pub opacity: f64,
    pub glow_intensity: f64,
    pub color_preset: String,
    pub gradient_stops: Vec<String>,
    pub hue_shift_speed: f64,
    pub bar_gap_px: f64,
    pub bar_radius_px: f64,
    pub led_segment_height_px: f64,
    pub peak_fall_speed: f64,
    pub wave_layers: u32,
    pub particle_density: f64,
}

impl Default for AppearanceConfig {
    fn default() -> Self {
        Self {
            effect_type: "bars".to_string(),
            enable_particles_overlay: false,
            opacity: 0.92,
            glow_intensity: 0.72,
            color_preset: "cyber_neon".to_string(),
            gradient_stops: vec![
                "#00F5FF".to_string(),
                "#7B2FFF".to_string(),
                "#FF2A85".to_string(),
            ],
            hue_shift_speed: 18.0,
            bar_gap_px: 3.0,
            bar_radius_px: 4.0,
            led_segment_height_px: 6.0,
            peak_fall_speed: 0.35,
            wave_layers: 2,
            particle_density: 0.55,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioConfig {
    /// "default" or specific WASAPI endpoint ID
    pub device_id: String,
    pub band_count: usize,
    pub min_freq_hz: f32,
    pub max_freq_hz: f32,
    pub gain: f32,
    pub auto_gain: bool,
    pub attack: f32,
    pub decay: f32,
    pub silence_timeout_sec: f32,
    /// "fade_out" | "ambient_breath" | "static_baseline"
    pub silence_behavior: String,
    pub demo_mode: bool,
}

impl Default for AudioConfig {
    fn default() -> Self {
        Self {
            device_id: "default".to_string(),
            band_count: 64,
            min_freq_hz: 24.0,
            max_freq_hz: 16000.0,
            gain: 1.35,
            auto_gain: true,
            attack: 0.78,
            decay: 0.14,
            silence_timeout_sec: 6.0,
            silence_behavior: "ambient_breath".to_string(),
            demo_mode: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowConfig {
    pub visible: bool,
    /// "topmost_overlay" | "desktop_wallpaper"
    pub layer_mode: String,
    pub monitor_index: usize,
    pub target_fps: u32,
    pub fullscreen_auto_hide: bool,
    pub exclude_from_capture: bool,
}

impl Default for WindowConfig {
    fn default() -> Self {
        Self {
            visible: true,
            layer_mode: "topmost_overlay".to_string(),
            monitor_index: 0,
            target_fps: 60,
            fullscreen_auto_hide: true,
            exclude_from_capture: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub version: u32,
    pub audio: AudioConfig,
    pub window: WindowConfig,
    pub layout: LayoutConfig,
    pub appearance: AppearanceConfig,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            version: 1,
            audio: AudioConfig::default(),
            window: WindowConfig::default(),
            layout: LayoutConfig::default(),
            appearance: AppearanceConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub index: usize,
    pub name: String,
    pub is_primary: bool,
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_width: i32,
    pub work_height: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

pub fn load_config(path: &PathBuf) -> AppConfig {
    if let Ok(content) = fs::read_to_string(path) {
        if let Ok(cfg) = serde_json::from_str::<AppConfig>(&content) {
            return cfg;
        }
    }
    AppConfig::default()
}

pub fn save_config(path: &PathBuf, config: &AppConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create config dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("Failed to serialize config: {e}"))?;
    fs::write(path, json).map_err(|e| format!("Failed to write config: {e}"))?;
    Ok(())
}
