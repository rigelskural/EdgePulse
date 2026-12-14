use crate::config::MonitorInfo;

#[cfg(windows)]
use windows::{
    core::w,
    Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT, WPARAM},
    Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, MonitorFromWindow, ScreenToClient, HDC, HMONITOR,
        MONITORINFO, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST,
    },
    Win32::System::Threading::GetCurrentProcessId,
    Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
    },
    Win32::UI::WindowsAndMessaging::{
        EnumWindows, FindWindowExW, FindWindowW, GetClassNameW, GetForegroundWindow,
        GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
        SendMessageTimeoutW, SetParent, SetWindowDisplayAffinity, SetWindowLongPtrW, SetWindowPos,
        GWL_EXSTYLE, GWL_STYLE, HWND_TOPMOST, MONITORINFOF_PRIMARY, SMTO_NORMAL, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_SHOWWINDOW, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WS_CHILD,
        WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        WS_POPUP,
    },
};

pub fn list_monitors() -> Vec<MonitorInfo> {
    #[cfg(windows)]
    unsafe {
        list_monitors_win()
    }
    #[cfg(not(windows))]
    {
        vec![MonitorInfo {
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
        }]
    }
}

#[cfg(windows)]
unsafe fn list_monitors_win() -> Vec<MonitorInfo> {
    unsafe extern "system" fn callback(
        hmonitor: HMONITOR,
        _hdc: HDC,
        _rect: *mut RECT,
        data: LPARAM,
    ) -> BOOL {
        let monitors = &mut *(data.0 as *mut Vec<MonitorInfo>);
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmonitor, &mut info.monitorInfo as *mut _ as *mut _).as_bool() {
            let r = info.monitorInfo.rcMonitor;
            let w = info.monitorInfo.rcWork;
            let is_primary = (info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY) != 0;
            let raw_name = &info.szDevice;
            let end = raw_name.iter().position(|&c| c == 0).unwrap_or(raw_name.len());
            let dev_name = String::from_utf16_lossy(&raw_name[..end]);
            let idx = monitors.len();
            let label = if is_primary {
                format!(
                    "主显示器 {} ({}×{})",
                    idx + 1,
                    r.right - r.left,
                    r.bottom - r.top
                )
            } else {
                format!(
                    "副显示器 {} ({}×{}) [{}]",
                    idx + 1,
                    r.right - r.left,
                    r.bottom - r.top,
                    dev_name
                )
            };
            monitors.push(MonitorInfo {
                index: idx,
                name: label,
                is_primary,
                x: r.left,
                y: r.top,
                width: r.right - r.left,
                height: r.bottom - r.top,
                work_x: w.left,
                work_y: w.top,
                work_width: w.right - w.left,
                work_height: w.bottom - w.top,
            });
        }
        BOOL(1)
    }

    let mut monitors: Vec<MonitorInfo> = Vec::new();
    let _ = EnumDisplayMonitors(
        HDC::default(),
        None,
        Some(callback),
        LPARAM(&mut monitors as *mut Vec<MonitorInfo> as isize),
    );
    monitors.sort_by_key(|m| !m.is_primary);
    for (i, m) in monitors.iter_mut().enumerate() {
        m.index = i;
    }
    monitors
}

#[cfg(windows)]
struct WallpaperTarget {
    parent: HWND,
    insert_after: Option<HWND>,
}

/// Resolves the Desktop Wallpaper Layer parent window.
/// Supports both Windows 11 24H2+ (child layer inside Progman between SHELLDLL_DefView and WorkerW)
/// and legacy Windows 10 / Win11 23H2 (top-level WorkerW sibling behind SHELLDLL_DefView).
#[cfg(windows)]
unsafe fn find_wallpaper_target() -> Option<WallpaperTarget> {
    let progman = FindWindowW(w!("Progman"), None).ok()?;
    if progman.0.is_null() {
        return None;
    }

    let mut result: usize = 0;
    let _ = SendMessageTimeoutW(
        progman,
        0x052C,
        WPARAM(0x0000_000D),
        LPARAM(0x0000_0001),
        SMTO_NORMAL,
        1000,
        Some(&mut result),
    );

    let def_view_in_progman = FindWindowExW(progman, HWND::default(), w!("SHELLDLL_DefView"), None)
        .ok()
        .filter(|h| !h.0.is_null());
    let worker_in_progman = FindWindowExW(progman, HWND::default(), w!("WorkerW"), None)
        .ok()
        .filter(|h| !h.0.is_null());

    if let (Some(def_view), Some(_worker)) = (def_view_in_progman, worker_in_progman) {
        return Some(WallpaperTarget {
            parent: progman,
            insert_after: Some(def_view),
        });
    }

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let out = &mut *(lparam.0 as *mut Option<HWND>);
        if let Ok(def_view) = FindWindowExW(hwnd, HWND::default(), w!("SHELLDLL_DefView"), None) {
            if !def_view.0.is_null() {
                if let Ok(worker) = FindWindowExW(HWND::default(), hwnd, w!("WorkerW"), None) {
                    if !worker.0.is_null() {
                        *out = Some(worker);
                        return BOOL(0);
                    }
                }
            }
        }
        BOOL(1)
    }

    let mut legacy_worker: Option<HWND> = None;
    let _ = EnumWindows(
        Some(enum_cb),
        LPARAM(&mut legacy_worker as *mut Option<HWND> as isize),
    );

    legacy_worker.map(|w| WallpaperTarget {
        parent: w,
        insert_after: None,
    })
}

pub fn apply_overlay_window(
    hwnd_raw: isize,
    monitor: &MonitorInfo,
    layer_mode: &str,
    edit_mode: bool,
    exclude_from_capture: bool,
) -> Result<(), String> {
    #[cfg(windows)]
    unsafe {
        let hwnd = HWND(hwnd_raw as *mut std::ffi::c_void);
        if hwnd.0.is_null() {
            return Err("Invalid overlay HWND".to_string());
        }

        let affinity = if exclude_from_capture {
            WDA_EXCLUDEFROMCAPTURE
        } else {
            WDA_NONE
        };
        let _ = SetWindowDisplayAffinity(hwnd, affinity);

        let use_wallpaper_layer = layer_mode == "desktop_wallpaper" && !edit_mode;

        if use_wallpaper_layer {
            if let Some(target) = find_wallpaper_target() {
                let mut style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
                style &= !WS_POPUP.0;
                style |= WS_CHILD.0;
                SetWindowLongPtrW(hwnd, GWL_STYLE, style as isize);

                let mut ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
                ex_style |= WS_EX_LAYERED.0
                    | WS_EX_TRANSPARENT.0
                    | WS_EX_TOOLWINDOW.0
                    | WS_EX_NOACTIVATE.0;
                ex_style &= !WS_EX_TOPMOST.0;
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style as isize);

                let _ = SetParent(hwnd, target.parent);

                let mut pt = POINT {
                    x: monitor.x,
                    y: monitor.y,
                };
                let _ = ScreenToClient(target.parent, &mut pt);

                let insert_after = target.insert_after.unwrap_or(HWND::default());
                let _ = SetWindowPos(
                    hwnd,
                    insert_after,
                    pt.x,
                    pt.y,
                    monitor.width,
                    monitor.height,
                    SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
                );
                return Ok(());
            }
        }

        // Topmost Overlay Mode (also used during Edit Layout Mode)
        let _ = SetParent(hwnd, HWND::default());

        let mut style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        style &= !WS_CHILD.0;
        style |= WS_POPUP.0;
        SetWindowLongPtrW(hwnd, GWL_STYLE, style as isize);

        let mut ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        ex_style |= WS_EX_LAYERED.0 | WS_EX_TOOLWINDOW.0 | WS_EX_TOPMOST.0;
        if edit_mode {
            ex_style &= !WS_EX_TRANSPARENT.0;
            ex_style &= !WS_EX_NOACTIVATE.0;
        } else {
            ex_style |= WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0;
        }
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex_style as isize);

        // CRITICAL: Keep topmost popup 1px shorter than full monitor height so Windows Shell
        // NEVER classifies our overlay as a fullscreen app (which would cause taskbar flickering
        // and false QUNS_BUSY fullscreen triggers).
        let safe_height = (monitor.height - 1).max(100);

        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            monitor.x,
            monitor.y,
            monitor.width,
            safe_height,
            SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_SHOWWINDOW,
        );
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (hwnd_raw, monitor, layer_mode, edit_mode, exclude_from_capture);
        Ok(())
    }
}

/// Detects whether an *external* foreground application is truly fullscreen
/// (e.g., fullscreen game, fullscreen video player, or presentation).
/// Explicitly excludes our own process and Windows desktop/taskbar shell windows.
pub fn is_foreground_fullscreen() -> bool {
    #[cfg(windows)]
    unsafe {
        // 1. Direct3D exclusive fullscreen or active presentation mode
        if let Ok(state) = SHQueryUserNotificationState() {
            if state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_PRESENTATION_MODE {
                return true;
            }
        }

        // 2. Borderless fullscreen foreground window check
        let fg = GetForegroundWindow();
        if fg.0.is_null() || !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() {
            return false;
        }

        // Ignore our own process windows (settings & overlay)
        let mut fg_pid: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut fg_pid));
        if fg_pid == GetCurrentProcessId() {
            return false;
        }

        // Ignore Windows desktop & shell windows
        let mut class_buf = [0u16; 128];
        let len = GetClassNameW(fg, &mut class_buf);
        if len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
            if matches!(
                class_name.as_str(),
                "Progman"
                    | "WorkerW"
                    | "Shell_TrayWnd"
                    | "Shell_SecondaryTrayWnd"
                    | "NotifyIconOverflowWindow"
                    | "TopLevelWindowForOverflowXamlIsland"
            ) {
                return false;
            }
        }

        let mut win_rect = RECT::default();
        if GetWindowRect(fg, &mut win_rect).is_err() {
            return false;
        }

        let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        let mut mon_info = MONITORINFO::default();
        mon_info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if !GetMonitorInfoW(hmon, &mut mon_info).as_bool() {
            return false;
        }
        let mon_rect = mon_info.rcMonitor;

        win_rect.left <= mon_rect.left
            && win_rect.top <= mon_rect.top
            && win_rect.right >= mon_rect.right
            && win_rect.bottom >= mon_rect.bottom
    }
    #[cfg(not(windows))]
    {
        false
    }
}
