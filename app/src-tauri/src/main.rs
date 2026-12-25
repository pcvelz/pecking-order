// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
#[cfg(target_os = "linux")]
mod linux_rendering;

use std::path::PathBuf;
use std::time::{Duration, SystemTime};

use serde_json::Value;
use tauri::{Emitter, Manager, State, Theme};

use files::{Conflict, Records};

/// How long a local server may take to answer.
const SERVER_TIMEOUT: Duration = Duration::from_secs(3);
/// How often the config file is looked at for changes made elsewhere.
const WATCH_EVERY: Duration = Duration::from_millis(500);

struct DataDir(PathBuf);

#[tauri::command]
fn read_config(dir: State<DataDir>) -> String {
    files::read_config(&dir.0)
}

#[tauri::command]
fn write_config(dir: State<DataDir>, expected: String, next: String) -> Result<(), Conflict> {
    files::write_config(&dir.0, &expected, &next)
}

#[tauri::command]
fn read_records(dir: State<DataDir>) -> Records {
    files::read_records(&dir.0)
}

/// The page may not reach the server itself; this asks it for its model list.
#[tauri::command(async)]
fn get_json(url: String) -> Result<Value, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("not an http address".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(SERVER_TIMEOUT))
        // a local server is not behind a proxy
        .proxy(None)
        .build()
        .into();
    let mut answer = agent.get(&url).call().map_err(|error| error.to_string())?;
    answer.body_mut().read_json().map_err(|error| error.to_string())
}

fn main() {
    #[cfg(target_os = "linux")]
    let rendering = linux_rendering::configure_environment();

    let dir = files::data_dir(|name| std::env::var(name).ok()).expect("no home folder");
    files::remove_old_runs(&dir, SystemTime::now());

    tauri::Builder::default()
        .manage(DataDir(dir.clone()))
        .invoke_handler(tauri::generate_handler![read_config, write_config, read_records, get_json])
        .setup(move |app| {
            let window = app.get_webview_window("main").expect("the main window");
            #[cfg(target_os = "linux")]
            rendering.configure_webview(window.as_ref());
            // The window follows the system; this pins it, for pictures of both.
            match std::env::var("PECKING_ORDER_THEME").as_deref() {
                Ok("light") => window.set_theme(Some(Theme::Light))?,
                Ok("dark") => window.set_theme(Some(Theme::Dark))?,
                _ => {}
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let mut seen = files::read_config(&dir);
                loop {
                    std::thread::sleep(WATCH_EVERY);
                    let now = files::read_config(&dir);
                    if now != seen {
                        seen = now;
                        let _ = handle.emit("config-changed", ());
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Pecking Order");
}
