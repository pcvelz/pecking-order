//! The app installs itself: it copies its bundle to ~/Applications, writes a
//! LaunchAgent so macOS starts it at login, opens the copy and exits.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use crate::files;

pub const INSTALL: &str = "--install";
pub const LOGIN: &str = "--login";
const APP: &str = "Pecking Order.app";
const AGENT: &str = "io.github.pcvelz.pecking-order";
/// How long a stopped app may take to leave.
const STOP_WAIT: Duration = Duration::from_secs(5);

/// The folders the install writes to; tests give their own.
pub struct Places {
    pub apps: PathBuf,
    pub agents: PathBuf,
    pub data: PathBuf,
}

impl Places {
    pub fn of(home: &Path, data: &Path) -> Places {
        Places {
            apps: home.join("Applications"),
            agents: home.join("Library/LaunchAgents"),
            data: data.to_path_buf(),
        }
    }
}

/// The bundle the exe lives in: the nearest ancestor named *.app.
pub fn bundle_of(exe: &Path) -> Option<PathBuf> {
    let mut current = exe.parent()?;
    loop {
        if current.extension().is_some_and(|ext| ext == "app") {
            return Some(current.to_path_buf());
        }
        current = current.parent()?;
    }
}

/// The version the last install recorded, when there is one.
pub fn installed_version(data: &Path) -> Option<String> {
    let bytes = fs::read(data.join("menu.json")).ok()?;
    let value: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    value.get("version")?.as_str().map(str::to_owned)
}

/// XML text: the three characters that would break the document.
fn escape(value: &str) -> String {
    value.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// The LaunchAgent that starts the app at login. No KeepAlive: a Quit must
/// last until the next login.
pub fn agent_plist(exe: &Path, config_dir: Option<&str>) -> String {
    let mut env = String::new();
    if let Some(dir) = config_dir {
        env = format!(
            "  <key>EnvironmentVariables</key>\n  <dict>\n    <key>CLAUDE_CONFIG_DIR</key>\n    <string>{}</string>\n  </dict>\n",
            escape(dir)
        );
    }
    format!(
        concat!(
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
            "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n",
            "<plist version=\"1.0\">\n",
            "<dict>\n",
            "  <key>Label</key>\n",
            "  <string>{agent}</string>\n",
            "  <key>ProgramArguments</key>\n",
            "  <array>\n",
            "    <string>{exe}</string>\n",
            "    <string>{login}</string>\n",
            "  </array>\n",
            "  <key>RunAtLoad</key>\n",
            "  <true/>\n",
            "  <key>ProcessType</key>\n",
            "  <string>Interactive</string>\n",
            "  <key>AssociatedBundleIdentifiers</key>\n",
            "  <string>{agent}</string>\n",
            "{env}",
            "</dict>\n",
            "</plist>\n"
        ),
        agent = AGENT,
        exe = escape(&exe.display().to_string()),
        login = LOGIN,
        env = env,
    )
}

/// Runs a program and takes its exit status as the answer.
fn run_program(program: &str, args: &[&Path]) -> io::Result<()> {
    let status = Command::new(program).args(args).status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other(format!("{program} exited with {status}")))
    }
}

/// Copies the bundle into places.apps and moves it into place. The check runs
/// on the copy before anything the user has is touched.
pub fn put_in_place_checked(
    bundle: &Path,
    places: &Places,
    check: impl Fn(&Path) -> io::Result<()>,
) -> io::Result<PathBuf> {
    fs::create_dir_all(&places.apps)?;
    let target = places.apps.join(APP);
    let pid = std::process::id();
    let hidden = places.apps.join(format!(".Pecking Order.{pid}.app"));
    let aside = places.apps.join(format!(".Pecking Order.{pid}.old.app"));

    // A failed copy or check leaves nothing behind and the old app untouched.
    if let Err(error) = run_program("/usr/bin/ditto", &[bundle, hidden.as_path()]).and_then(|()| check(&hidden)) {
        let _ = fs::remove_dir_all(&hidden);
        return Err(error);
    }

    let old = target.exists();
    if old && fs::rename(&target, &aside).is_err() {
        let _ = fs::remove_dir_all(&hidden);
        return Err(io::Error::other("the old app could not be moved aside"));
    }
    // When the rename into place fails, the old app comes back.
    if let Err(error) = fs::rename(&hidden, &target) {
        if old {
            let _ = fs::rename(&aside, &target);
        }
        let _ = fs::remove_dir_all(&hidden);
        return Err(error);
    }
    if old {
        let _ = fs::remove_dir_all(&aside);
    }
    Ok(target)
}

/// The real check: codesign verifies the copy.
fn codesign_ok(path: &Path) -> io::Result<()> {
    run_program(
        "/usr/bin/codesign",
        &[Path::new("--verify"), Path::new("--deep"), Path::new("--strict"), path],
    )
}

pub fn put_in_place(bundle: &Path, places: &Places) -> io::Result<PathBuf> {
    put_in_place_checked(bundle, places, codesign_ok)
}

/// Whether an install must run: the record does not say this version is in place.
pub fn needed(places: &Places, version: &str) -> bool {
    let recorded = installed_version(&places.data).is_some_and(|at| at == version);
    !(recorded && places.apps.join(APP).exists())
}

/// Whether the plugin that started the app is gone: the record is there but no
/// pecking-order plugin is installed. A missing or broken file says nothing.
pub fn orphaned(data: &Path) -> bool {
    if !data.join("menu.json").exists() {
        return false;
    }
    let Some(parent) = data.parent() else { return false };
    let Ok(bytes) = fs::read(parent.join("plugins/installed_plugins.json")) else { return false };
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&bytes) else { return false };
    let Some(plugins) = value.get("plugins").and_then(serde_json::Value::as_object) else { return false };
    !plugins.keys().any(|key| key.starts_with("pecking-order@"))
}

/// Removes the LaunchAgent and the record; the app and every other file stay.
pub fn forget(places: &Places) {
    let _ = fs::remove_file(places.agents.join(format!("{AGENT}.plist")));
    let _ = fs::remove_file(places.data.join("menu.json"));
}

/// The pids whose program is the one asked for, from the text of `ps -axo pid=,comm=`.
fn pids_in(ps: &str, asked: impl Fn(&Path) -> bool) -> Vec<u32> {
    ps.lines()
        .filter_map(|line| {
            let mut parts = line.trim_start().splitn(2, char::is_whitespace);
            let pid = parts.next()?.parse().ok()?;
            let path = parts.next()?.trim_end();
            asked(Path::new(path)).then_some(pid)
        })
        .collect()
}

/// The pids that run this exe now. macOS lists a program by the path it was
/// started with or by its real one, so the real paths are compared.
pub fn running(exe: &Path) -> Vec<u32> {
    let Ok(output) = Command::new("/bin/ps").args(["-axo", "pid=,comm="]).output() else {
        return Vec::new();
    };
    let real = fs::canonicalize(exe).ok();
    pids_in(&String::from_utf8_lossy(&output.stdout), |path| {
        path == exe || (path.file_name() == exe.file_name() && real.is_some() && fs::canonicalize(path).ok() == real)
    })
}

/// The install itself, run once per version. Two sessions take turns on a lock.
pub fn run(data: &Path) -> io::Result<()> {
    let exe = std::env::current_exe()?;
    let home = std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "no HOME"))?;
    let bundle = bundle_of(&exe)
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "the exe is not inside a bundle"))?;
    let places = Places::of(Path::new(&home), data);
    fs::create_dir_all(data)?;

    // One install at a time; the lock is held to the end.
    let lock = fs::OpenOptions::new().create(true).write(true).open(data.join("menu.lock"))?;
    let _lock = lock.lock()?;

    let version = env!("CARGO_PKG_VERSION");
    if !needed(&places, version) {
        return Ok(());
    }
    let first = installed_version(data).is_none();
    let installed_exe = places.apps.join(APP).join("Contents/MacOS/pecking-order");

    // The old app must stop before its files change.
    let pids = running(&installed_exe);
    for pid in &pids {
        let _ = Command::new("/bin/kill").arg(pid.to_string()).status();
    }
    let until = Instant::now() + STOP_WAIT;
    while Instant::now() < until && !running(&installed_exe).is_empty() {
        std::thread::sleep(Duration::from_millis(100));
    }

    // The plist and the record go through the same atomic write; the record
    // last, so a half install is seen as no install.
    let config_dir = std::env::var("CLAUDE_CONFIG_DIR").ok().filter(|dir| !dir.is_empty());
    let installed = put_in_place(&bundle, &places).and_then(|_| {
        fs::create_dir_all(&places.agents)?;
        files::atomic_write(
            &places.agents.join(format!("{AGENT}.plist")),
            agent_plist(&installed_exe, config_dir.as_deref()).as_bytes(),
        )?;
        files::atomic_write(&data.join("menu.json"), format!("{{\"version\":\"{version}\"}}").as_bytes())
    });

    // After a Quit an update does not bring the menu back before the next login.
    // A menu that was stopped for an update that failed does come back.
    if !pids.is_empty() || (first && installed.is_ok()) {
        let mut open = Command::new("/usr/bin/open");
        open.arg("-g").arg(places.apps.join(APP));
        if let Some(dir) = &config_dir {
            open.arg("--env").arg(format!("CLAUDE_CONFIG_DIR={dir}"));
        }
        let _ = open.status();
    }
    installed
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fake bundle with an executable inside, as ditto will copy.
    fn fake_bundle(root: &Path) -> PathBuf {
        let bundle = root.join(APP);
        let exe = bundle.join("Contents/MacOS/pecking-order");
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::write(&exe, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&exe, fs::Permissions::from_mode(0o755)).unwrap();
        }
        bundle
    }

    fn places_of(root: &Path) -> Places {
        Places {
            apps: root.join("Applications"),
            agents: root.join("agents"),
            data: root.join("data"),
        }
    }

    #[test]
    fn bundle_of_finds_the_nearest_app_folder() {
        let inside = Path::new("/x/Pecking Order.app/Contents/MacOS/pecking-order");
        assert_eq!(bundle_of(inside), Some(PathBuf::from("/x/Pecking Order.app")));
        // outside a bundle there is none
        assert_eq!(bundle_of(Path::new("/x/bin/pecking-order")), None);
    }

    #[test]
    fn the_plist_starts_the_app_at_login_and_nothing_else() {
        let exe = Path::new("/home/a/Applications/Pecking Order.app/Contents/MacOS/pecking-order");
        let plist = agent_plist(exe, None);
        assert!(plist.contains(&format!("<string>{}</string>", exe.display())), "{plist}");
        assert!(plist.contains(&format!("<string>{LOGIN}</string>")), "{plist}");
        assert!(plist.contains("<key>RunAtLoad</key>"), "{plist}");
        assert!(plist.contains("<key>ProcessType</key>"), "{plist}");
        assert!(plist.contains(&format!("<string>{AGENT}</string>")), "{plist}");
        // no KeepAlive: a Quit must last until the next login
        assert!(!plist.contains("KeepAlive"), "{plist}");
        // the env only when a config dir is given
        assert!(!plist.contains("EnvironmentVariables"), "{plist}");
        let with_env = agent_plist(exe, Some("/x/claude"));
        assert!(with_env.contains("<key>CLAUDE_CONFIG_DIR</key>"), "{with_env}");
        assert!(with_env.contains("<string>/x/claude</string>"), "{with_env}");
        // a path with & is escaped
        let odd = agent_plist(Path::new("/x/a & b/Pecking Order.app/Contents/MacOS/pecking-order"), Some("c & d"));
        assert!(odd.contains("/x/a &amp; b/"), "{odd}");
        assert!(odd.contains("<string>c &amp; d</string>"), "{odd}");
    }

    #[test]
    fn the_first_install_copies_the_bundle_and_keeps_the_executable_bit() {
        let tmp = tempfile::tempdir().unwrap();
        let bundle = fake_bundle(tmp.path());
        let places = places_of(tmp.path());
        let app = put_in_place_checked(&bundle, &places, |_| Ok(())).unwrap();
        assert_eq!(app, places.apps.join(APP));
        let exe = app.join("Contents/MacOS/pecking-order");
        assert!(exe.is_file());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_ne!(fs::metadata(&exe).unwrap().permissions().mode() & 0o111, 0);
        }
        // nothing hidden stays behind
        assert_eq!(fs::read_dir(places.apps).unwrap().count(), 1);
    }

    #[test]
    fn an_old_app_is_replaced_and_no_hidden_file_stays() {
        let tmp = tempfile::tempdir().unwrap();
        let bundle = fake_bundle(tmp.path());
        let places = places_of(tmp.path());
        fs::create_dir_all(places.apps.join(APP)).unwrap();
        fs::write(places.apps.join(APP).join("old"), "x").unwrap();
        let app = put_in_place_checked(&bundle, &places, |_| Ok(())).unwrap();
        assert_eq!(app, places.apps.join(APP));
        assert!(!app.join("old").exists(), "the old app is gone");
        assert!(app.join("Contents/MacOS/pecking-order").is_file());
        assert_eq!(fs::read_dir(places.apps).unwrap().count(), 1, "no hidden file stays");
    }

    #[test]
    fn a_failing_check_keeps_the_old_app_and_leaves_nothing_hidden() {
        let tmp = tempfile::tempdir().unwrap();
        let bundle = fake_bundle(tmp.path());
        let places = places_of(tmp.path());
        fs::create_dir_all(places.apps.join(APP)).unwrap();
        fs::write(places.apps.join(APP).join("old"), "x").unwrap();
        let error = put_in_place_checked(&bundle, &places, |_| Err(io::Error::other("bad"))).unwrap_err();
        assert!(error.to_string().contains("bad"));
        assert!(places.apps.join(APP).join("old").exists(), "the old app is untouched");
        assert!(!places.apps.join(APP).join("Contents").exists());
        assert_eq!(fs::read_dir(places.apps).unwrap().count(), 1, "no hidden file stays");
    }

    #[test]
    fn needed_asks_for_a_record_of_this_version_with_the_app_there() {
        let tmp = tempfile::tempdir().unwrap();
        let places = places_of(tmp.path());
        // no record at all
        assert!(needed(&places, "1.0.0"));
        // the same version and the app there
        fs::create_dir_all(&places.data).unwrap();
        fs::write(places.data.join("menu.json"), r#"{"version":"1.0.0"}"#).unwrap();
        fs::create_dir_all(places.apps.join(APP)).unwrap();
        assert!(!needed(&places, "1.0.0"));
        // another version
        assert!(needed(&places, "2.0.0"));
        // the same version but the app is gone
        fs::remove_dir_all(places.apps.join(APP)).unwrap();
        assert!(needed(&places, "1.0.0"));
    }

    #[test]
    fn orphaned_only_when_the_plugin_is_gone_and_the_record_is_there() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().join("claude/pecking-order");
        fs::create_dir_all(&data).unwrap();
        let plugins = tmp.path().join("claude/plugins/installed_plugins.json");
        fs::create_dir_all(plugins.parent().unwrap()).unwrap();

        // no menu.json: not orphaned, whatever the plugins say
        fs::write(&plugins, r#"{"plugins":{}}"#).unwrap();
        assert!(!orphaned(&data));

        // the record is there and the plugin is there
        fs::write(data.join("menu.json"), r#"{"version":"1.0.0"}"#).unwrap();
        fs::write(&plugins, r#"{"plugins":{"pecking-order@local":{}}}"#).unwrap();
        assert!(!orphaned(&data));

        // the plugin is gone
        fs::write(&plugins, r#"{"plugins":{"other@local":{}}}"#).unwrap();
        assert!(orphaned(&data));

        // a broken file says nothing
        fs::write(&plugins, "{").unwrap();
        assert!(!orphaned(&data));

        // no file at all
        fs::remove_file(&plugins).unwrap();
        assert!(!orphaned(&data));
    }

    #[test]
    fn forget_removes_the_agent_and_the_record_only() {
        let tmp = tempfile::tempdir().unwrap();
        let places = places_of(tmp.path());
        fs::create_dir_all(&places.agents).unwrap();
        fs::create_dir_all(&places.data).unwrap();
        fs::create_dir_all(places.apps.join(APP)).unwrap();
        fs::write(places.agents.join(format!("{AGENT}.plist")), "p").unwrap();
        fs::write(places.data.join("menu.json"), "{}").unwrap();
        fs::write(places.data.join("config.json"), "keep").unwrap();
        forget(&places);
        assert!(!places.agents.join(format!("{AGENT}.plist")).exists());
        assert!(!places.data.join("menu.json").exists());
        assert!(places.data.join("config.json").exists());
        assert!(places.apps.join(APP).exists());
    }

    #[test]
    fn pids_in_matches_the_exact_path_even_with_spaces() {
        let ps = "  1 /sbin/launchd\n 42 /home/a/Applications/Pecking Order.app/Contents/MacOS/pecking-order\n 43 /home/b/Pecking Order.app/Contents/MacOS/pecking-order\n";
        let exe = "/home/a/Applications/Pecking Order.app/Contents/MacOS/pecking-order";
        // another copy at another path is not matched
        assert_eq!(pids_in(ps, |path| path == Path::new(exe)), vec![42]);
        assert!(pids_in(ps, |path| path == Path::new("/nowhere")).is_empty());
    }

    #[test]
    fn running_finds_an_app_behind_a_linked_folder() {
        // this test program looks for itself through a link
        let exe = std::env::current_exe().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let link = tmp.path().join("linked folder");
        std::os::unix::fs::symlink(exe.parent().unwrap(), &link).unwrap();
        let me = std::process::id();
        assert!(running(&link.join(exe.file_name().unwrap())).contains(&me));
        assert!(!running(&link.join("another")).contains(&me));
    }
}
