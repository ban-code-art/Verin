use std::fs;
use std::path::{Path, PathBuf};

use chrono::Local;
use rusqlite::{params, Connection, ErrorCode, OpenFlags};
use tracing::{error, info, warn};

use crate::infra::error::AppError;
use crate::infra::paths::AppPaths;

pub const LATEST_SCHEMA_VERSION: i32 = 2;
const INIT_SQL_V1: &str = include_str!("migrations/0001_init.sql");
const MIGRATION_SQL_V2: &str = include_str!("migrations/0002_pause_and_segments.sql");
const MAX_DAILY_BACKUPS: usize = 7;

#[derive(Debug, Clone)]
pub struct DatabaseBootstrapInfo {
    pub recovered_from_corrupt: bool,
    pub backup_restored_from: Option<String>,
}

pub fn open_and_initialize(paths: &AppPaths) -> Result<(Connection, DatabaseBootstrapInfo), AppError> {
    let mut bootstrap = DatabaseBootstrapInfo {
        recovered_from_corrupt: false,
        backup_restored_from: None,
    };

    let staging = paths.db_path.with_extension("db.restoring");
    // Finish an interrupted replacement before SQLite can create a fresh database.
    if !paths.db_path.try_exists()? && staging.try_exists()? {
        validate_backup(&staging)?;
        fs::rename(&staging, &paths.db_path)?;
        bootstrap.recovered_from_corrupt = true;
        bootstrap.backup_restored_from = Some("上次中断的恢复副本".into());
    }
    let primary = if paths.db_path.try_exists()? && fs::metadata(&paths.db_path)?.len() == 0 {
        Err(AppError::CorruptDatabase("Empty primary file".into()))
    } else {
        open_checked(&paths.db_path)
    };
    let conn = match primary {
        Ok(c) => c,
        Err(err) if !is_corruption(&err) => return Err(err),
        Err(err) => {
            error!(error = %err, db = %paths.db_path.display(), "Primary SQLite database failed integrity check; attempting recovery");
            let restored = stage_latest_valid_backup(&paths.backups_dir, &staging)?;
            quarantine_corrupt_db(&paths.db_path)?;
            if restored.is_some() {
                fs::rename(&staging, &paths.db_path)?;
            }
            bootstrap.recovered_from_corrupt = true;
            bootstrap.backup_restored_from = restored;
            open_checked(&paths.db_path)?
        }
    };

    run_migrations(&conn, paths)?;
    ensure_daily_backup(&conn, &paths.backups_dir);

    Ok((conn, bootstrap))
}

fn is_corruption(err: &AppError) -> bool {
    match err {
        AppError::Database(e) => matches!(
            e.sqlite_error_code(),
            Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
        ),
        AppError::CorruptDatabase(_) => true,
        _ => false,
    }
}

// VACUUM INTO produces a self-contained database. Never initialize a candidate.
fn validate_backup(path: &Path) -> Result<(), AppError> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let version: i32 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let check: String = conn.query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
    if !(1..=LATEST_SCHEMA_VERSION).contains(&version) || check != "ok" {
        return Err(AppError::Validation("Invalid backup version or integrity".into()));
    }
    conn.query_row("SELECT state FROM runtime_state WHERE id = 1", [], |_| Ok(()))?;
    conn.prepare("SELECT tasks.name, focus_sessions.actual_sec, task_substeps.text,
                         later_items.text, app_settings.key, window_positions.surface_key
                  FROM tasks, focus_sessions, task_substeps, later_items, app_settings, window_positions LIMIT 0")?;
    Ok(())
}

fn open_checked(db_path: &Path) -> Result<Connection, AppError> {
    let conn = Connection::open(db_path)?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA synchronous = NORMAL;
         PRAGMA foreign_keys = ON;
         PRAGMA busy_timeout = 3000;
         PRAGMA temp_store = MEMORY;",
    )?;

    let check: String = conn.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
    if !check.eq_ignore_ascii_case("ok") {
        return Err(AppError::CorruptDatabase(format!("SQLite quick_check failed: {check}")));
    }
    Ok(conn)
}

fn run_migrations(conn: &Connection, paths: &AppPaths) -> Result<(), AppError> {
    let current_version: i32 = conn.query_row("PRAGMA user_version", [], |row| row.get(0))?;
    if current_version > LATEST_SCHEMA_VERSION {
        return Err(AppError::Validation("数据库版本较新，请使用新版应用打开".into()));
    }
    if current_version == LATEST_SCHEMA_VERSION {
        return Ok(());
    }

    if current_version > 0 {
        let ts = Local::now().format("%Y%m%d-%H%M%S");
        let pre_mig = paths
            .backups_dir
            .join(format!("pre-migration-v{current_version}-{ts}.db"));
        if let Err(e) = vacuum_into(conn, &pre_mig) {
            warn!(error = %e, "Pre-migration backup failed; continuing carefully");
        }
    }

    if current_version < 1 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(INIT_SQL_V1)?;
        let now_ms = chrono::Utc::now().timestamp_millis();
        tx.execute(
            "INSERT OR IGNORE INTO runtime_state (id, last_checkpoint_ms) VALUES (1, ?1)",
            params![now_ms],
        )?;
        tx.execute_batch("PRAGMA user_version = 1;")?;
        tx.commit()?;
        info!("Applied SQLite schema migration v1");
    }

    if current_version < 2 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(MIGRATION_SQL_V2)?;
        tx.execute_batch("PRAGMA user_version = 2;")?;
        tx.commit()?;
        info!("Applied SQLite schema migration v2");
    }

    Ok(())
}

pub fn vacuum_into(conn: &Connection, target_path: &Path) -> Result<(), AppError> {
    let temp = target_path.with_extension(format!(
        "db.{}.{}.tmp", std::process::id(), chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
    ));
    let result = (|| {
        conn.execute("VACUUM INTO ?1", params![temp.to_string_lossy()])?;
        fs::rename(&temp, target_path)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

pub fn ensure_daily_backup(conn: &Connection, backups_dir: &Path) {
    let today = Local::now().format("%Y-%m-%d").to_string();
    let target = backups_dir.join(format!("floattodo-{today}.db"));
    if target.exists() && validate_backup(&target).is_ok() {
        return;
    }
    if let Err(e) = vacuum_into(conn, &target) {
        warn!(error = %e, path = %target.display(), "Daily SQLite hot backup failed");
        return;
    }
    info!(path = %target.display(), "Created daily SQLite hot backup");
    prune_old_daily_backups(backups_dir, MAX_DAILY_BACKUPS);
}

fn prune_old_daily_backups(backups_dir: &Path, keep: usize) {
    let Ok(entries) = fs::read_dir(backups_dir) else {
        return;
    };
    let mut daily: Vec<PathBuf> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .and_then(|n| n.strip_prefix("floattodo-")?.strip_suffix(".db"))
                .is_some_and(|date| date.len() == 10
                    && chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_ok())
        })
        .collect();
    daily.sort();
    if daily.len() > keep {
        for old in &daily[..daily.len() - keep] {
            let _ = fs::remove_file(old);
        }
    }
}

fn quarantine_corrupt_db(db_path: &Path) -> Result<(), AppError> {
    if !db_path.exists() {
        return Ok(());
    }
    let ts = Local::now().format("%Y%m%d-%H%M%S");
    let quarantine = db_path
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(format!("floattodo.corrupt-{ts}-{}.db", chrono::Utc::now().timestamp_micros()));
    for suffix in ["-wal", "-shm"] {
        let side = PathBuf::from(format!("{}{suffix}", db_path.to_string_lossy()));
        if side.exists() {
            fs::rename(side, PathBuf::from(format!("{}{suffix}", quarantine.display())))?;
        }
    }
    fs::rename(db_path, &quarantine)?;
    warn!(quarantine = %quarantine.display(), "Quarantined corrupted SQLite database");
    Ok(())
}

fn stage_latest_valid_backup(
    backups_dir: &Path,
    staging: &Path,
) -> Result<Option<String>, AppError> {
    let entries = fs::read_dir(backups_dir)?;
    let mut candidates: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("db"))
        .map(|p| {
            let mtime = fs::metadata(&p)
                .and_then(|m| m.modified())
                .unwrap_or(std::time::UNIX_EPOCH);
            (mtime, p)
        })
        .collect();
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));

    for (_, cand) in candidates {
        if validate_backup(&cand).is_ok() {
            fs::copy(&cand, staging)?;
            validate_backup(staging)?;
            let name = cand
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("backup.db")
                .to_string();
            info!(backup = %name, "Staged latest valid SQLite backup");
            return Ok(Some(name));
        }
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audit_retention_only_prunes_dated_backups() {
        let dir = std::env::temp_dir().join(format!(
            "verin-prune-{}-{}", std::process::id(), chrono::Utc::now().timestamp_micros()
        ));
        fs::create_dir(&dir).unwrap();
        for name in ["floattodo-2025-01-01.db", "floattodo-2025-01-02.db", "floattodo-archive.db"] {
            fs::write(dir.join(name), []).unwrap();
        }
        prune_old_daily_backups(&dir, 1);
        assert!(!dir.join("floattodo-2025-01-01.db").exists());
        assert!(dir.join("floattodo-2025-01-02.db").exists());
        assert!(dir.join("floattodo-archive.db").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
