use std::fs;
use std::path::PathBuf;

use super::error::AppError;

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub backups_dir: PathBuf,
    pub logs_dir: PathBuf,
}

impl AppPaths {
    /// Resolves data directories in strict precedence order:
    /// 1. CLI flag `--data-dir <path>`
    /// 2. Env var `FLOATTODO_DATA_DIR`
    /// 3. `%LOCALAPPDATA%\FloatTodo` (fallback to temp dir if unavailable)
    pub fn resolve_from_env_and_args() -> Result<Self, AppError> {
        let args: Vec<String> = std::env::args().collect();
        let cli_dir = parse_data_dir_arg(&args);
        let env_dir = std::env::var_os("FLOATTODO_DATA_DIR")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);

        let base = cli_dir
            .or(env_dir)
            .or_else(|| {
                std::env::var_os("LOCALAPPDATA")
                    .map(PathBuf::from)
                    .map(|p| p.join("FloatTodo"))
            })
            .unwrap_or_else(|| std::env::temp_dir().join("FloatTodo"));

        Self::from_base_dir(base)
    }

    pub fn from_base_dir(data_dir: PathBuf) -> Result<Self, AppError> {
        let backups_dir = data_dir.join("backups");
        let logs_dir = data_dir.join("logs");
        fs::create_dir_all(&data_dir)?;
        fs::create_dir_all(&backups_dir)?;
        fs::create_dir_all(&logs_dir)?;

        let db_path = data_dir.join("floattodo.db");
        Ok(Self {
            data_dir,
            db_path,
            backups_dir,
            logs_dir,
        })
    }
}

fn parse_data_dir_arg(args: &[String]) -> Option<PathBuf> {
    let mut i = 1;
    while i < args.len() {
        if args[i] == "--data-dir" {
            if let Some(val) = args.get(i + 1) {
                if !val.trim().is_empty() {
                    return Some(PathBuf::from(val));
                }
            }
        } else if let Some(val) = args[i].strip_prefix("--data-dir=") {
            if !val.trim().is_empty() {
                return Some(PathBuf::from(val));
            }
        }
        i += 1;
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_split_and_equals_data_dir_flags() {
        let a = vec![
            "floattodo.exe".to_string(),
            "--data-dir".to_string(),
            "C:\\Temp\\FT1".to_string(),
        ];
        assert_eq!(parse_data_dir_arg(&a), Some(PathBuf::from("C:\\Temp\\FT1")));

        let b = vec![
            "floattodo.exe".to_string(),
            "--data-dir=C:\\Temp\\FT2".to_string(),
        ];
        assert_eq!(parse_data_dir_arg(&b), Some(PathBuf::from("C:\\Temp\\FT2")));
    }

    #[test]
    fn creates_subdirectories_under_custom_base() {
        let dir = std::env::temp_dir().join(format!(
            "floattodo_paths_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        let paths = AppPaths::from_base_dir(dir.clone()).expect("create dirs");
        assert!(paths.data_dir.is_dir());
        assert!(paths.backups_dir.is_dir());
        assert!(paths.logs_dir.is_dir());
        assert_eq!(paths.db_path, dir.join("floattodo.db"));
        let _ = fs::remove_dir_all(&dir);
    }
}
