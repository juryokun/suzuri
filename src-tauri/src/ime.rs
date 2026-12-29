//! Switching the macOS input source, so Vim commands are not taken by a Japanese IME.

#[cfg(target_os = "macos")]
mod tis {
    use std::ffi::c_void;

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        pub fn TISCopyCurrentASCIICapableKeyboardInputSource() -> *const c_void;
        pub fn TISSelectInputSource(source: *const c_void) -> i32;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        pub fn CFRelease(object: *const c_void);
    }
}

/// Selects the latest used ASCII input source (英数).
/// Not `async`: the input source APIs must be called on the main thread.
#[tauri::command]
pub fn use_ascii_input() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    // SAFETY: the copied source is checked for null and released exactly once.
    unsafe {
        let source = tis::TISCopyCurrentASCIICapableKeyboardInputSource();
        if source.is_null() {
            return Err("英数入力が見つかりません".into());
        }
        let status = tis::TISSelectInputSource(source);
        tis::CFRelease(source);
        if status != 0 {
            return Err(format!("英数入力に切り替えられません: {status}"));
        }
    }
    Ok(())
}
