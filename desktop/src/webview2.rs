//! Windows: the app needs the Microsoft Edge WebView2 Runtime (part of Windows 10 and 11).
//! If it is missing, say so in a plain message box and offer the official download page instead of failing silently.
#![allow(unsafe_code)]

use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDYES, MB_ICONERROR, MB_YESNO};

const DOWNLOAD: &str = "https://developer.microsoft.com/microsoft-edge/webview2/";

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

pub fn available() -> bool {
    if tauri::webview_version().is_ok() {
        return true;
    }
    let text = wide(&format!(
        "Retro India Maps needs the Microsoft Edge WebView2 Runtime, which is part of Windows 10 and 11 but is missing or \
         turned off on this computer.\n\nOpen the official download page ({DOWNLOAD}) now?"
    ));
    let title = wide("Retro India Maps");
    // SAFETY: both strings are NUL-terminated UTF-16 buffers that outlive the call; no owner window.
    let r = unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_YESNO | MB_ICONERROR,
        )
    };
    if r == IDYES {
        let _ = open::that_detached(DOWNLOAD);
    }
    false
}
