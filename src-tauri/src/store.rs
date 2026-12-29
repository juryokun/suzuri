//! Settings and memo files on the local disk.

use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::Path, path::PathBuf, time::SystemTime};
use tauri::AppHandle;
#[cfg(not(debug_assertions))]
use tauri::Manager;

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct AppEntry {
    name: String,
    projects: Vec<String>,
    archived: bool,
    archived_projects: Vec<String>,
}

#[derive(Serialize, Deserialize, Default, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    memo_dir: String,
    database: String,
    apps: Vec<AppEntry>,
    vim: bool,
    font_size: u32,
    /// Where a broken settings file was moved; reported once, never saved.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    recovered: Option<String>,
}

#[derive(Serialize)]
pub struct MemoFile {
    name: String,
    content: String,
    modified: u64,
}

fn text<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

/// Where settings and the open history are kept.
#[cfg(not(debug_assertions))]
fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_config_dir().map_err(text)
}

/// Development builds keep everything in `dev-data/` next to the source, so
/// they never touch the installed app's settings or memos.
#[cfg(debug_assertions)]
fn data_dir(_app: &AppHandle) -> Result<PathBuf, String> {
    Ok(Path::new(env!("CARGO_MANIFEST_DIR")).with_file_name("dev-data"))
}

#[cfg(not(debug_assertions))]
fn default_memo_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().document_dir().map_err(text)?.join("Suzuri"))
}

#[cfg(debug_assertions)]
fn default_memo_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("memos"))
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("config.json"))
}

fn now_millis() -> Result<u128, String> {
    Ok(SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_err(text)?
        .as_millis())
}

/// A file that cannot be parsed is set aside, so the app can still start.
fn read_config(path: &Path) -> Result<Config, String> {
    let mut config = match fs::read(path) {
        Ok(bytes) => match serde_json::from_slice::<Config>(&bytes) {
            Ok(config) => config,
            Err(_) => {
                let backup = path.with_extension(format!("json.broken-{}", now_millis()?));
                fs::rename(path, &backup).map_err(text)?;
                Config { recovered: Some(backup.to_string_lossy().into_owned()), ..Config::default() }
            }
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Config::default(),
        Err(e) => return Err(text(e)),
    };
    config.font_size = match config.font_size {
        0 => 13,
        size => size.clamp(10, 32),
    };
    Ok(config)
}

fn load_config(app: &AppHandle) -> Result<Config, String> {
    let mut config = read_config(&config_path(app)?)?;
    if config.memo_dir.is_empty() {
        config.memo_dir = default_memo_dir(app)?.to_string_lossy().into_owned();
    }
    Ok(config)
}

/// Writes through a temporary file so a crash never leaves a half-written memo.
fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    let dir = path.parent().ok_or("invalid path")?;
    fs::create_dir_all(dir).map_err(text)?;
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, content).map_err(text)?;
    fs::rename(&tmp, path).map_err(text)
}

/// The year and month of a memo named by its creation time
/// (`YYYYMMDD-HHMMSS.md`, optionally with `-N`).
fn year_month(name: &str) -> Option<(&str, &str)> {
    let stem = name.strip_suffix(".md")?;
    let mut parts = stem.split('-');
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let (date, time, copy) = (parts.next()?, parts.next()?, parts.next());
    let valid = date.len() == 8
        && digits(date)
        && time.len() == 6
        && digits(time)
        && copy.map_or(true, digits)
        && parts.next().is_none();
    valid.then(|| (&date[..4], &date[4..6]))
}

/// Memos named by date live in `<year>/<month>/`; other files stay at the top.
fn memo_location(dir: &Path, name: &str) -> PathBuf {
    match year_month(name) {
        Some((year, month)) => dir.join(year).join(month).join(name),
        None => dir.join(name),
    }
}

/// Moves dated memos left at the top of the folder into their month. A file
/// already there is never overwritten: the moved one gets a numbered name.
fn file_by_month(dir: &Path) -> std::io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if year_month(&name).is_none() || !entry.path().is_file() {
            continue;
        }
        let mut target = memo_location(dir, &name);
        let stem: String = name.trim_end_matches(".md").chars().take(15).collect();
        let mut copy = 2;
        while target.exists() {
            target = memo_location(dir, &format!("{stem}-{copy}.md"));
            copy += 1;
        }
        fs::create_dir_all(target.parent().unwrap_or(dir))?;
        fs::rename(entry.path(), target)?;
    }
    Ok(())
}

/// The folder itself and its `<year>/<month>` folders.
fn memo_folders(dir: &Path) -> std::io::Result<Vec<PathBuf>> {
    let numbered = |parent: &Path, len: usize| -> std::io::Result<Vec<PathBuf>> {
        let mut found = Vec::new();
        for entry in fs::read_dir(parent)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.len() == len && name.bytes().all(|b| b.is_ascii_digit()) && entry.path().is_dir() {
                found.push(entry.path());
            }
        }
        Ok(found)
    };
    let mut folders = vec![dir.to_path_buf()];
    for year in numbered(dir, 4)? {
        folders.extend(numbered(&year, 2)?);
    }
    Ok(folders)
}

/// The name and path of each memo, without moving or changing anything, so
/// dated memos not yet moved into their month count as well.
pub(crate) fn memo_files(dir: &Path) -> std::io::Result<Vec<(String, PathBuf)>> {
    let mut found = Vec::new();
    for folder in memo_folders(dir)? {
        for entry in fs::read_dir(&folder)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = entry.path();
            if !name.starts_with('.')
                && name.ends_with(".md")
                && path.is_file()
                && (folder == dir || memo_location(dir, &name) == path)
            {
                found.push((name, path));
            }
        }
    }
    Ok(found)
}

/// The memo folder the app uses, found without a running app. A broken settings
/// file is left for the app to set aside.
pub(crate) fn current_memo_dir() -> Result<String, String> {
    #[cfg(debug_assertions)]
    let (data, default) = {
        let data = Path::new(env!("CARGO_MANIFEST_DIR")).with_file_name("dev-data");
        let default = data.join("memos");
        (data, default)
    };
    // The same folders as `app_config_dir` and `document_dir` on macOS.
    #[cfg(not(debug_assertions))]
    let (data, default) = {
        let home = PathBuf::from(std::env::var_os("HOME").ok_or("HOME がありません")?);
        let identifier = "com.juryokun.suzuri";
        (home.join("Library/Application Support").join(identifier), home.join("Documents/Suzuri"))
    };
    let path = data.join("config.json");
    let memo_dir = match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice::<Config>(&bytes)
            .map_err(|e| format!("設定ファイル {} を読めません: {e}", path.display()))?
            .memo_dir,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(e) => return Err(format!("設定ファイル {} を読めません: {e}", path.display())),
    };
    Ok(if memo_dir.is_empty() { default.to_string_lossy().into_owned() } else { memo_dir })
}

/// Only plain `*.md` file names are accepted; the folder follows from the name.
fn memo_path(dir: &str, name: &str) -> Result<PathBuf, String> {
    if name.starts_with('.') || name.contains(['/', '\\']) || !name.ends_with(".md") {
        return Err(format!("invalid memo file name: {name}"));
    }
    Ok(memo_location(Path::new(dir), name))
}

#[tauri::command]
pub fn get_config(app: AppHandle) -> Result<Config, String> {
    load_config(&app)
}

#[tauri::command]
pub fn set_config(app: AppHandle, config: Config) -> Result<(), String> {
    let json = serde_json::to_string_pretty(&config).map_err(text)?;
    write_atomic(&config_path(&app)?, &json)
}

#[tauri::command]
pub fn list_memos(app: AppHandle) -> Result<Vec<MemoFile>, String> {
    let dir = load_config(&app)?.memo_dir;
    let explain = |e: std::io::Error| {
        let hint = if e.kind() == std::io::ErrorKind::PermissionDenied {
            "。システム設定の「プライバシーとセキュリティ」→「ファイルとフォルダ」でアクセスを許可するか、設定で保存フォルダを変えてください"
        } else {
            ""
        };
        format!("保存フォルダ {dir} を読めません: {e}{hint}")
    };
    fs::create_dir_all(&dir).map_err(explain)?;
    let root = Path::new(&dir);
    file_by_month(root).map_err(explain)?;
    let mut memos = Vec::new();
    for folder in memo_folders(root).map_err(explain)? {
        for entry in fs::read_dir(&folder).map_err(explain)? {
            let entry = entry.map_err(text)?;
            let name = entry.file_name().to_string_lossy().into_owned();
            // A file outside the folder its name points to could not be saved back.
            if name.starts_with('.')
                || !name.ends_with(".md")
                || !entry.path().is_file()
                || memo_location(root, &name) != entry.path()
            {
                continue;
            }
            // Skip files that are not UTF-8 rather than failing the whole list.
            let Ok(content) = fs::read_to_string(entry.path()) else {
                continue;
            };
            let modified = entry
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis() as u64);
            memos.push(MemoFile { name, content, modified });
        }
    }
    Ok(memos)
}

#[tauri::command]
pub fn write_memo(app: AppHandle, name: String, content: String) -> Result<(), String> {
    let path = memo_path(&load_config(&app)?.memo_dir, &name)?;
    write_atomic(&path, &content)
}

fn opened_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("opened.json"))
}

/// A missing or broken file only affects ordering, so it reads as empty.
#[tauri::command]
pub fn get_opened(app: AppHandle) -> Result<HashMap<String, u64>, String> {
    Ok(fs::read_to_string(opened_path(&app)?)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default())
}

/// Records when each memo was last opened, for the recent memo lists.
#[tauri::command]
pub fn mark_opened(app: AppHandle, name: String) -> Result<(), String> {
    let path = opened_path(&app)?;
    let mut opened = get_opened(app)?;
    opened.insert(name, now_millis()? as u64);
    write_atomic(&path, &serde_json::to_string(&opened).map_err(text)?)
}

/// Deleted memos are moved to `.trash` inside the memo folder.
#[tauri::command]
pub fn trash_memo(app: AppHandle, name: String) -> Result<(), String> {
    let dir = load_config(&app)?.memo_dir;
    let from = memo_path(&dir, &name)?;
    let trash = Path::new(&dir).join(".trash");
    fs::create_dir_all(&trash).map_err(text)?;
    fs::rename(from, trash.join(format!("{}-{name}", now_millis()?))).map_err(text)?;
    // The history only affects ordering, so the deletion stands even if this fails.
    let _ = forget_opened(&opened_path(&app)?, &name);
    Ok(())
}

/// The memos `trash_memo` put there (`<time>-<name>.md`). The memo folder may
/// be shared with another tool that has its own `.trash`, so nothing else counts.
fn trashed_memos(dir: &Path) -> std::io::Result<Vec<PathBuf>> {
    let entries = match fs::read_dir(dir.join(".trash")) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    let mut found = Vec::new();
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let ours = name.ends_with(".md")
            && name.split_once('-').is_some_and(|(time, _)| time.len() >= 13 && time.bytes().all(|b| b.is_ascii_digit()));
        if ours && entry.file_type()?.is_file() {
            found.push(entry.path());
        }
    }
    Ok(found)
}

#[tauri::command]
pub fn count_trash(app: AppHandle) -> Result<usize, String> {
    let dir = load_config(&app)?.memo_dir;
    Ok(trashed_memos(Path::new(&dir)).map_err(text)?.len())
}

/// Deletes the trashed memos for good.
#[tauri::command]
pub fn empty_trash(app: AppHandle) -> Result<(), String> {
    let dir = load_config(&app)?.memo_dir;
    for path in trashed_memos(Path::new(&dir)).map_err(text)? {
        fs::remove_file(path).map_err(text)?;
    }
    Ok(())
}

fn forget_opened(path: &Path, name: &str) -> Result<(), String> {
    let Ok(json) = fs::read_to_string(path) else {
        return Ok(());
    };
    let mut opened: HashMap<String, u64> = serde_json::from_str(&json).map_err(text)?;
    if opened.remove(name).is_some() {
        write_atomic(path, &serde_json::to_string(&opened).map_err(text)?)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("suzuri-{label}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sets_a_broken_config_aside() {
        let dir = scratch("config");
        let path = dir.join("config.json");
        fs::write(&path, "{ broken").unwrap();

        let config = read_config(&path).unwrap();

        assert!(!path.exists());
        assert_eq!(fs::read_to_string(config.recovered.unwrap()).unwrap(), "{ broken");
        assert_eq!(config.font_size, 13);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keeps_the_font_size_in_range() {
        let dir = scratch("font");
        let path = dir.join("config.json");
        for (written, read) in [(0, 13), (1, 10), (20, 20), (200, 32)] {
            fs::write(&path, format!("{{\"fontSize\":{written}}}")).unwrap();
            assert_eq!(read_config(&path).unwrap().font_size, read);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn forgets_a_deleted_memo() {
        let dir = scratch("opened");
        let path = dir.join("opened.json");
        fs::write(&path, r#"{"a.md":1,"b.md":2}"#).unwrap();

        forget_opened(&path, "a.md").unwrap();

        assert_eq!(fs::read_to_string(&path).unwrap(), r#"{"b.md":2}"#);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn finds_only_its_own_trash() {
        let dir = scratch("trash");
        assert!(trashed_memos(&dir).unwrap().is_empty());
        let trash = dir.join(".trash");
        fs::create_dir_all(trash.join("1767000000000-folder.md")).unwrap();
        for name in ["1767000000000-a.md", "note.md", "2026-12-29.md", "1767000000000-a.png"] {
            fs::write(trash.join(name), "").unwrap();
        }

        assert_eq!(trashed_memos(&dir).unwrap(), vec![trash.join("1767000000000-a.md")]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn folder_follows_the_file_name() {
        let dir = Path::new("/m");
        assert_eq!(memo_location(dir, "20261229-153000.md"), dir.join("2026/12/20261229-153000.md"));
        assert_eq!(memo_location(dir, "20261229-153000-2.md"), dir.join("2026/12/20261229-153000-2.md"));
        for name in ["note.md", "20261229.md", "20261229-153000-a.md", "日付-153000.md"] {
            assert_eq!(memo_location(dir, name), dir.join(name));
        }
    }

    #[test]
    fn moves_dated_memos_without_overwriting() {
        let dir = std::env::temp_dir().join(format!("suzuri-test-{}", std::process::id()));
        let month = dir.join("2026/12");
        fs::create_dir_all(&month).unwrap();
        fs::write(month.join("20261229-153000.md"), "old").unwrap();
        fs::write(dir.join("20261229-153000.md"), "new").unwrap();
        fs::write(dir.join("note.md"), "keep").unwrap();

        file_by_month(&dir).unwrap();

        assert_eq!(fs::read_to_string(month.join("20261229-153000.md")).unwrap(), "old");
        assert_eq!(fs::read_to_string(month.join("20261229-153000-2.md")).unwrap(), "new");
        assert!(!dir.join("20261229-153000.md").exists());
        assert!(dir.join("note.md").exists());
        assert_eq!(memo_folders(&dir).unwrap(), vec![dir.clone(), month]);
        fs::remove_dir_all(dir).unwrap();
    }
}
