#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = suzuri_lib::cli::run(std::env::args_os().skip(1)) {
        std::process::exit(code);
    }
    suzuri_lib::run()
}
