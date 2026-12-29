use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

/// Dual-anchor clock abstraction:
/// - `mono_secs()` is strictly monotonic and immune to manual OS clock adjustments / NTP jumps.
/// - `wall_ms()` is UTC Unix milliseconds used for persistence, sleep/hibernate reconciliation, and logs.
pub trait ClockSource: Send + Sync {
    fn mono_secs(&self) -> f64;
    fn wall_ms(&self) -> i64;
}

pub struct SystemClock {
    origin: Instant,
}

impl SystemClock {
    pub fn new() -> Self {
        Self {
            origin: Instant::now(),
        }
    }
}

impl Default for SystemClock {
    fn default() -> Self {
        Self::new()
    }
}

impl ClockSource for SystemClock {
    fn mono_secs(&self) -> f64 {
        self.origin.elapsed().as_secs_f64()
    }

    fn wall_ms(&self) -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }
}

/// Deterministic virtual clock for unit tests (supports independent monotonic advance,
/// wall-clock jump simulation, and OS sleep/hibernate simulation).
pub struct MockClock {
    mono_ms: AtomicU64,
    wall_ms: AtomicI64,
}

impl MockClock {
    pub fn new(initial_wall_ms: i64) -> Self {
        Self {
            mono_ms: AtomicU64::new(0),
            wall_ms: AtomicI64::new(initial_wall_ms),
        }
    }

    /// Normal running time advance (both monotonic and wall clocks advance equally).
    pub fn advance_secs(&self, secs: u64) {
        self.mono_ms.fetch_add(secs * 1000, Ordering::SeqCst);
        self.wall_ms.fetch_add((secs * 1000) as i64, Ordering::SeqCst);
    }

    /// Simulates user manually changing system clock or NTP jump (only wall clock shifts!).
    pub fn jump_wall_secs(&self, delta_secs: i64) {
        self.wall_ms.fetch_add(delta_secs * 1000, Ordering::SeqCst);
    }

    /// Simulates OS sleep/hibernate where monotonic clock pauses while real wall time passes.
    pub fn simulate_sleep_secs(&self, sleep_secs: u64) {
        self.wall_ms
            .fetch_add((sleep_secs * 1000) as i64, Ordering::SeqCst);
    }
}

impl ClockSource for MockClock {
    fn mono_secs(&self) -> f64 {
        self.mono_ms.load(Ordering::SeqCst) as f64 / 1000.0
    }

    fn wall_ms(&self) -> i64 {
        self.wall_ms.load(Ordering::SeqCst)
    }
}
