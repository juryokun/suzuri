#[cfg(all(debug_assertions, target_os = "macos"))]
mod dev_icon;
pub mod cli;
mod ime;
mod notion;
mod store;

/// Debug builds are marked on screen.
#[tauri::command]
fn is_dev() -> bool {
    cfg!(debug_assertions)
}

pub fn run() {
    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // Development builds (the ones that use `dev-data/`) are marked, so they are
    // not mistaken for the installed app.
    #[cfg(debug_assertions)]
    for window in &mut context.config_mut().app.windows {
        window.title.push_str("（開発版）");
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_deep_link::init())
        .invoke_handler(tauri::generate_handler![
            is_dev,
            ime::use_ascii_input,
            store::get_config,
            store::set_config,
            store::list_memos,
            store::write_memo,
            store::trash_memo,
            store::count_trash,
            store::empty_trash,
            store::mark_opened,
            store::get_opened,
            notion::has_token,
            notion::set_token,
            notion::notion_request,
        ])
        .build(context)
        .expect("failed to run suzuri")
        .run(|_app, _event| {
            // Tauri sets its own Dock icon on `Ready`, before this is called.
            #[cfg(all(debug_assertions, target_os = "macos"))]
            if let tauri::RunEvent::Ready = _event {
                dev_icon::set();
            }
        });
}
