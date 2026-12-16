mod config;
mod media;
mod samples;
#[cfg(target_os = "linux")]
mod linux_camera;
mod stream;

use std::{path::PathBuf, process::Command, sync::Mutex};
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
struct AppState {
    config_path: Mutex<Option<PathBuf>>,
    /// KINOKID_RECORD session folder, once created
    record_dir: Mutex<Option<PathBuf>>,
}

fn home(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().home_dir().map_err(|e| e.to_string())
}

/// Reads the config, resolves all paths, and lets the webview stream those files
/// through the asset protocol (scope is widened only to what the config names).
// async: the first-run sample download must not block the main (UI) thread
#[tauri::command(async)]
fn load_config(app: AppHandle, state: State<AppState>) -> Result<config::LoadedConfig, String> {
    let home = home(&app)?;
    let args: Vec<String> = std::env::args().skip(1).collect();
    let path = config::config_path(&home, &args);
    // only the default ~/Kinokid/config.toml gets the demo; an explicit path keeps the example
    let mut first_run = Vec::new();
    if config::config_path(&home, &[]) == path {
        samples::prepare(&path, &mut first_run);
    }
    let mut loaded = config::load(&path, &home)?;
    loaded.warnings.splice(0..0, first_run);
    #[cfg(target_os = "linux")]
    app.state::<linux_camera::Camera>().configure(loaded.settings.linux_camera_bypass_webview.clone());
    #[cfg(not(target_os = "linux"))]
    {
        loaded.settings.linux_camera_bypass_webview = None;
    }
    loaded.debug_sim = std::env::var("KINOKID_SIM").ok().and_then(|s| s.trim().parse().ok());
    loaded.debug_selftest = selftest_report().is_some();
    loaded.debug_record = start_recording(&state)?.map(|p| p.to_string_lossy().into_owned());
    println!(
        "[kinokid] config {} · {} movies · {} warnings",
        path.display(),
        loaded.movies.len(),
        loaded.warnings.len()
    );
    for w in &loaded.warnings {
        println!("[kinokid]   warning: {w}");
    }

    // posters go through asset://, videos over local HTTP (stream.rs)
    let scope = app.asset_protocol_scope();
    for m in &loaded.movies {
        for f in m.poster.iter() {
            let _ = scope.allow_file(f);
        }
    }
    let library = app.state::<stream::Library>();
    library.allow(loaded.movies.iter().flat_map(|m| m.files.iter().map(PathBuf::from)));
    loaded.video_base = library.base().to_string();
    *state.config_path.lock().unwrap() = Some(path);
    Ok(loaded)
}

fn config_dir(state: &State<AppState>) -> Result<PathBuf, String> {
    state
        .config_path
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .ok_or_else(|| "config not loaded yet".to_string())
}

fn open_with_system(path: &std::path::Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let cmd = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let cmd = "xdg-open";
    #[cfg(windows)]
    let cmd = "explorer";
    Command::new(cmd)
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("can't open {}: {e}", path.display()))
}

/// Writes the printable cards page next to the config and opens it in the default browser.
#[tauri::command]
fn save_cards(html: String, state: State<AppState>) -> Result<String, String> {
    let path = config_dir(&state)?.join("cards.html");
    std::fs::write(&path, html).map_err(|e| format!("can't write {}: {e}", path.display()))?;
    open_with_system(&path)?;
    Ok(path.to_string_lossy().into_owned())
}

/// UI events, printed to stdout (handy when the window is fullscreen on a TV).
/// Playlist session state (episode list, seed, position) lives in the OS temp folder: it only
/// has to survive until later the same day. The UI decides whether a saved one still applies.
fn session_file(id: u32) -> std::path::PathBuf {
    std::env::temp_dir().join("kinokid").join(format!("session-{id}.json"))
}

#[tauri::command]
fn load_session(id: u32) -> Option<String> {
    std::fs::read_to_string(session_file(id)).ok()
}

#[tauri::command]
fn save_session(id: u32, state: String) -> Result<(), String> {
    let p = session_file(id);
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&p, state).map_err(|e| format!("can't write {}: {e}", p.display()))
}

#[tauri::command]
fn clear_session(id: u32) {
    let _ = std::fs::remove_file(session_file(id));
}

/// KINOKID_RECORD=<folder>: a new <folder>/<unix time> per launch, for the detector's
/// frames (record_frame) and frames.jsonl (record_log). Replay with scripts/replay.mjs.
fn start_recording(state: &State<AppState>) -> Result<Option<PathBuf>, String> {
    let mut dir = state.record_dir.lock().unwrap();
    if dir.is_none() {
        let Some(root) = std::env::var_os("KINOKID_RECORD").filter(|s| !s.is_empty()) else {
            return Ok(None);
        };
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_secs());
        let d = PathBuf::from(root).join(secs.to_string());
        std::fs::create_dir_all(&d).map_err(|e| format!("KINOKID_RECORD {}: {e}", d.display()))?;
        println!("[kinokid] recording frames to {}", d.display());
        *dir = Some(d);
    }
    Ok(dir.clone())
}

fn record_path(state: &State<AppState>, name: &str) -> Result<PathBuf, String> {
    // names come from the UI: plain file names only
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_') || name.starts_with('.') {
        return Err(format!("bad record file name {name:?}"));
    }
    let dir = state.record_dir.lock().unwrap();
    Ok(dir.as_ref().ok_or("not recording (set KINOKID_RECORD)")?.join(name))
}

/// Raw body = file bytes; header x-name = file name.
#[tauri::command]
fn record_frame(request: tauri::ipc::Request, state: State<AppState>) -> Result<(), String> {
    let name = request.headers().get("x-name").and_then(|v| v.to_str().ok()).unwrap_or("");
    let path = record_path(&state, name)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("record_frame wants raw bytes".into());
    };
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}

#[tauri::command]
fn record_log(lines: String, state: State<AppState>) -> Result<(), String> {
    use std::io::Write;
    let path = record_path(&state, "frames.jsonl")?;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(path).map_err(|e| e.to_string())?;
    f.write_all(lines.as_bytes()).map_err(|e| e.to_string())
}

/// KINOKID_SELFTEST=<report.json>: the UI plays every configured file, reports and quits (src/selftest.js).
fn selftest_report() -> Option<PathBuf> {
    std::env::var_os("KINOKID_SELFTEST").filter(|s| !s.is_empty()).map(PathBuf::from)
}

#[tauri::command]
fn selftest_done(app: AppHandle, report: String) -> Result<(), String> {
    let path = selftest_report().ok_or("not a self-test (set KINOKID_SELFTEST)")?;
    std::fs::write(&path, report).map_err(|e| format!("can't write {}: {e}", path.display()))?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn ui_log(msg: String) {
    println!("[ui] {msg}");
}

#[tauri::command]
fn open_config_folder(state: State<AppState>) -> Result<(), String> {
    open_with_system(&config_dir(&state)?)
}

/// WebKitGTK ships with getUserMedia disabled; switch it on (the permission
/// itself is granted by `on_permission_request` below).
#[cfg(target_os = "linux")]
fn enable_linux_camera(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        use webkit2gtk::{SettingsExt, WebViewExt};
        let wv = webview.inner();
        if let Some(settings) = WebViewExt::settings(&wv) {
            settings.set_enable_media_stream(true);
            settings.set_media_playback_requires_user_gesture(false);
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    use tauri::webview::{PermissionKind, PermissionResponse};
    let builder = tauri::Builder::default();
    #[cfg(target_os = "linux")]
    let builder = builder.manage(linux_camera::Camera::default());
    builder
        .manage(AppState::default())
        .manage(stream::Library::start().expect("can't open a local port for videos"))
        // Only our own UI is ever loaded: grant the camera without a webview prompt
        // (the OS-level camera permission still applies on macOS).
        .on_permission_request(|_, kind| match kind {
            PermissionKind::Camera => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        })
        .on_page_load(|_, p| println!("[kinokid] page {:?} {}", p.event(), p.url()))
        .setup(|_app| {
            println!("[kinokid] starting");
            #[cfg(target_os = "macos")]
            set_dock_icon();
            #[cfg(target_os = "linux")]
            if let Some(w) = _app.get_webview_window("main") {
                enable_linux_camera(&w);
            }
            if selftest_report().is_some() {
                // webviews stop decoding the picture of a window that is covered
                if let Some(w) = _app.get_webview_window("main") {
                    let _ = w.set_always_on_top(true);
                    let _ = w.set_visible_on_all_workspaces(true);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_config,
            save_cards,
            open_config_folder,
            ui_log,
            selftest_done,
            load_session,
            save_session,
            clear_session,
            record_frame,
            record_log,
            #[cfg(target_os = "linux")]
            linux_camera::native_camera_start,
            #[cfg(target_os = "linux")]
            linux_camera::native_camera_frame,
            #[cfg(target_os = "linux")]
            linux_camera::native_camera_stop
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kinokid");
}

/// A bare binary shows the generic "exec" icon in the Dock; a bundled .app already has
/// icon.icns, and setting it again there is harmless.
#[cfg(target_os = "macos")]
fn set_dock_icon() {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSImage};
    use objc2_foundation::NSData;
    let Some(mtm) = MainThreadMarker::new() else { return };
    let data = NSData::with_bytes(include_bytes!("../icons/icon.png"));
    if let Some(img) = NSImage::initWithData(NSImage::alloc(), &data) {
        unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&img)) };
    }
}
