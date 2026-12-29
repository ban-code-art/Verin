#![cfg(windows)]

use std::collections::HashSet;
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;

use windows::core::w;
use windows::Win32::Foundation::{
    BOOL, COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM,
};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject, DrawTextW,
    EnumDisplayMonitors, GetMonitorInfoW, MonitorFromPoint, MonitorFromWindow, SelectObject,
    SetBkMode, SetTextColor, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB,
    BLENDFUNCTION, DIB_RGB_COLORS, DT_CENTER, DT_END_ELLIPSIS, DT_SINGLELINE, DT_VCENTER, HDC,
    HMONITOR, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST, TRANSPARENT,
};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, GetDpiForWindow, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DestroyWindow, GetClassNameW, GetCursorPos, GetWindow, GetWindowLongPtrW,
    GetWindowRect, IsWindowVisible, SetWindowLongPtrW, SetWindowPos, ShowWindow,
    UpdateLayeredWindow, EVENT_OBJECT_REORDER, EVENT_SYSTEM_CAPTURESTART, EVENT_SYSTEM_FOREGROUND,
    GWL_EXSTYLE, GW_HWNDPREV, HWND_NOTOPMOST, HWND_TOPMOST, OBJID_CLIENT, PBT_APMRESUMEAUTOMATIC,
    PBT_APMSUSPEND, SPI_SETWORKAREA, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOSENDCHANGING, SWP_NOSIZE, SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE, ULW_ALPHA,
    WA_INACTIVE, WINEVENT_OUTOFCONTEXT, WINEVENT_SKIPOWNPROCESS, WM_ACTIVATE, WM_DISPLAYCHANGE,
    WM_DPICHANGED, WM_NCDESTROY, WM_POWERBROADCAST, WM_SETTINGCHANGE, WM_WINDOWPOSCHANGED,
    WS_EX_APPWINDOW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
    WS_POPUP,
};

use floattodo_core::window::spatial::{RectF, WorkArea};

#[derive(Debug, Clone)]
pub struct MonitorDescriptor {
    pub monitor_id: String,
    pub monitor_area: WorkArea,
    pub work_area: WorkArea,
}

unsafe extern "system" fn monitor_enum_proc(
    hmon: HMONITOR,
    _hdc: HDC,
    _rect: *mut RECT,
    lparam: LPARAM,
) -> BOOL {
    let list = &mut *(lparam.0 as *mut Vec<MonitorDescriptor>);
    if let Some(desc) = describe_monitor(hmon) {
        list.push(desc);
    }
    BOOL(1)
}

fn describe_monitor(hmon: HMONITOR) -> Option<MonitorDescriptor> {
    // SAFETY: Standard Win32 GetMonitorInfoW / GetDpiForMonitor on valid HMONITOR.
    unsafe {
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        if !GetMonitorInfoW(hmon, &mut info.monitorInfo as *mut _).as_bool() {
            return None;
        }
        let mut dpi_x: u32 = 96;
        let mut dpi_y: u32 = 96;
        let _ = GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
        let dpi_scale = (dpi_x.max(96) as f64) / 96.0;

        let raw_name = &info.szDevice;
        let len = raw_name
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(raw_name.len());
        let dev = OsString::from_wide(&raw_name[..len])
            .to_string_lossy()
            .into_owned();
        let m = info.monitorInfo.rcMonitor;
        let w = info.monitorInfo.rcWork;
        let monitor_id = format!("{}@{}x{}", dev, m.right - m.left, m.bottom - m.top);

        Some(MonitorDescriptor {
            monitor_id,
            monitor_area: WorkArea {
                left: m.left,
                top: m.top,
                right: m.right,
                bottom: m.bottom,
                dpi_scale,
            },
            work_area: WorkArea {
                left: w.left,
                top: w.top,
                right: w.right,
                bottom: w.bottom,
                dpi_scale,
            },
        })
    }
}

pub fn enumerate_monitors() -> Vec<MonitorDescriptor> {
    let mut list: Vec<MonitorDescriptor> = Vec::new();
    // SAFETY: `list` outlives the synchronous EnumDisplayMonitors callback.
    unsafe {
        let _ = EnumDisplayMonitors(
            HDC::default(),
            None,
            Some(monitor_enum_proc),
            LPARAM(&mut list as *mut Vec<MonitorDescriptor> as isize),
        );
    }
    list
}

pub fn connected_monitor_ids() -> HashSet<String> {
    enumerate_monitors()
        .into_iter()
        .map(|m| m.monitor_id)
        .collect()
}

pub fn find_monitor_by_id(monitor_id: &str) -> Option<MonitorDescriptor> {
    enumerate_monitors()
        .into_iter()
        .find(|m| m.monitor_id == monitor_id)
}

pub fn get_monitor_for_point(x: i32, y: i32) -> Option<MonitorDescriptor> {
    // SAFETY: MonitorFromPoint returns nearest HMONITOR safely for any virtual-desktop coordinate.
    unsafe {
        let hmon = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
        describe_monitor(hmon)
    }
}

pub fn get_window_monitor(hwnd: HWND) -> Option<MonitorDescriptor> {
    // SAFETY: MonitorFromWindow returns nearest HMONITOR safely even if window is off-screen.
    unsafe {
        let hmon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut desc = describe_monitor(hmon)?;
        let win_dpi = GetDpiForWindow(hwnd);
        if win_dpi >= 96 {
            let dpi_scale = (win_dpi as f64) / 96.0;
            desc.monitor_area.dpi_scale = dpi_scale;
            desc.work_area.dpi_scale = dpi_scale;
        }
        Some(desc)
    }
}

pub fn configure_tray_window(hwnd: HWND) {
    // Set before first ShowWindow so Explorer won't recreate the taskbar button on show.
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(
            hwnd,
            GWL_EXSTYLE,
            (style & !(WS_EX_APPWINDOW.0 as isize)) | WS_EX_TOOLWINDOW.0 as isize,
        );
    }
}

// Out-of-context WinEvents run on the installing UI thread. The taskbar can
// raise itself on mouse-down before the selected app becomes foreground.
struct ShellWatcher {
    hooks: [HWINEVENTHOOK; 3],
    check: Box<dyn Fn()>,
}
thread_local! {
    static SHELL_WATCHER: std::cell::RefCell<Option<ShellWatcher>> = const { std::cell::RefCell::new(None) };
}

unsafe extern "system" fn shell_changed(
    _: HWINEVENTHOOK,
    event: u32,
    _: HWND,
    object: i32,
    child: i32,
    _: u32,
    _: u32,
) {
    if event == EVENT_OBJECT_REORDER && ((object != 0 && object != OBJID_CLIENT.0) || child != 0) {
        return;
    }
    SHELL_WATCHER.with(|slot| {
        if let Ok(watcher) = slot.try_borrow() {
            if let Some(watcher) = watcher.as_ref() {
                (watcher.check)();
            }
        }
    });
}

pub fn watch_shell(check: impl Fn() + 'static) {
    let hooks = [
        EVENT_SYSTEM_FOREGROUND,
        EVENT_OBJECT_REORDER,
        EVENT_SYSTEM_CAPTURESTART,
    ]
    .map(|event| unsafe {
        SetWinEventHook(
            event,
            event,
            None,
            Some(shell_changed),
            0,
            0,
            WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS,
        )
    });
    SHELL_WATCHER.with(|slot| {
        slot.replace(Some(ShellWatcher {
            hooks,
            check: Box::new(check),
        }))
    });
}

impl Drop for ShellWatcher {
    fn drop(&mut self) {
        for hook in self.hooks {
            if !hook.0.is_null() {
                unsafe {
                    let _ = UnhookWinEvent(hook);
                }
            }
        }
    }
}

/// Checks whether a Windows taskbar (`Shell_TrayWnd` / `Shell_SecondaryTrayWnd`) is currently
/// ordered above `hwnd` in the Z-order stack.
pub fn is_taskbar_above_window(hwnd: HWND) -> bool {
    // SAFETY: Standard Win32 Z-order traversal via GetWindow/GetClassNameW with bounded loop.
    unsafe {
        let mut cur = hwnd;
        let mut buf = [0u16; 64];
        for _ in 0..64 {
            let Ok(prev) = GetWindow(cur, GW_HWNDPREV) else {
                break;
            };
            if prev.0.is_null() || prev == cur {
                break;
            }
            cur = prev;
            if !IsWindowVisible(cur).as_bool() {
                continue;
            }
            let len = GetClassNameW(cur, &mut buf) as usize;
            if len == 0 {
                continue;
            }
            let cls = OsString::from_wide(&buf[..len]);
            let cls_str = cls.to_string_lossy();
            if (cls_str == "Shell_TrayWnd" || cls_str == "Shell_SecondaryTrayWnd")
                && get_window_rect_physical(cur)
                    .zip(get_window_rect_physical(hwnd))
                    .is_some_and(|(a, b)| {
                        a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
                    })
            {
                return true;
            }
        }
        false
    }
}

/// Returns true if `hwnd`'s physical bounds extend into the taskbar / outside `rcWork`.
pub fn window_overlaps_taskbar(hwnd: HWND) -> bool {
    let Some(rc) = get_window_rect_physical(hwnd) else {
        return false;
    };
    let Some(mon) = get_window_monitor(hwnd) else {
        return false;
    };
    let work = mon.work_area;
    rc.x < work.left as f64 - 0.5
        || rc.y < work.top as f64 - 0.5
        || rc.x + rc.w > work.right as f64 + 0.5
        || rc.y + rc.h > work.bottom as f64 + 0.5
}

/// Re-asserts HWND_TOPMOST above the taskbar without stealing focus or sending size/pos changes.
pub fn bring_above_taskbar(hwnd: HWND) {
    // SAFETY: Moves window to top of topmost Z-order without activating or stealing focus.
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOSENDCHANGING,
        );
    }
}

pub fn get_cursor_pos_physical() -> Option<(i32, i32)> {
    // SAFETY: Standard Win32 GetCursorPos writing to stack POINT.
    unsafe {
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_ok() {
            Some((pt.x, pt.y))
        } else {
            None
        }
    }
}

pub fn get_window_rect_physical(hwnd: HWND) -> Option<RectF> {
    // SAFETY: Standard Win32 GetWindowRect writing to stack RECT.
    unsafe {
        let mut rc = RECT::default();
        if GetWindowRect(hwnd, &mut rc).is_ok() {
            Some(RectF {
                x: rc.left as f64,
                y: rc.top as f64,
                w: (rc.right - rc.left).max(1) as f64,
                h: (rc.bottom - rc.top).max(1) as f64,
            })
        } else {
            None
        }
    }
}

pub fn set_window_bounds_physical(hwnd: HWND, rect: RectF, pinned: bool) {
    // SAFETY: Moves/resizes existing top-level HWND without activating or stealing user focus.
    unsafe {
        let z = if pinned { HWND_TOPMOST } else { HWND_NOTOPMOST };
        let _ = SetWindowPos(
            hwnd,
            z,
            rect.x.round() as i32,
            rect.y.round() as i32,
            rect.w.round().max(1.0) as i32,
            rect.h.round().max(1.0) as i32,
            SWP_NOACTIVATE,
        );
    }
}

pub fn set_window_position_physical(hwnd: HWND, x: i32, y: i32, pinned: bool) {
    // SAFETY: Moves without resizing or activating; pinned windows stay above the taskbar.
    unsafe {
        let (z, flags) = if pinned {
            (HWND_TOPMOST, SWP_NOSIZE | SWP_NOACTIVATE)
        } else {
            (HWND::default(), SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
        };
        let _ = SetWindowPos(hwnd, z, x, y, 0, 0, flags);
    }
}

pub fn set_window_pinned(hwnd: HWND, pinned: bool) {
    // SAFETY: Adjusts Z-order cleanly without stealing focus.
    unsafe {
        let z = if pinned { HWND_TOPMOST } else { HWND_NOTOPMOST };
        let _ = SetWindowPos(
            hwnd,
            z,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

pub fn show_window_no_activate(hwnd: HWND, pinned: bool) {
    // SAFETY: Shows window without activating or grabbing keyboard focus from other apps.
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
        set_window_pinned(hwnd, pinned);
    }
}

pub fn ensure_visible_no_activate(hwnd: HWND) {
    // SAFETY: Shows an already-positioned window without activating or issuing a duplicate SetWindowPos.
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        }
    }
}

pub fn hide_window_native(hwnd: HWND) {
    // SAFETY: Hides window cleanly while keeping process and timers alive.
    unsafe {
        let _ = ShowWindow(hwnd, SW_HIDE);
    }
}

/// Reused GDI popup: no WebView, activation, cursor interception or idle drawing.
pub struct AuxiliaryWindow {
    hwnd: HWND,
}

// SAFETY: Access is serialized by SharedCore; the HWND is never dereferenced.
unsafe impl Send for AuxiliaryWindow {}

impl AuxiliaryWindow {
    pub fn new() -> Self {
        Self {
            hwnd: HWND::default(),
        }
    }

    pub fn hide(&self) {
        if !self.hwnd.0.is_null() {
            hide_window_native(self.hwnd);
        }
    }

    pub fn show(
        &mut self,
        owner: HWND,
        rect: RectF,
        text: &str,
        dpi: f64,
        dark: bool,
    ) -> Result<(), floattodo_core::infra::error::AppError> {
        use floattodo_core::infra::error::AppError;
        // SAFETY: All handles belong to this popup; temporary GDI objects are released below.
        unsafe {
            if self.hwnd.0.is_null() {
                self.hwnd = CreateWindowExW(
                    WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT,
                    w!("STATIC"),
                    w!("Verin auxiliary"),
                    WS_POPUP,
                    0,
                    0,
                    1,
                    1,
                    owner,
                    None,
                    None,
                    None,
                )
                .map_err(|e| AppError::Window(e.to_string()))?;
            }
            let width = rect.w.round().max(1.0) as i32;
            let height = rect.h.round().max(1.0) as i32;
            let dc = CreateCompatibleDC(HDC::default());
            if dc.0.is_null() {
                return Err(AppError::Window("auxiliary DC unavailable".into()));
            }
            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            let bmp = match CreateDIBSection(dc, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(bmp) if !bits.is_null() => bmp,
                result => {
                    let _ = DeleteDC(dc);
                    if let Ok(bmp) = result {
                        let _ = DeleteObject(bmp);
                    }
                    return Err(AppError::Window("auxiliary bitmap unavailable".into()));
                }
            };
            let old = SelectObject(dc, bmp);
            let pixels =
                std::slice::from_raw_parts_mut(bits as *mut u32, (width * height) as usize);
            let radius = (9.0 * dpi).min(height as f64 / 2.0);
            let background = if dark { 0x00F2EEE4 } else { 0x001F1D1A };
            let border = if dark { 0x00E2DED4 } else { 0x00302E2B };
            let mut alpha = vec![0u32; pixels.len()];
            for y in 0..height {
                for x in 0..width {
                    let dx =
                        (x as f64 + 0.5 - width as f64 / 2.0).abs() - (width as f64 / 2.0 - radius);
                    let dy = (y as f64 + 0.5 - height as f64 / 2.0).abs()
                        - (height as f64 / 2.0 - radius);
                    let distance = dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - radius;
                    let index = (y * width + x) as usize;
                    alpha[index] = if distance <= 0.0 { 255 } else { 0 };
                    pixels[index] = if distance > -dpi { border } else { background };
                }
            }
            let font = CreateFontW(
                -(12.0 * dpi).round() as i32,
                0,
                0,
                0,
                400,
                0,
                0,
                0,
                1,
                0,
                0,
                4,
                0,
                w!("Microsoft YaHei UI"),
            );
            let previous_font = SelectObject(dc, font);
            let _ = SetBkMode(dc, TRANSPARENT);
            let rgb = if dark {
                COLORREF(0x001D1918)
            } else {
                COLORREF(0x00ECF3F6)
            };
            let _ = SetTextColor(dc, rgb);
            let mut text: Vec<u16> = text.encode_utf16().collect();
            let inset = (12.0 * dpi).round() as i32;
            let mut text_rect = RECT {
                left: inset,
                top: 0,
                right: width - inset,
                bottom: height,
            };
            DrawTextW(
                dc,
                &mut text,
                &mut text_rect,
                DT_SINGLELINE | DT_CENTER | DT_VCENTER | DT_END_ELLIPSIS,
            );
            // GDI text clears alpha; restore the rounded bitmap's per-pixel alpha afterwards.
            for (pixel, a) in pixels.iter_mut().zip(alpha) {
                *pixel = if a == 0 {
                    0
                } else {
                    (*pixel & 0x00FFFFFF) | (a << 24)
                };
            }
            let size = SIZE {
                cx: width,
                cy: height,
            };
            let position = POINT {
                x: rect.x.round() as i32,
                y: rect.y.round() as i32,
            };
            let zero = POINT { x: 0, y: 0 };
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            let result = UpdateLayeredWindow(
                self.hwnd,
                HDC::default(),
                Some(&position),
                Some(&size),
                dc,
                Some(&zero),
                COLORREF(0),
                Some(&blend),
                ULW_ALPHA,
            );
            SelectObject(dc, previous_font);
            let _ = DeleteObject(font);
            SelectObject(dc, old);
            let _ = DeleteObject(bmp);
            let _ = DeleteDC(dc);
            result.map_err(|e| AppError::Window(e.to_string()))?;
            show_window_no_activate(self.hwnd, true);
        }
        Ok(())
    }
}

// WebView2 briefly drops its swap chain on HWND resize. Keep only the visible
// card pixels in a click-through popup until the resized webview has painted.
impl AuxiliaryWindow {
    pub fn hold_frame(&mut self, owner: HWND, rect: RectF, radius: f64, topmost: bool) -> bool {
        use windows::Win32::Graphics::Dwm::DwmFlush;
        use windows::Win32::Graphics::Gdi::{
            BitBlt, GdiFlush, GetDC, ReleaseDC, CAPTUREBLT, SRCCOPY,
        };
        use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT};
        let (x, y, w, h) = (
            rect.x.round() as i32,
            rect.y.round() as i32,
            rect.w.round() as i32,
            rect.h.round() as i32,
        );
        let r = radius.clamp(0.0, (w.min(h) as f64) / 2.0);
        let d = (r * 2.0).round() as i32;
        // SAFETY: UI thread only. Copy the foreground card into a 32-bit DIBSection with
        // per-pixel rounded alpha (avoiding SetWindowRgn on WS_EX_LAYERED), restore DC
        // selections before deletion, and flush DWM so the bridge is live before resizing owner.
        unsafe {
            if !IsWindowVisible(owner).as_bool() || w < 1 || h < 1 {
                return false;
            }
            for px in [x + d / 2, x + w / 2, x + w - d / 2] {
                for py in [y + d / 2, y + h / 2, y + h - d / 2] {
                    if GetAncestor(WindowFromPoint(POINT { x: px, y: py }), GA_ROOT) != owner {
                        return false;
                    }
                }
            }
            let screen = GetDC(HWND::default());
            if screen.0.is_null() {
                return false;
            }
            let dc = CreateCompatibleDC(screen);
            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = std::ptr::null_mut();
            let mut ok = false;
            if !dc.0.is_null() {
                if let Ok(bmp) = CreateDIBSection(dc, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) {
                    if !bits.is_null() {
                        let old = SelectObject(dc, bmp);
                        if BitBlt(dc, 0, 0, w, h, screen, x, y, SRCCOPY | CAPTUREBLT).is_ok() {
                            let _ = GdiFlush();
                            let pixels =
                                std::slice::from_raw_parts_mut(bits as *mut u32, (w * h) as usize);
                            // Set opaque alpha for interior pixels, smooth SDF alpha in 4 corners.
                            let corner = (r.ceil() as i32 + 1).min(w / 2).min(h / 2);
                            let hw = w as f64 / 2.0;
                            let hh = h as f64 / 2.0;
                            let bx = hw - r;
                            let by = hh - r;
                            for py in 0..h {
                                let row = (py * w) as usize;
                                let in_corner_y = py < corner || py >= h - corner;
                                if !in_corner_y {
                                    for px in &mut pixels[row..row + w as usize] {
                                        *px |= 0xFF00_0000;
                                    }
                                } else {
                                    let dy = (py as f64 + 0.5 - hh).abs() - by;
                                    for px_i in 0..w {
                                        let idx = row + px_i as usize;
                                        if px_i >= corner && px_i < w - corner {
                                            pixels[idx] |= 0xFF00_0000;
                                        } else {
                                            let dx = (px_i as f64 + 0.5 - hw).abs() - bx;
                                            let dist =
                                                dx.max(0.0).hypot(dy.max(0.0)) + dx.max(dy).min(0.0) - r;
                                            let cov = (0.5 - dist).clamp(0.0, 1.0);
                                            let a = (cov * 255.0).round() as u32;
                                            if a == 0 {
                                                pixels[idx] = 0;
                                            } else if a == 255 {
                                                pixels[idx] |= 0xFF00_0000;
                                            } else {
                                                let p = pixels[idx];
                                                let pb = ((p & 0xFF) * a + 127) / 255;
                                                let pg = (((p >> 8) & 0xFF) * a + 127) / 255;
                                                let pr = (((p >> 16) & 0xFF) * a + 127) / 255;
                                                pixels[idx] = (a << 24) | (pr << 16) | (pg << 8) | pb;
                                            }
                                        }
                                    }
                                }
                            }
                            if self.hwnd.0.is_null() {
                                self.hwnd = CreateWindowExW(
                                    WS_EX_TOOLWINDOW
                                        | WS_EX_LAYERED
                                        | WS_EX_NOACTIVATE
                                        | WS_EX_TRANSPARENT,
                                    w!("STATIC"),
                                    w!(""),
                                    WS_POPUP,
                                    0,
                                    0,
                                    0,
                                    0,
                                    owner,
                                    None,
                                    None,
                                    None,
                                )
                                .unwrap_or_default();
                            }
                            let blend = BLENDFUNCTION {
                                BlendOp: AC_SRC_OVER as u8,
                                BlendFlags: 0,
                                SourceConstantAlpha: 255,
                                AlphaFormat: AC_SRC_ALPHA as u8,
                            };
                            if !self.hwnd.0.is_null()
                                && UpdateLayeredWindow(
                                    self.hwnd,
                                    screen,
                                    Some(&POINT { x, y }),
                                    Some(&SIZE { cx: w, cy: h }),
                                    dc,
                                    Some(&POINT::default()),
                                    COLORREF(0),
                                    Some(&blend),
                                    ULW_ALPHA,
                                )
                                .is_ok()
                            {
                                let _ = ShowWindow(self.hwnd, SW_SHOWNOACTIVATE);
                                if topmost {
                                    let _ = SetWindowPos(
                                        self.hwnd,
                                        HWND_TOPMOST,
                                        0,
                                        0,
                                        0,
                                        0,
                                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                                    );
                                }
                                let _ = DwmFlush();
                                ok = true;
                            }
                        }
                        SelectObject(dc, old);
                    }
                    let _ = DeleteObject(bmp);
                }
                let _ = DeleteDC(dc);
            }
            ReleaseDC(HWND::default(), screen);
            ok
        }
    }
}

pub fn dwm_flush() {
    // SAFETY: Standard DWM synchronization barrier for smooth layered handoff.
    unsafe {
        let _ = windows::Win32::Graphics::Dwm::DwmFlush();
    }
}

pub fn clip_transition(hwnd: HWND, rect: Option<RectF>) {
    use windows::Win32::Graphics::Gdi::{CreateRectRgn, SetWindowRgn};
    // SAFETY: Windows takes ownership of the region on success.
    unsafe {
        let region = rect
            .map(|r| {
                CreateRectRgn(
                    r.x as i32,
                    r.y as i32,
                    (r.x + r.w) as i32,
                    (r.y + r.h) as i32,
                )
            })
            .unwrap_or_default();
        if SetWindowRgn(hwnd, region, false) == 0 && !region.0.is_null() {
            let _ = DeleteObject(region);
        }
    }
}

impl Default for AuxiliaryWindow {
    fn default() -> Self {
        Self::new()
    }
}
impl Drop for AuxiliaryWindow {
    fn drop(&mut self) {
        if !self.hwnd.0.is_null() {
            // SAFETY: Releases the owned auxiliary popup only.
            unsafe {
                let _ = DestroyWindow(self.hwnd);
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NativeSystemEvent {
    Suspend,
    Resume,
    DisplayOrWorkAreaChanged,
    DpiChanged,
    ZOrderChanged,
}

type SubclassHandler = Box<dyn Fn(NativeSystemEvent) + Send + Sync + 'static>;
const SUBCLASS_ID: usize = 0xF10A_770D;

unsafe extern "system" fn system_event_subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    uid_subclass: usize,
    dw_ref_data: usize,
) -> LRESULT {
    if dw_ref_data != 0 {
        let handler_ptr = dw_ref_data as *mut SubclassHandler;
        match msg {
            WM_POWERBROADCAST => {
                let code = wparam.0 as u32;
                if code == PBT_APMSUSPEND {
                    (*handler_ptr)(NativeSystemEvent::Suspend);
                } else if code == PBT_APMRESUMEAUTOMATIC {
                    (*handler_ptr)(NativeSystemEvent::Resume);
                }
            }
            WM_DISPLAYCHANGE => {
                (*handler_ptr)(NativeSystemEvent::DisplayOrWorkAreaChanged);
            }
            WM_SETTINGCHANGE => {
                if wparam.0 as u32 == SPI_SETWORKAREA.0 {
                    (*handler_ptr)(NativeSystemEvent::DisplayOrWorkAreaChanged);
                }
            }
            WM_DPICHANGED => {
                (*handler_ptr)(NativeSystemEvent::DpiChanged);
            }
            WM_ACTIVATE => {
                if (wparam.0 & 0xFFFF) as u32 == WA_INACTIVE {
                    (*handler_ptr)(NativeSystemEvent::ZOrderChanged);
                }
            }
            WM_WINDOWPOSCHANGED => {
                if is_taskbar_above_window(hwnd) {
                    (*handler_ptr)(NativeSystemEvent::ZOrderChanged);
                }
            }
            WM_NCDESTROY => {
                SHELL_WATCHER.with(|slot| slot.borrow_mut().take());
                let _ = RemoveWindowSubclass(hwnd, Some(system_event_subclass_proc), uid_subclass);
                let _ = Box::from_raw(handler_ptr);
                return DefSubclassProc(hwnd, msg, wparam, lparam);
            }
            _ => {}
        }
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

/// Attaches a Win32 SetWindowSubclass listener for sleep/wake, display/taskbar, and DPI events.
pub fn install_system_event_subclass<F>(hwnd: HWND, handler: F) -> bool
where
    F: Fn(NativeSystemEvent) + Send + Sync + 'static,
{
    let boxed: Box<SubclassHandler> = Box::new(Box::new(handler));
    let ptr = Box::into_raw(boxed) as usize;
    // SAFETY: Standard Win32 SetWindowSubclass; pointer is freed on WM_NCDESTROY or failure.
    unsafe {
        let ok =
            SetWindowSubclass(hwnd, Some(system_event_subclass_proc), SUBCLASS_ID, ptr).as_bool();
        if !ok {
            let _ = Box::from_raw(ptr as *mut SubclassHandler);
        }
        ok
    }
}
