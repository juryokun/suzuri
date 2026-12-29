mod ime;
mod notion;
mod store;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_deep_link::init())
        .invoke_handler(tauri::generate_handler![
            ime::use_ascii_input,
            store::get_config,
            store::set_config,
            store::list_memos,
            store::write_memo,
            store::trash_memo,
            store::mark_opened,
            store::get_opened,
            notion::has_token,
            notion::set_token,
            notion::notion_request,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run shirusu");
}
