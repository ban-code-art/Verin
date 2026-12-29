#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Must be set BEFORE WebView2 environment creation so hidden-window audio playback
    // and renderer responsiveness remain unobstructed on Windows 10/11.
    #[cfg(windows)]
    {
        const KEY: &str = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS";
        let mut args = std::env::var_os(KEY).unwrap_or_else(|| {
            "--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding".into()
        });
        // The first repaint of an idle transparent WebView can briefly expose the
        // desktop on the DComp path. Keep GPU rendering and use the blit presenter.
        const BLIT: &str = "--disable-direct-composition";
        if !args.to_string_lossy().split_ascii_whitespace().any(|arg| arg == BLIT) {
            args.push(" ");
            args.push(BLIT);
            std::env::set_var(KEY, args);
        }
    }

    floattodo_lib::run();
}
