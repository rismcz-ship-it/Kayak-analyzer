//! The desktop shell: the only Rust in this repo, and deliberately the smallest
//! one that can hold the job.
//!
//! Everything mathematical — the STL parse, the auto-orientation, the plane
//! clipper, the trim sweep, the GZ curve — stays in the webview in TypeScript
//! (`src/lib/**`). The published baseline is produced by
//! `src/lib/hydrostatics.ts`; a Rust re-derivation of any of it could only
//! drift from that spec, so there is no solver logic here and there never
//! should be.
//!
//! The five commands, all reached through `src/lib/host.ts`:
//!
//! | command | why it exists |
//! | --- | --- |
//! | `stl_meta` | name + byte length of a picked file, so the frontend's own 25 MB gate can refuse a file before any of it is read |
//! | `read_stl_bytes` | the file's raw bytes, handed back as an `ArrayBuffer` |
//! | `read_settings` | the settings JSON blob, or `null` on a first run |
//! | `write_settings` | the settings JSON blob |
//! | `save_run_export` | one run export written into the models folder's runs sub-folder |
//!
//! The native file dialog is opened from the FRONTEND with
//! `@tauri-apps/plugin-dialog` (`open`), so this file holds no dialog-API guess:
//! it only ever gets a path the user has already chosen. The plugin is still
//! registered in `run` because that JS call is what drives it.

// GUI subsystem in release, console in dev: without this the shipped app opens a
// terminal window beside it (and closing that terminal kills the app). The dev
// build keeps its console on purpose — that is where `tauri dev` prints errors.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::ffi::OsStr;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

/** The file the app's settings live in, under `%APPDATA%\com.kayak.analyzer`. */
const SETTINGS_FILE: &str = "settings.json";

/**
 * The upload cap, mirroring `MAX_UPLOAD_BYTES` in `src/components/Upload.tsx`.
 * The FRONTEND owns the cap (it decides what the app is willing to parse); this
 * copy is only the last line of defence against pulling a gigantic file into
 * memory whole, so it is a ceiling and never a policy the user is told about.
 */
const MAX_STL_BYTES: u64 = 25 * 1024 * 1024;

/** What the frontend needs to know about a pick before it pays for the bytes. */
#[derive(Serialize)]
pub struct StlMeta {
  name: String,
  size_bytes: u64,
  path: String,
}

fn describe(path: &Path) -> String {
  path.display().to_string()
}

fn stl_meta_of(path: &str) -> Result<StlMeta, String> {
  let path = Path::new(path);
  let is_stl = path
    .extension()
    .and_then(|ext| ext.to_str())
    .is_some_and(|ext| ext.eq_ignore_ascii_case("stl"));
  if !is_stl {
    return Err(format!("{} is not an .stl file", describe(path)));
  }
  let meta = fs::metadata(path).map_err(|err| format!("Could not read {}: {err}", describe(path)))?;
  if !meta.is_file() {
    return Err(format!("{} is not a file", describe(path)));
  }
  let name = path
    .file_name()
    .map(|name| name.to_string_lossy().to_string())
    .unwrap_or_default();
  Ok(StlMeta {
    name,
    size_bytes: meta.len(),
    path: path.to_string_lossy().to_string(),
  })
}

#[tauri::command]
fn stl_meta(path: String) -> Result<StlMeta, String> {
  stl_meta_of(&path)
}

/**
 * The raw bytes of a picked STL, as an `ArrayBuffer`.
 *
 * `Response` rather than `Vec<u8>`: a serde-encoded vector would cross the bridge
 * as a JSON array of numbers, which is several times the size of the file and
 * costs more than the disk read it replaces.
 */
#[tauri::command]
fn read_stl_bytes(path: String) -> Result<Response, String> {
  // Re-measured rather than trusted from an earlier `stl_meta`: the dialog can
  // have been open a while, so a file that grew past the cap in the meantime
  // must not be pulled in whole either.
  let meta = stl_meta_of(&path)?;
  if meta.size_bytes > MAX_STL_BYTES {
    let mb = meta.size_bytes as f64 / (1024.0 * 1024.0);
    return Err(format!(
      "{} is {mb:.1} MB — the app reads at most 25 MB",
      meta.name
    ));
  }
  let bytes = fs::read(path).map_err(|err| format!("Could not read {}: {err}", meta.name))?;
  Ok(Response::new(bytes))
}

fn settings_file(app: &AppHandle) -> Result<PathBuf, String> {
  let dir = app
    .path()
    .app_config_dir()
    .map_err(|err| format!("Could not locate the app settings folder: {err}"))?;
  Ok(dir.join(SETTINGS_FILE))
}

/**
 * The whole settings blob as one string, or `null` when there is no file yet.
 * The blob is OPAQUE here: it is the frontend's own storage keys mapped into
 * one JSON object, so a schema change to the app's storage needs no change in
 * this file.
 */
#[tauri::command]
fn read_settings(app: AppHandle) -> Result<Option<String>, String> {
  let path = settings_file(&app)?;
  match fs::read_to_string(&path) {
    Ok(text) => Ok(Some(text)),
    Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
    Err(err) => Err(format!("Could not read {}: {err}", describe(&path))),
  }
}

/**
 * The settings blob, written ATOMICALLY: a sibling `.tmp` file first, then a
 * rename over the target.
 *
 * `fs::write` on the target truncates it in place, so a crash or a full disk
 * part-way through would leave a truncated settings file behind - and this one
 * file is the user's whole saved state. A
 * rename replaces it in one step instead, so the file on disk is either the old
 * blob or the new one, never half of either.
 */
#[tauri::command]
fn write_settings(app: AppHandle, json: String) -> Result<(), String> {
  let path = settings_file(&app)?;
  if let Some(dir) = path.parent() {
    fs::create_dir_all(dir).map_err(|err| format!("Could not create {}: {err}", describe(dir)))?;
  }
  let mut tmp = path.clone().into_os_string();
  tmp.push(".tmp");
  let tmp = PathBuf::from(tmp);
  fs::write(&tmp, &json).map_err(|err| format!("Could not write {}: {err}", describe(&tmp)))?;
  fs::rename(&tmp, &path).map_err(|err| {
    // A rename that failed leaves the old blob intact and a stray .tmp behind;
    // the .tmp is removed so the next attempt does not trip over it.
    let _ = fs::remove_file(&tmp);
    format!("Could not write {}: {err}", describe(&path))
  })
}

/**
 * One run export, written ATOMICALLY the way `write_settings` writes: a sibling
 * `.tmp` first, then a rename over the target.
 *
 * The two names are checked BEFORE anything touches the filesystem, because the
 * frontend owns the destination: it hands over a folder the user chose in
 * Settings and a leaf name it built itself, and a name that is not a single
 * component - a separator, `..`, a drive prefix - would write somewhere the
 * user never picked. A rejected name therefore
 * refuses the whole save rather than being sanitised into a different one -
 * a silent rewrite would put the file where the frontend did not say it went.
 *
 * `contents` is the body `src/lib/export-run.ts` produced, and it is OPAQUE here
 * exactly as the settings blob is: the record's schema is the frontend's, so a
 * field added to a saved run needs no change in this file.
 */
#[tauri::command]
fn save_run_export(
  models_folder: String,
  folder_name: String,
  file_name: String,
  contents: String,
) -> Result<String, String> {
  let models_folder = models_folder.trim();
  if models_folder.is_empty() {
    return Err("No models folder is set — choose one in Settings first".to_string());
  }
  let folder_name = run_folder_leaf(&folder_name, "folder name")?;
  let file_name = run_folder_leaf(&file_name, "file name")?;

  let dir = Path::new(models_folder).join(&folder_name);
  fs::create_dir_all(&dir).map_err(|err| format!("Could not create {}: {err}", describe(&dir)))?;
  let path = dir.join(&file_name);

  let mut tmp = path.clone().into_os_string();
  tmp.push(".tmp");
  let tmp = PathBuf::from(tmp);
  fs::write(&tmp, &contents).map_err(|err| format!("Could not write {}: {err}", describe(&tmp)))?;
  fs::rename(&tmp, &path).map_err(|err| {
    // Same as the settings write: a failed rename leaves the old file intact and
    // a stray .tmp behind, and the .tmp is removed so the next attempt does not
    // trip over it.
    let _ = fs::remove_file(&tmp);
    format!("Could not write {}: {err}", describe(&path))
  })?;

  Ok(path.to_string_lossy().to_string())
}

/// A leaf name the app may write into: one component, never a path.
fn run_folder_leaf(name: &str, label: &str) -> Result<String, String> {
  let trimmed = name.trim();
  if trimmed.is_empty() {
    return Err(format!("The {label} must not be empty"));
  }
  let path = Path::new(trimmed);
  // One component, and nothing else. The tests are `Path`'s own, not a list of
  // banned characters, because the escapes a character list misses are real on
  // Windows: a drive prefix (`C:run`) passes a separator check yet `Path::join`
  // REPLACES the whole path with it, so the save would land outside the folder
  // the user picked. Comparing `file_name` against the WHOLE string catches
  // that, because a prefix is not part of the file name; a trailing separator
  // is checked separately because it names a directory, not a file.
  let parent_is_empty = path.parent().map(|p| p.as_os_str().is_empty()).unwrap_or(true);
  let is_bare_file = path.file_name() == Some(OsStr::new(trimmed));
  let ends_with_separator = trimmed.ends_with('/') || trimmed.ends_with('\\');
  if !parent_is_empty || !is_bare_file || ends_with_separator {
    return Err(format!("The {label} must be a single name, not a path"));
  }
  Ok(trimmed.to_string())
}

fn main() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .invoke_handler(tauri::generate_handler![
      stl_meta,
      read_stl_bytes,
      read_settings,
      write_settings,
      save_run_export
    ])
    .run(tauri::generate_context!())
    .expect("error while running the Kayak Analyzer shell");
}