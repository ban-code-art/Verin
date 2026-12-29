use std::fs;
use std::path::Path;
use std::time::{Duration, SystemTime};

use tracing::error;
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::{fmt, layer::SubscriberExt, util::SubscriberInitExt, EnvFilter};

const LOG_RETENTION_DAYS: u64 = 7;

pub fn init(logs_dir: &Path) -> Option<WorkerGuard> {
    cleanup_old_logs(logs_dir, LOG_RETENTION_DAYS);

    let file_appender = tracing_appender::rolling::daily(logs_dir, "floattodo.log");
    let (non_blocking, guard) = tracing_appender::non_blocking(file_appender);

    let default_level = if std::env::args().any(|a| a == "--debug") {
        "floattodo=debug,floattodo_lib=debug,info"
    } else {
        "floattodo=info,floattodo_lib=info,warn"
    };

    let env_filter =
        EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new(default_level));

    let file_layer = fmt::layer()
        .with_writer(non_blocking)
        .with_ansi(false)
        .with_target(true);

    #[cfg(debug_assertions)]
    {
        let stdout_layer = fmt::layer().with_target(true);
        let _ = tracing_subscriber::registry()
            .with(env_filter)
            .with(file_layer)
            .with(stdout_layer)
            .try_init();
    }

    #[cfg(not(debug_assertions))]
    {
        let _ = tracing_subscriber::registry()
            .with(env_filter)
            .with(file_layer)
            .try_init();
    }

    Some(guard)
}

pub fn install_panic_hook() {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown".to_string());
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| info.payload().downcast_ref::<String>().map(String::as_str))
            .unwrap_or("non-string panic payload");
        let bt = std::backtrace::Backtrace::force_capture();
        error!(
            target: "floattodo::panic",
            location = %location,
            payload = %payload,
            backtrace = %bt,
            "Fatal Rust panic captured"
        );
        default_hook(info);
    }));
}

fn cleanup_old_logs(logs_dir: &Path, retention_days: u64) {
    let cutoff = SystemTime::now()
        .checked_sub(Duration::from_secs(retention_days * 86_400))
        .unwrap_or(SystemTime::UNIX_EPOCH);

    let Ok(entries) = fs::read_dir(logs_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let owned_log = path.file_name().and_then(|n| n.to_str())
            .and_then(|n| n.strip_prefix("floattodo.log."))
            .is_some_and(|date| date.len() == 10
                && chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").is_ok());
        if !owned_log || !entry.file_type().is_ok_and(|kind| kind.is_file()) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if let Ok(modified) = meta.modified() {
            if modified < cutoff {
                let _ = fs::remove_file(path);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audit_log_retention_leaves_unrelated_files_alone() {
        let dir = std::env::temp_dir().join(format!(
            "verin-log-test-{}-{}", std::process::id(), chrono::Utc::now().timestamp_micros()
        ));
        fs::create_dir(&dir).unwrap();
        let old = SystemTime::now() - Duration::from_secs(10 * 86_400);
        for name in ["floattodo.log.2025-06-01", "notes.txt", "floattodo.log.saved"] {
            fs::File::create(dir.join(name)).unwrap().set_modified(old).unwrap();
        }
        cleanup_old_logs(&dir, 7);
        assert!(!dir.join("floattodo.log.2025-06-01").exists());
        assert!(dir.join("notes.txt").exists());
        assert!(dir.join("floattodo.log.saved").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
