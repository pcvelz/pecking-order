//! The files under <Claude folder>/pecking-order: the config the window writes and
//! the records the gate writes.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde::Serialize;
use serde_json::Value;

const RUNS_KEPT: Duration = Duration::from_secs(14 * 24 * 60 * 60);

/// Why a write did not happen.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Conflict {
    /// The file is no longer what the writer expected.
    Changed,
    #[serde(untagged)]
    Io(String),
}

#[derive(Debug, Default, Serialize)]
pub struct Records {
    pub activity: Vec<Value>,
    pub usage: Option<Value>,
    pub gate: Option<Value>,
}

/// CLAUDE_CONFIG_DIR when that is set, else .claude in the home folder.
pub fn data_dir(env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let set = |name: &str| env(name).filter(|value| !value.is_empty());
    let claude = match set("CLAUDE_CONFIG_DIR") {
        Some(dir) => PathBuf::from(dir),
        None => PathBuf::from(set("HOME").or_else(|| set("USERPROFILE"))?).join(".claude"),
    };
    Some(claude.join("pecking-order"))
}

/// The text of config.json, '' when there is none. A file that is not UTF-8 comes
/// out as broken text, so it is shown as broken and never written over.
pub fn read_config(dir: &Path) -> String {
    fs::read(dir.join("config.json"))
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .unwrap_or_default()
}

/// Writes only when the file still is `expected`.
pub fn write_config(dir: &Path, expected: &str, next: &str) -> Result<(), Conflict> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _guard = ONE_AT_A_TIME.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let path = dir.join("config.json");
    let current = match fs::read(&path) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        Err(error) if error.kind() == io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(Conflict::Io(error.to_string())),
    };
    if current != expected {
        return Err(Conflict::Changed);
    }
    atomic_write(&path, next.as_bytes()).map_err(|error| Conflict::Io(error.to_string()))
}

// From cc-switch (MIT), see THIRD_PARTY.md: write a temporary file beside the
// target and rename it into place, through a symlink to the file it points at.
pub fn atomic_write(path: &Path, data: &[u8]) -> io::Result<()> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    // A linked file (dotfiles) stays a link: replace what it points at.
    let linked = fs::symlink_metadata(path).is_ok_and(|meta| meta.is_symlink());
    let path = if linked { fs::canonicalize(path)? } else { path.to_path_buf() };
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(parent)?;

    let nanos = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let mut name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?.to_os_string();
    name.push(format!(
        ".tmp.{}.{nanos}.{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let tmp = parent.join(name);

    let staged = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .and_then(|mut file| {
            file.write_all(data)?;
            file.flush()?;
            // keep the permissions the file had
            if let Ok(meta) = fs::metadata(&path) {
                file.set_permissions(meta.permissions())?;
            }
            Ok(())
        })
        .and_then(|_| replace(&tmp, &path));
    if staged.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    staged
}

/// Windows refuses to replace a file another program has open for a moment.
fn replace(tmp: &Path, path: &Path) -> io::Result<()> {
    let mut tries = 0;
    loop {
        match fs::rename(tmp, path) {
            Err(error) if cfg!(windows) && tries < 50 && error.kind() == io::ErrorKind::PermissionDenied => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(10));
            }
            done => return done,
        }
    }
}

fn json(path: &Path) -> Option<Value> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

pub fn read_records(dir: &Path) -> Records {
    let mut sessions: Vec<PathBuf> = fs::read_dir(dir.join("activity"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .collect();
    sessions.sort();
    Records {
        activity: sessions
            .iter()
            .filter_map(|path| match json(path)? {
                Value::Array(entries) => Some(entries),
                _ => None,
            })
            .flatten()
            .collect(),
        usage: json(&dir.join("usage.json")),
        gate: json(&dir.join("gate.json")),
    }
}

/// Removes the run folders nothing was written to for 14 days. Only inside runs/.
pub fn remove_old_runs(dir: &Path, now: SystemTime) {
    let runs = dir.join("runs");
    // a linked runs/ would lead somewhere else
    if !fs::symlink_metadata(&runs).is_ok_and(|meta| meta.is_dir()) {
        return;
    }
    let modified = |path: &Path| fs::symlink_metadata(path).and_then(|meta| meta.modified()).ok();
    for entry in fs::read_dir(&runs).into_iter().flatten().flatten() {
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let path = entry.path();
        let inside = fs::read_dir(&path).into_iter().flatten().flatten();
        let newest = inside.filter_map(|file| modified(&file.path())).chain(modified(&path)).max();
        if newest.is_some_and(|at| now.duration_since(at).is_ok_and(|age| age > RUNS_KEPT)) {
            let _ = fs::remove_dir_all(&path);
        }
    }
}

/// The provider's key file: external.key beside the config unless the config
/// names one, which may start with ~/.
pub fn external_key_path(dir: &Path, key_file: &Option<String>, env: impl Fn(&str) -> Option<String>) -> Option<PathBuf> {
    let set = key_file.as_deref().map(str::trim);
    let Some(set) = set else { return Some(dir.join("external.key")) };
    if set.is_empty() {
        return None;
    }
    if set == "~" || set.starts_with("~/") {
        let home = env("HOME").or_else(|| env("USERPROFILE"))?;
        let rest = set.strip_prefix("~/").unwrap_or("");
        return Some(PathBuf::from(home).join(rest));
    }
    Some(PathBuf::from(set))
}

/// Whether the key file is there and holds more than white space; the key itself is never returned here.
pub fn external_key_state(path: Option<PathBuf>) -> &'static str {
    let Some(path) = path else { return "missing" };
    match fs::read(path) {
        Ok(bytes) if !bytes.iter().all(|byte| byte.is_ascii_whitespace()) => "present",
        Ok(_) => "empty",
        Err(_) => "missing",
    }
}

/// Writes the provider's key beside the config, readable by the user only
/// where that counts (0600), created that way.
pub fn write_external_key(path: &Path, key: &str) -> io::Result<()> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    fs::create_dir_all(parent)?;
    let nanos = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let tmp = parent.join(format!(".key.tmp.{}.{nanos}.{}", std::process::id(), COUNTER.fetch_add(1, Ordering::Relaxed)));
    let written = {
        let mut open = fs::OpenOptions::new();
        open.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            open.mode(0o600);
        }
        open.open(&tmp).and_then(|mut file| file.write_all(key.as_bytes()))
    };
    match written {
        Ok(()) => fs::rename(&tmp, path)?,
        Err(error) => {
            let _ = fs::remove_file(&tmp);
            return Err(error);
        }
    }
    // a replaced file keeps the mode too
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

/// Another host got the address: the saved key does not belong to it.
pub fn forget_external_key(dir: &Path) {
    let _ = fs::remove_file(dir.join("external.key"));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    fn env<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |name| pairs.iter().find(|(k, _)| *k == name).map(|(_, v)| v.to_string())
    }

    #[test]
    fn claude_config_dir_is_respected() {
        let set = env(&[("CLAUDE_CONFIG_DIR", "/x/claude"), ("HOME", "/h")]);
        assert_eq!(data_dir(set), Some(PathBuf::from("/x/claude/pecking-order")));
        let home = env(&[("CLAUDE_CONFIG_DIR", ""), ("HOME", "/h")]);
        assert_eq!(data_dir(home), Some(PathBuf::from("/h/.claude/pecking-order")));
        let windows = env(&[("USERPROFILE", "/u")]);
        assert_eq!(data_dir(windows), Some(PathBuf::from("/u/.claude/pecking-order")));
        assert_eq!(data_dir(env(&[])), None);
    }

    #[test]
    fn write_then_read_is_identical() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("with space é/pecking-order");
        assert_eq!(read_config(&dir), "");
        let text = "{\n  \"title\": \"é\"\n}\n";
        write_config(&dir, "", text).unwrap();
        assert_eq!(read_config(&dir), text);
        write_config(&dir, text, "{}").unwrap();
        assert_eq!(read_config(&dir), "{}");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "no temporary file stays");
    }

    #[test]
    fn a_changed_file_gives_conflict() {
        let tmp = tempfile::tempdir().unwrap();
        write_config(tmp.path(), "", "one").unwrap();
        fs::write(tmp.path().join("config.json"), "other").unwrap();
        assert_eq!(write_config(tmp.path(), "one", "two"), Err(Conflict::Changed));
        assert_eq!(write_config(tmp.path(), "", "two"), Err(Conflict::Changed));
        assert_eq!(read_config(tmp.path()), "other");
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_config_file_stays_a_link() {
        let tmp = tempfile::tempdir().unwrap();
        let real = tmp.path().join("real.json");
        fs::write(&real, "one").unwrap();
        std::os::unix::fs::symlink(&real, tmp.path().join("config.json")).unwrap();
        write_config(tmp.path(), "one", "two").unwrap();
        assert_eq!(fs::read_to_string(&real).unwrap(), "two");
        assert!(fs::symlink_metadata(tmp.path().join("config.json")).unwrap().is_symlink());
    }

    #[test]
    fn a_reader_never_sees_a_half_file_during_200_writes() {
        let tmp = tempfile::tempdir().unwrap();
        let text = |n: usize| format!("{}{}", n % 10, "x".repeat(200_000));
        write_config(tmp.path(), "", &text(0)).unwrap();
        let done = AtomicBool::new(false);
        std::thread::scope(|scope| {
            let reader = scope.spawn(|| {
                let mut reads = 0;
                while !done.load(Ordering::Relaxed) {
                    // Windows refuses to open a file while it is replaced; that is not a half file.
                    if let Ok(seen) = fs::read_to_string(tmp.path().join("config.json")) {
                        assert_eq!(seen.len(), 200_001, "half a file was read");
                        reads += 1;
                    }
                }
                reads
            });
            for n in 0..200 {
                write_config(tmp.path(), &text(n), &text(n + 1)).unwrap();
            }
            done.store(true, Ordering::Relaxed);
            assert!(reader.join().unwrap() > 0);
        });
    }

    #[test]
    fn records_leave_out_what_is_missing_or_half_written() {
        let tmp = tempfile::tempdir().unwrap();
        let empty = read_records(tmp.path());
        assert!(empty.activity.is_empty() && empty.usage.is_none() && empty.gate.is_none());

        fs::create_dir(tmp.path().join("activity")).unwrap();
        fs::write(tmp.path().join("activity/a.json"), r#"[{"at":1},{"at":2}]"#).unwrap();
        fs::write(tmp.path().join("activity/b.json"), r#"[{"at":3}]"#).unwrap();
        fs::write(tmp.path().join("activity/c.json"), r#"[{"at":4"#).unwrap();
        fs::write(tmp.path().join("activity/d.json.x.tmp"), r#"[{"at":5}]"#).unwrap();
        fs::write(tmp.path().join("usage.json"), r#"{"fiveHour":4"#).unwrap();
        fs::write(tmp.path().join("gate.json"), r#"{"version":"1","seenAt":2}"#).unwrap();
        let records = read_records(tmp.path());
        assert_eq!(records.activity.len(), 3);
        assert!(records.usage.is_none());
        assert_eq!(records.gate.unwrap()["seenAt"], 2);
    }

    #[test]
    fn old_run_folders_go_and_nothing_outside_runs() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        for path in ["runs/old", "runs/new", "activity", "outside/keep"] {
            fs::create_dir_all(dir.join(path)).unwrap();
        }
        fs::write(dir.join("runs/old/task.md"), "t").unwrap();
        fs::write(dir.join("runs/a-file"), "t").unwrap();
        fs::write(dir.join("config.json"), "{}").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.join("outside"), dir.join("runs/link")).unwrap();

        // everything is new now, and 15 days later everything is old
        remove_old_runs(dir, SystemTime::now());
        assert!(dir.join("runs/old").exists());
        let later = SystemTime::now() + Duration::from_secs(15 * 24 * 60 * 60);
        remove_old_runs(dir, later);
        assert!(!dir.join("runs/old").exists());
        assert!(!dir.join("runs/new").exists());
        for kept in ["runs/a-file", "activity", "outside/keep", "config.json"] {
            assert!(dir.join(kept).exists(), "{kept}");
        }
    }

    #[test]
    fn a_run_folder_younger_than_14_days_stays() {
        let tmp = tempfile::tempdir().unwrap();
        fs::create_dir_all(tmp.path().join("runs/one")).unwrap();
        remove_old_runs(tmp.path(), SystemTime::now() + Duration::from_secs(13 * 24 * 60 * 60));
        assert!(tmp.path().join("runs/one").exists());
    }

    fn env_of<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |name| pairs.iter().find(|(k, _)| *k == name).map(|(_, v)| v.to_string())
    }

    #[test]
    fn the_key_file_lives_beside_the_config_unless_one_is_named() {
        let dir = tempfile::tempdir().unwrap();
        let none: Option<String> = None;
        let path = external_key_path(dir.path(), &none, env_of(&[]));
        assert_eq!(path, Some(dir.path().join("external.key")));
        // a named file may start with ~/
        let home = env_of(&[("HOME", "/home/u")]);
        let named = Some("~/keys/provider".to_string());
        assert_eq!(external_key_path(dir.path(), &named, home), Some(PathBuf::from("/home/u/keys/provider")));
        let tilde = Some("~".to_string());
        assert_eq!(external_key_path(dir.path(), &tilde, env_of(&[("HOME", "/h")])), Some(PathBuf::from("/h")));
        // a missing home or an empty name: no path
        assert_eq!(external_key_path(dir.path(), &named, env_of(&[])), None);
        let empty = Some("  ".to_string());
        assert_eq!(external_key_path(dir.path(), &empty, env_of(&[])), None);
    }

    #[test]
    fn the_key_state_never_reads_the_key_out() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(external_key_state(None), "missing");
        assert_eq!(external_key_state(Some(tmp.path().join("gone"))), "missing");
        let path = tmp.path().join("external.key");
        fs::write(&path, "").unwrap();
        assert_eq!(external_key_state(Some(path.clone())), "empty");
        // white space only is no key either; a line break is a normal key
        fs::write(&path, "\n \n").unwrap();
        assert_eq!(external_key_state(Some(path.clone())), "empty");
        fs::write(&path, "secret\n").unwrap();
        assert_eq!(external_key_state(Some(path)), "present");
    }

    #[test]
    fn the_external_key_is_written_0600() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("external.key");
        write_external_key(&path, "secret").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "secret");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // written again: replaced, and the mode stays
        write_external_key(&path, "new").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(fs::read_dir(tmp.path()).unwrap().count() == 1, "no temporary file stays");
    }

    #[test]
    fn forgetting_removes_only_the_beside_config_key() {
        let tmp = tempfile::tempdir().unwrap();
        let named = tmp.path().join("mine.key");
        fs::write(tmp.path().join("external.key"), "a").unwrap();
        fs::write(&named, "b").unwrap();
        forget_external_key(tmp.path());
        assert!(!tmp.path().join("external.key").exists());
        assert!(named.exists());
    }
}
