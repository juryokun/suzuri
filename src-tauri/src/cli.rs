//! Commands answered on the terminal without starting the app, for callers that
//! need a result, which a `suzuri://` URL cannot return. Nothing is written.

use crate::store;
use std::{ffi::OsString, fs, path::Path};

const USAGE: &str = "使い方: suzuri exists --key <キー> | --file <ファイル名>";

enum Target {
    Key(String),
    File(String),
}

/// Runs the command in `args` and returns its exit code: 0 when the memo exists,
/// 1 when it does not, 2 on failure. `None` when `args` is not a command.
pub fn run(args: impl IntoIterator<Item = OsString>) -> Option<i32> {
    let mut args = args.into_iter();
    if args.next()? != "exists" {
        return None;
    }
    let found = target(args).and_then(|target| exists(Path::new(&store::current_memo_dir()?), &target));
    Some(match found {
        Ok(found) => {
            println!("{found}");
            i32::from(!found)
        }
        Err(e) => {
            eprintln!("{e}");
            2
        }
    })
}

fn target(args: impl Iterator<Item = OsString>) -> Result<Target, String> {
    let args: Vec<String> = args.map(|a| a.into_string().map_err(|_| USAGE.to_string())).collect::<Result<_, _>>()?;
    match args.as_slice() {
        [flag, value] if flag == "--key" && !value.is_empty() => Ok(Target::Key(value.clone())),
        [flag, value] if flag == "--file" && !value.is_empty() => Ok(Target::File(value.clone())),
        _ => Err(USAGE.into()),
    }
}

/// An unreadable folder is an error, never "no such memo".
fn exists(dir: &Path, target: &Target) -> Result<bool, String> {
    let explain = |e: std::io::Error| format!("保存フォルダ {} を読めません: {e}", dir.display());
    for (name, path) in store::memo_files(dir).map_err(explain)? {
        match target {
            Target::File(file) if *file == name => return Ok(true),
            Target::File(_) => {}
            Target::Key(key) => match fs::read_to_string(&path) {
                Ok(content) if key_of(&content).as_deref() == Some(key) => return Ok(true),
                Ok(_) => {}
                // The app does not list files that are not UTF-8 either.
                Err(e) if e.kind() == std::io::ErrorKind::InvalidData => {}
                Err(e) => return Err(format!("{} を読めません: {e}", path.display())),
            },
        }
    }
    Ok(false)
}

/// The `key` in the front matter, read the way `parseMemo` in `src/memo.ts` does.
fn key_of(content: &str) -> Option<String> {
    let rest = content.strip_prefix("---\n").or_else(|| content.strip_prefix("---\r\n"))?;
    let yaml = &rest[..rest.find("\n---")?];
    let meta: serde_yaml_ng::Value = serde_yaml_ng::from_str(yaml).ok()?;
    match meta.get("key")? {
        serde_yaml_ng::Value::String(s) => Some(s.clone()),
        serde_yaml_ng::Value::Number(n) => Some(n.to_string()),
        serde_yaml_ng::Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn folder(label: &str, files: &[(&str, &str)]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("suzuri-cli-{label}-{}", std::process::id()));
        for (name, content) in files {
            let path = dir.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, content).unwrap();
        }
        dir
    }

    #[test]
    fn finds_a_memo_by_key_or_file() {
        let dir = folder(
            "find",
            &[
                ("2026/12/20261229-153000.md", "---\nkey: myapp:42\ntitle: a\n---\n\nbody"),
                ("note.md", "---\r\nkey: \"調査 1\"\r\n---\r\n"),
                (".trash/1767000000000-b.md", "---\nkey: gone\n---\n"),
                ("body.md", "key: loose\n"),
            ],
        );
        let has = |t: Target| exists(&dir, &t).unwrap();

        assert!(has(Target::Key("myapp:42".into())));
        assert!(has(Target::Key("調査 1".into())));
        assert!(!has(Target::Key("myapp:4".into())));
        assert!(!has(Target::Key("gone".into())));
        assert!(!has(Target::Key("loose".into())));
        assert!(has(Target::File("20261229-153000.md".into())));
        assert!(has(Target::File("note.md".into())));
        assert!(!has(Target::File("1767000000000-b.md".into())));
        assert!(!has(Target::File("2026/12/20261229-153000.md".into())));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_missing_folder_is_an_error() {
        let dir = std::env::temp_dir().join("suzuri-cli-no-such-folder");
        assert!(exists(&dir, &Target::Key("a".into())).is_err());
    }

    #[test]
    fn reads_a_folded_key() {
        // `yaml` wraps long values over several lines.
        assert_eq!(key_of("---\nkey: a long\n  key\n---\n").as_deref(), Some("a long key"));
        assert_eq!(key_of("---\nkey: 42\n---\n").as_deref(), Some("42"));
    }

    #[test]
    fn takes_exactly_one_target() {
        let parse = |args: &[&str]| target(args.iter().map(OsString::from));
        assert!(matches!(parse(&["--key", "a"]), Ok(Target::Key(_))));
        assert!(matches!(parse(&["--file", "a.md"]), Ok(Target::File(_))));
        for args in [&[][..], &["--key"], &["--key", ""], &["--name", "a"], &["--key", "a", "--file", "b"]] {
            assert!(parse(args).is_err());
        }
    }
}
