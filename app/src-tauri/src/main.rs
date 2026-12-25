// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
#[cfg(target_os = "linux")]
mod linux_rendering;
mod panel;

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
        // the command only asks the configured server; a redirect goes nowhere
        .max_redirects(0)
        .build()
        .into();
    let mut answer = agent.get(&url).call().map_err(|error| error.to_string())?;
    if answer.status().is_redirection() {
        return Err("the server redirected".into());
    }
    answer.body_mut().read_json().map_err(|error| error.to_string())
}

fn main() {
    #[cfg(target_os = "linux")]
    let rendering = linux_rendering::configure_environment();

    let dir = files::data_dir(|name| std::env::var(name).ok()).expect("no home folder");
    files::remove_old_runs(&dir, SystemTime::now());

    let app = tauri::Builder::default();
    // One icon, however often the app is started. macOS sees to that itself.
    #[cfg(not(target_os = "macos"))]
    let app = app.plugin(tauri_plugin_single_instance::init(|app, _, _| panel::reopen(app)));
    app.manage(DataDir(dir.clone()))
        .invoke_handler(tauri::generate_handler![
            read_config,
            write_config,
            read_records,
            get_json,
            panel::fit,
            panel::hide,
            panel::quit
        ])
        .setup(move |app| {
            panel::build(app)?;
            let window = app.get_webview_window(panel::LABEL).expect("the panel");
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
        .build(tauri::generate_context!())
        .expect("error while starting Pecking Order")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                panel::reopen(_app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::get_json;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    // One answer of a plain HTTP server, for the test below.
    fn serve(listener: TcpListener, response: String) {
        thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 2048];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
            }
        });
    }

    #[test]
    fn a_redirect_is_an_error() {
        let here = TcpListener::bind("127.0.0.1:0").unwrap();
        let there = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = here.local_addr().unwrap().port();
        let other = there.local_addr().unwrap().port();
        let body = "{\"data\":[\"x\"]}";
        serve(
            there,
            format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            ),
        );
        serve(
            here,
            format!(
                "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{}/v1/models\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                other
            ),
        );
        let answer = get_json(format!("http://127.0.0.1:{}/v1/models", port));
        assert!(
            answer.is_err(),
            "a redirect must be an error, got {:?}",
            answer.map(|value| value.to_string())
        );
    }
}
