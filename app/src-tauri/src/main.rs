// No console window next to the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
#[cfg(target_os = "macos")]
mod install;
#[cfg(target_os = "linux")]
mod linux_rendering;
mod panel;

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, SystemTime};

use serde_json::Value;
use tauri::{Emitter, Manager, State, Theme};

use files::{Conflict, Records};

/// A local server never gets longer than this to answer.
const LONGEST_WAIT: Duration = Duration::from_secs(10);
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

#[tauri::command]
fn set_external_key(dir: State<DataDir>, key: String) -> Result<(), String> {
    files::write_external_key(&dir.0.join("external.key"), &key).map_err(|error| error.to_string())
}

#[tauri::command]
fn forget_external_key(dir: State<DataDir>) {
    files::forget_external_key(&dir.0)
}

/// The page never reads the key back; it only asks whether there is one.
#[tauri::command]
fn external_key_state(dir: State<DataDir>, key_file: Option<String>) -> &'static str {
    let path = files::external_key_path(&dir.0, &key_file, |name| std::env::var(name).ok());
    files::external_key_state(path)
}

/// The page may not reach the server itself; this asks it for its model list.
/// The page passes the gate's own waiting time, so both agree on "down".
#[tauri::command(async)]
fn get_json(url: String, timeout_ms: u64) -> Result<Value, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("not an http address".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_millis(timeout_ms).min(LONGEST_WAIT)))
        // an error status is judged below
        .http_status_as_error(false)
        // a local server is not behind a proxy
        .proxy(None)
        // the command only asks the configured server; a redirect goes nowhere
        .max_redirects(0)
        .build()
        .into();
    let mut answer = agent.get(&url).call().map_err(|error| error.to_string())?;
    // as the gate: only 200 is an answer, so not a redirect or an error page either
    let status = answer.status();
    if status != 200 {
        // a 503 says why: a server that is loading a model is not down
        let why = if status == 503 { answer.body_mut().read_to_string().unwrap_or_default() } else { String::new() };
        return Err(format!("the server answered {status}: {why}"));
    }
    answer.body_mut().read_json().map_err(|error| error.to_string())
}

/// Asks the external provider for its model list. The key goes in both headers,
/// to the configured address only, and a redirect is never followed.
fn ask_external_models(key_path: Option<PathBuf>, base: &str) -> Result<Value, String> {
    let base = base.trim_end_matches('/').trim_end_matches("/v1");
    if !external_address_allowed(base) {
        return Err("not an allowed address".into());
    }
    // a line break in the key would break the header; white space only is no key
    let key = key_path
        .map(|path| fs::read_to_string(path).unwrap_or_default())
        .unwrap_or_default();
    let key = key.trim();
    if key.is_empty() {
        return Err("no key".into());
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(LONGEST_WAIT))
        .http_status_as_error(false)
        .max_redirects(0)
        .build()
        .into();
    let mut answer = agent
        .get(&format!("{base}/v1/models"))
        .header("Authorization", format!("Bearer {key}"))
        .header("x-api-key", key)
        .call()
        .map_err(|error| error.to_string())?;
    match answer.status().as_u16() {
        200 => answer.body_mut().read_json().map_err(|error| error.to_string()),
        401 | 403 => Err("refused".into()),
        status => Err(format!("the provider answered {status}")),
    }
}

/// The host is compared exactly: localhost.example.com or a user info in the
/// address is not this machine, and the key must not go there.
fn external_address_allowed(base: &str) -> bool {
    let Ok(uri) = base.parse::<tauri::http::Uri>() else { return false };
    match uri.scheme_str() {
        Some("https") => true,
        Some("http") => matches!(uri.host(), Some("localhost") | Some("127.0.0.1")),
        _ => false,
    }
}

/// The shell asks for the list itself; the page never sees the key.
#[tauri::command(async)]
fn external_models(dir: State<DataDir>, url: String, key_file: Option<String>) -> Result<Value, String> {
    let path = files::external_key_path(&dir.0, &key_file, |name| std::env::var(name).ok());
    ask_external_models(path, &url)
}

fn main() {
    #[cfg(target_os = "linux")]
    let rendering = linux_rendering::configure_environment();

    let dir = files::data_dir(|name| std::env::var(name).ok()).expect("no home folder");

    // The plugin starts the app once per version to install it; a login start
    // of a gone plugin forgets it. Both end here.
    #[cfg(target_os = "macos")]
    if let Some(argument) = std::env::args().nth(1) {
        match argument.as_str() {
            install::INSTALL => {
                if let Err(error) = install::run(&dir) {
                    eprintln!("Pecking Order: {error}");
                    std::process::exit(1);
                }
                return;
            }
            install::LOGIN if install::orphaned(&dir) => {
                if let Ok(home) = std::env::var("HOME") {
                    install::forget(&install::Places::of(home.as_ref(), &dir));
                }
                return;
            }
            _ => {}
        }
    }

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
            set_external_key,
            forget_external_key,
            external_key_state,
            external_models,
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
    use super::{ask_external_models, external_address_allowed, get_json};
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
        let answer = get_json(format!("http://127.0.0.1:{}/v1/models", port), 3000);
        assert!(
            answer.is_err(),
            "a redirect must be an error, got {:?}",
            answer.map(|value| value.to_string())
        );
    }

    #[test]
    fn only_200_counts_as_an_answer() {
        for (status, good) in [("200 OK", true), ("401 Unauthorized", false), ("500 Internal Server Error", false)] {
            let here = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = here.local_addr().unwrap().port();
            let body = "{\"data\":[]}";
            serve(
                here,
                format!(
                    "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    status,
                    body.len(),
                    body
                ),
            );
            let answer = get_json(format!("http://127.0.0.1:{}/v1/models", port), 3000);
            assert_eq!(answer.is_ok(), good, "{}: {:?}", status, answer);
        }
    }

    #[test]
    fn a_503_carries_what_the_server_said() {
        let here = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = here.local_addr().unwrap().port();
        let body = "{\"error\":\"Loading model\"}";
        serve(
            here,
            format!("HTTP/1.1 503 Service Unavailable\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body),
        );
        let error = get_json(format!("http://127.0.0.1:{}/v1/models", port), 3000).unwrap_err();
        assert_eq!(error, format!("the server answered 503 Service Unavailable: {body}"));
    }

    #[test]
    fn a_silent_server_is_given_up_after_the_asked_time() {
        let here = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = here.local_addr().unwrap().port();
        let start = std::time::Instant::now();
        // the listener takes the connection and never answers
        assert!(get_json(format!("http://127.0.0.1:{}/models", port), 300).is_err());
        assert!(start.elapsed() < std::time::Duration::from_millis(1500));
    }

    // The request the provider got, answered with a model list.
    fn capture_request(listener: TcpListener, response: String) -> thread::JoinHandle<String> {
        thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = vec![0u8; 4096];
            let read = stream.read(&mut buf).unwrap();
            let request = String::from_utf8_lossy(&buf[..read]).into_owned();
            let _ = stream.write_all(response.as_bytes());
            let _ = stream.flush();
            request
        })
    }

    fn key_file() -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let key = dir.path().join("external.key");
        // a key file usually ends with a line break; the header must not
        std::fs::write(&key, "test-key\n").unwrap();
        (dir, key)
    }

    #[test]
    fn the_list_sends_the_key_to_the_configured_address_only() {
        let here = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = here.local_addr().unwrap().port();
        let body = "{\"data\":[]}";
        let seen = capture_request(
            here,
            format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            ),
        );
        let (_dir, key) = key_file();
        let answer = ask_external_models(Some(key), &format!("http://127.0.0.1:{port}"));
        let request = seen.join().unwrap();
        assert!(request.starts_with("GET /v1/models HTTP/1.1"), "{request}");
        let headers = request.to_lowercase();
        assert!(headers.contains("authorization: bearer test-key\r\n"), "{request}");
        assert!(headers.contains("x-api-key: test-key\r\n"), "{request}");
        assert!(!headers.contains("test-key\n"), "{request}");
        assert_eq!(answer.unwrap().to_string(), body);
    }

    #[test]
    fn an_empty_or_white_space_key_is_no_key() {
        for content in ["", "\n  \n"] {
            let dir = tempfile::tempdir().unwrap();
            let key = dir.path().join("external.key");
            std::fs::write(&key, content).unwrap();
            let answer = ask_external_models(Some(key), "http://127.0.0.1:9");
            assert_eq!(answer.unwrap_err(), "no key", "{content:?}");
        }
    }

    #[test]
    fn the_address_is_parsed_before_the_key_goes_anywhere() {
        // the host is compared exactly, not by prefix, and user info does not turn one host into another
        for base in [
            "http://localhost.example.com",
            "http://127.0.0.1.example.com",
            "http://127.0.0.1@example.com",
            "http://example.com",
            "ftp://localhost",
            "not a url",
        ] {
            assert!(!external_address_allowed(base), "{base}");
        }
        for base in ["https://provider.test/api", "https://provider.test:8443/x", "http://localhost:8080", "http://127.0.0.1:9931"] {
            assert!(external_address_allowed(base), "{base}");
        }
    }

    #[test]
    fn a_refused_key_is_said_apart() {
        // 401 and 403 mean the key was refused; other answers say their status
        for (status, refused) in [("401 Unauthorized", true), ("403 Forbidden", true), ("500 Internal Server Error", false)] {
            let here = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = here.local_addr().unwrap().port();
            serve(
                here,
                format!("HTTP/1.1 {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", status),
            );
            let (_dir, key) = key_file();
            let answer = ask_external_models(Some(key), &format!("http://127.0.0.1:{port}"));
            assert!(answer.is_err(), "{}: {:?}", status, answer);
            if refused {
                assert_eq!(answer.unwrap_err(), "refused", "{status}");
            } else {
                assert!(answer.unwrap_err().contains("500"), "{status}");
            }
        }
    }

    #[test]
    fn a_redirect_is_never_followed_for_the_list() {
        let here = TcpListener::bind("127.0.0.1:0").unwrap();
        let there = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = here.local_addr().unwrap().port();
        let other = there.local_addr().unwrap().port();
        let body = "{\"data\":[]}";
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
        let (_dir, key) = key_file();
        let answer = ask_external_models(Some(key), &format!("http://127.0.0.1:{port}"));
        assert!(answer.is_err(), "a redirect must be an error, got {answer:?}");
    }

    #[test]
    fn an_address_off_this_machine_is_not_asked() {
        let (_dir, key) = key_file();
        // nothing listens there: the error must come from the check, not a refusal to connect
        let answer = ask_external_models(Some(key), "http://192.0.2.1:9");
        assert_eq!(answer.unwrap_err(), "not an allowed address");
    }
}
