use serde::{Deserialize, Serialize};
use std::collections::HashSet;

use crate::domain::models::WindowSurface;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkArea {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub dpi_scale: f64,
}

impl WorkArea {
    pub fn width(&self) -> i32 {
        (self.right - self.left).max(1)
    }

    pub fn height(&self) -> i32 {
        (self.bottom - self.top).max(1)
    }

    pub fn signature(&self) -> String {
        format!("{},{},{},{}", self.left, self.top, self.right, self.bottom)
    }
}

/// The capsule can occupy taskbar space; larger surfaces use the desktop work area.
pub fn bounds_for_surface(
    surface: WindowSurface,
    monitor: WorkArea,
    work: WorkArea,
) -> WorkArea {
    match surface {
        WindowSurface::Capsule => monitor,
        WindowSurface::Rest | WindowSurface::Standard => work,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RectF {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnchorPoint {
    pub u_x: f64,
    pub u_y: f64,
    pub ax: f64,
    pub ay: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdaptiveTarget {
    pub rect: RectF,
    pub anchor: AnchorPoint,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OriginReason {
    SavedExact,
    BoundaryCorrected,
    MonitorDisconnectedCenter,
    FirstRunCenter,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedWindowPos {
    pub x: i32,
    pub y: i32,
    pub monitor_id: String,
    pub work_sig: String,
    pub dpi_scale: f64,
    pub is_custom: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedOrigin {
    pub rect: RectF,
    pub reason: OriginReason,
}

#[inline]
pub fn clamp01(v: f64) -> f64 {
    v.clamp(0.0, 1.0)
}

#[inline]
pub fn logical_to_physical(logical_px: f64, dpi_scale: f64) -> f64 {
    (logical_px * dpi_scale.max(0.5)).round()
}

/// Unbreakable 4-wall boundary invariant on VisualRect:
/// Allows exact 0px flush edges and corners, handles oversized rects cleanly,
/// supports negative virtual-desktop coordinates on secondary monitors.
pub fn clamp_rect(rect: RectF, work: WorkArea) -> RectF {
    let work_w = work.width() as f64;
    let work_h = work.height() as f64;
    let work_l = work.left as f64;
    let work_t = work.top as f64;
    let work_r = work.right as f64;
    let work_b = work.bottom as f64;

    let w = rect.w.min(work_w).max(1.0);
    let h = rect.h.min(work_h).max(1.0);
    let max_x = work_r - w;
    let max_y = work_b - h;
    let x = rect.x.clamp(work_l, max_x);
    let y = rect.y.clamp(work_t, max_y);
    RectF { x, y, w, h }
}

/// Continuous Normalized Visual Anchor (zero 9-zone hard thresholds).
pub fn compute_continuous_anchor(from: RectF, work: WorkArea) -> AnchorPoint {
    let slack_x = (work.width() as f64) - from.w;
    let slack_y = (work.height() as f64) - from.h;
    let u_x = if slack_x > 1.0 {
        clamp01((from.x - work.left as f64) / slack_x)
    } else {
        0.5
    };
    let u_y = if slack_y > 1.0 {
        clamp01((from.y - work.top as f64) / slack_y)
    } else {
        0.5
    };
    AnchorPoint {
        u_x,
        u_y,
        ax: from.x + u_x * from.w,
        ay: from.y + u_y * from.h,
    }
}

pub fn compute_adaptive_target(from: RectF, target_w: f64, target_h: f64, work: WorkArea) -> AdaptiveTarget {
    let anchor = compute_continuous_anchor(from, work);
    let raw = RectF {
        x: anchor.ax - anchor.u_x * target_w,
        y: anchor.ay - anchor.u_y * target_h,
        w: target_w,
        h: target_h,
    };
    let clamped = clamp_rect(raw, work);
    AdaptiveTarget {
        rect: RectF {
            x: clamped.x.round(),
            y: clamped.y.round(),
            w: clamped.w.round(),
            h: clamped.h.round(),
        },
        anchor,
    }
}

/// Computes the union bounding box of two visual rectangles plus padding for single-resize morph canvas.
pub fn compute_morph_union(a: RectF, b: RectF, pad_phys: f64) -> RectF {
    let min_x = a.x.min(b.x) - pad_phys;
    let min_y = a.y.min(b.y) - pad_phys;
    let max_x = (a.x + a.w).max(b.x + b.w) + pad_phys;
    let max_y = (a.y + a.h).max(b.y + b.h) + pad_phys;
    RectF {
        x: min_x.floor(),
        y: min_y.floor(),
        w: (max_x - min_x).ceil().max(1.0),
        h: (max_y - min_y).ceil().max(1.0),
    }
}

/// 3-Tier Hidden Emergence Resolution:
/// 1. Saved pos on online monitor & inside work area -> SavedExact
/// 2. Online monitor but work area/DPI shifted -> BoundaryCorrected (minimal displacement)
/// 3. Disconnected monitor or no saved history -> active monitor work-area center
pub fn resolve_hidden_origin(
    saved: Option<&SavedWindowPos>,
    w: f64,
    h: f64,
    active_work: WorkArea,
    connected_monitors: &HashSet<String>,
) -> ResolvedOrigin {
    let center = || {
        let cx = active_work.left as f64 + ((active_work.width() as f64) - w) / 2.0;
        let cy = active_work.top as f64 + ((active_work.height() as f64) - h) / 2.0;
        clamp_rect(
            RectF {
                x: cx.round(),
                y: cy.round(),
                w,
                h,
            },
            active_work,
        )
    };

    let Some(pos) = saved else {
        return ResolvedOrigin {
            rect: center(),
            reason: OriginReason::FirstRunCenter,
        };
    };

    if !connected_monitors.contains(&pos.monitor_id) {
        return ResolvedOrigin {
            rect: center(),
            reason: OriginReason::MonitorDisconnectedCenter,
        };
    }

    let clamped = clamp_rect(
        RectF {
            x: pos.x as f64,
            y: pos.y as f64,
            w,
            h,
        },
        active_work,
    );
    let moved = (clamped.x - pos.x as f64).abs() > 0.5 || (clamped.y - pos.y as f64).abs() > 0.5;
    ResolvedOrigin {
        rect: clamped,
        reason: if moved {
            OriginReason::BoundaryCorrected
        } else {
            OriginReason::SavedExact
        },
    }
}

/// Zero-dead-zone wall absorption during drag:
/// Clamps visual rect to `work` and adjusts virtual drag origin so reversing immediately tracks 1:1.
pub fn clamp_drag_with_absorption(
    origin_x: &mut f64,
    origin_y: &mut f64,
    dx: f64,
    dy: f64,
    w: f64,
    h: f64,
    work: WorkArea,
) -> RectF {
    let desired_x = *origin_x + dx;
    let desired_y = *origin_y + dy;
    let clamped = clamp_rect(
        RectF {
            x: desired_x,
            y: desired_y,
            w,
            h,
        },
        work,
    );
    if (clamped.x - desired_x).abs() > 0.01 {
        *origin_x = clamped.x - dx;
    }
    if (clamped.y - desired_y).abs() > 0.01 {
        *origin_y = clamped.y - dy;
    }
    clamped
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ResizeEdge {
    N,
    S,
    E,
    W,
    Ne,
    Nw,
    Se,
    Sw,
}

/// Computes the new physical rectangle during capsule edge/corner resizing.
/// Strictly keeps the opposite edge(s) anchored while obeying min/max dimensions and screen bounds.
#[allow(clippy::too_many_arguments)]
pub fn compute_resized_capsule_rect(
    origin: RectF,
    edge: ResizeEdge,
    dx_phys: f64,
    dy_phys: f64,
    min_w_phys: f64,
    max_w_phys: f64,
    min_h_phys: f64,
    max_h_phys: f64,
    bounds: WorkArea,
) -> RectF {
    let bounds_l = bounds.left as f64;
    let bounds_t = bounds.top as f64;
    let bounds_r = bounds.right as f64;
    let bounds_b = bounds.bottom as f64;
    let bounds_w = (bounds_r - bounds_l).max(1.0);
    let bounds_h = (bounds_b - bounds_t).max(1.0);

    let eff_max_w = max_w_phys.min(bounds_w).max(1.0);
    let eff_min_w = min_w_phys.min(eff_max_w).max(1.0);
    let eff_max_h = max_h_phys.min(bounds_h).max(1.0);
    let eff_min_h = min_h_phys.min(eff_max_h).max(1.0);

    let orig_l = origin.x;
    let orig_t = origin.y;
    let orig_r = origin.x + origin.w;
    let orig_b = origin.y + origin.h;

    let (mut left, mut right) = (orig_l, orig_r);
    let (mut top, mut bottom) = (orig_t, orig_b);

    match edge {
        ResizeEdge::W | ResizeEdge::Nw | ResizeEdge::Sw => {
            let max_l = orig_r - eff_min_w;
            let min_l = bounds_l.max(orig_r - eff_max_w).min(max_l);
            left = (orig_l + dx_phys).clamp(min_l, max_l);
            right = orig_r;
        }
        ResizeEdge::E | ResizeEdge::Ne | ResizeEdge::Se => {
            let min_r = orig_l + eff_min_w;
            let max_r = bounds_r.min(orig_l + eff_max_w).max(min_r);
            left = orig_l;
            right = (orig_r + dx_phys).clamp(min_r, max_r);
        }
        ResizeEdge::N | ResizeEdge::S => {}
    }

    match edge {
        ResizeEdge::N | ResizeEdge::Ne | ResizeEdge::Nw => {
            let max_t = orig_b - eff_min_h;
            let min_t = bounds_t.max(orig_b - eff_max_h).min(max_t);
            top = (orig_t + dy_phys).clamp(min_t, max_t);
            bottom = orig_b;
        }
        ResizeEdge::S | ResizeEdge::Se | ResizeEdge::Sw => {
            let min_b = orig_t + eff_min_h;
            let max_b = bounds_b.min(orig_t + eff_max_h).max(min_b);
            top = orig_t;
            bottom = (orig_b + dy_phys).clamp(min_b, max_b);
        }
        ResizeEdge::E | ResizeEdge::W => {}
    }

    RectF {
        x: left.round(),
        y: top.round(),
        w: (right - left).round().max(1.0),
        h: (bottom - top).round().max(1.0),
    }
}

/// Computes the exact destination rectangle for any live surface transition (`Standard <-> Capsule`,
/// `Capsule <-> Rest`, `Standard <-> Rest`).
/// - Expanding from `Capsule` always anchors continuously inside `work`.
/// - Returning to `Capsule` restores `anchored_capsule` with 0px drift when the user hasn't moved
///   the expanded window; otherwise collapses smoothly from `from` via continuous spatial anchoring.
#[allow(clippy::too_many_arguments)]
pub fn resolve_transition_target(
    from: RectF,
    to_surface: WindowSurface,
    target_w: f64,
    target_h: f64,
    anchored_capsule: Option<RectF>,
    monitor: WorkArea,
    work: WorkArea,
) -> RectF {
    match to_surface {
        WindowSurface::Capsule => {
            let cap_bounds = bounds_for_surface(WindowSurface::Capsule, monitor, work);
            if let Some(orig) = anchored_capsule {
                if (orig.w - target_w).abs() < 1.5 && (orig.h - target_h).abs() < 1.5 {
                    let exact = clamp_rect(
                        RectF {
                            x: orig.x,
                            y: orig.y,
                            w: target_w,
                            h: target_h,
                        },
                        cap_bounds,
                    );
                    return RectF {
                        x: exact.x.round(),
                        y: exact.y.round(),
                        w: exact.w.round(),
                        h: exact.h.round(),
                    };
                }
                return compute_adaptive_target(orig, target_w, target_h, cap_bounds).rect;
            }
            // User moved the expanded surface or never had a capsule anchor: collapse in place within work area.
            compute_adaptive_target(from, target_w, target_h, work).rect
        }
        WindowSurface::Standard | WindowSurface::Rest => {
            compute_adaptive_target(from, target_w, target_h, work).rect
        }
    }
}

/// Adjusts `standard` surface height (e.g. switching between Home and Settings/Tasks)
/// while preserving X and minimizing vertical movement within `work`.
pub fn compute_height_adjusted_rect(current: RectF, new_w: f64, new_h: f64, work: WorkArea) -> RectF {
    let clamped = clamp_rect(
        RectF {
            x: current.x,
            y: current.y,
            w: new_w,
            h: new_h,
        },
        work,
    );
    RectF {
        x: clamped.x.round(),
        y: clamped.y.round(),
        w: clamped.w.round(),
        h: clamped.h.round(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capsule_taskbar_drag_and_saved_recovery_use_full_monitor_at_every_edge() {
        let online: HashSet<String> = ["DISPLAY2".to_string()].into_iter().collect();
        for dpi in [1.0, 1.25, 1.5, 2.0] {
            let monitor = WorkArea {
                left: -2560,
                top: -1600,
                right: 0,
                bottom: 0,
                dpi_scale: dpi,
            };
            let w = logical_to_physical(320.0, dpi);
            let h = logical_to_physical(52.0, dpi);
            for edge in 0..4 {
                let mut work = monitor;
                match edge {
                    0 => work.bottom -= 72,
                    1 => work.top += 72,
                    2 => work.left += 72,
                    _ => work.right -= 72,
                }
                let bounds = bounds_for_surface(WindowSurface::Capsule, monitor, work);
                let center_x = monitor.left as f64 + (monitor.width() as f64 - w) / 2.0;
                let center_y = monitor.top as f64 + (monitor.height() as f64 - h) / 2.0;
                let (dx, dy, expected_x, expected_y) = match edge {
                    0 => (0.0, 10000.0, center_x, monitor.bottom as f64 - h),
                    1 => (0.0, -10000.0, center_x, monitor.top as f64),
                    2 => (-10000.0, 0.0, monitor.left as f64, center_y),
                    _ => (10000.0, 0.0, monitor.right as f64 - w, center_y),
                };
                let mut origin_x = center_x;
                let mut origin_y = center_y;
                let dragged = clamp_drag_with_absorption(
                    &mut origin_x, &mut origin_y, dx, dy, w, h, bounds,
                );
                assert_eq!((dragged.x, dragged.y), (expected_x, expected_y));
                let saved = SavedWindowPos {
                    x: dragged.x.round() as i32,
                    y: dragged.y.round() as i32,
                    monitor_id: "DISPLAY2".into(),
                    work_sig: bounds.signature(),
                    dpi_scale: dpi,
                    is_custom: true,
                };
                let restored = resolve_hidden_origin(Some(&saved), w, h, bounds, &online);
                assert_eq!(restored.reason, OriginReason::SavedExact);
                assert_eq!((restored.rect.x, restored.rect.y), (saved.x as f64, saved.y as f64));

                let reverse = clamp_drag_with_absorption(
                    &mut origin_x,
                    &mut origin_y,
                    dx - dx.signum(),
                    dy - dy.signum(),
                    w,
                    h,
                    bounds,
                );
                assert_eq!(reverse.x, dragged.x - dx.signum());
                assert_eq!(reverse.y, dragged.y - dy.signum());

                for surface in [WindowSurface::Rest, WindowSurface::Standard] {
                    let target = compute_adaptive_target(
                        restored.rect,
                        logical_to_physical(376.0, dpi),
                        logical_to_physical(344.0, dpi),
                        bounds_for_surface(surface, monitor, work),
                    ).rect;
                    assert!(target.x >= work.left as f64);
                    assert!(target.y >= work.top as f64);
                    assert!(target.x + target.w <= work.right as f64);
                    assert!(target.y + target.h <= work.bottom as f64);
                }
            }
        }
    }

    #[test]
    fn randomized_1000_stress_zero_violations_including_negative_monitors() {
        let mut seed: u64 = 0x5EED_F10A_7000;
        let mut next_u32 = || -> u32 {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 32) as u32
        };

        let samples = [0.0, 0.08, 0.25, 0.5, 0.85, 1.0, 1.015];
        for i in 0..1000 {
            let left = if i % 3 == 0 { -1920 } else { 0 };
            let top = if i % 5 == 0 { 42 } else { 0 };
            let width = 800 + (next_u32() % 2400) as i32;
            let height = 600 + (next_u32() % 1400) as i32;
            let dpi = [1.0, 1.25, 1.5, 2.0][i % 4];
            let work = WorkArea {
                left,
                top,
                right: left + width,
                bottom: top + height,
                dpi_scale: dpi,
            };

            let cap_w = logical_to_physical(if i % 2 == 0 { 320.0 } else { 294.0 }, dpi);
            let cap_h = logical_to_physical(52.0, dpi);
            let rest_w = logical_to_physical(376.0, dpi);
            let rest_h = logical_to_physical(344.0, dpi);

            let raw_x = left as f64 - 500.0 + (next_u32() % (width as u32 + 1000)) as f64;
            let raw_y = top as f64 - 500.0 + (next_u32() % (height as u32 + 1000)) as f64;

            let clamped_cap = clamp_rect(
                RectF {
                    x: raw_x,
                    y: raw_y,
                    w: cap_w,
                    h: cap_h,
                },
                work,
            );
            let target = compute_adaptive_target(clamped_cap, rest_w, rest_h, work);

            for &sp in &samples {
                let frame = clamp_rect(
                    RectF {
                        x: clamped_cap.x + (target.rect.x - clamped_cap.x) * sp,
                        y: clamped_cap.y + (target.rect.y - clamped_cap.y) * sp,
                        w: (clamped_cap.w + (target.rect.w - clamped_cap.w) * sp).max(180.0),
                        h: (clamped_cap.h + (target.rect.h - clamped_cap.h) * sp).max(46.0),
                    },
                    work,
                );
                assert!(frame.x >= work.left as f64 - 0.01);
                assert!(frame.y >= work.top as f64 - 0.01);
                assert!(frame.x + frame.w <= work.right as f64 + 0.01);
                assert!(frame.y + frame.h <= work.bottom as f64 + 0.01);
            }
        }
    }

    #[test]
    fn three_tier_hidden_recovery_handles_all_cases() {
        let work = WorkArea {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1038,
            dpi_scale: 1.0,
        };
        let online: HashSet<String> = ["DISPLAY1".to_string()].into_iter().collect();

        let r1 = resolve_hidden_origin(None, 320.0, 52.0, work, &online);
        assert_eq!(r1.reason, OriginReason::FirstRunCenter);

        let saved_ok = SavedWindowPos {
            x: 1200,
            y: 80,
            monitor_id: "DISPLAY1".into(),
            work_sig: work.signature(),
            dpi_scale: 1.0,
            is_custom: true,
        };
        let r2 = resolve_hidden_origin(Some(&saved_ok), 320.0, 52.0, work, &online);
        assert_eq!(r2.reason, OriginReason::SavedExact);
        assert_eq!(r2.rect.x, 1200.0);

        let saved_oob = SavedWindowPos {
            x: 2400,
            y: 1200,
            monitor_id: "DISPLAY1".into(),
            work_sig: work.signature(),
            dpi_scale: 1.0,
            is_custom: true,
        };
        let r3 = resolve_hidden_origin(Some(&saved_oob), 320.0, 52.0, work, &online);
        assert_eq!(r3.reason, OriginReason::BoundaryCorrected);
        assert_eq!(r3.rect.x, 1600.0);

        let saved_gone = SavedWindowPos {
            x: -1200,
            y: 200,
            monitor_id: "DISPLAY2".into(),
            work_sig: "".into(),
            dpi_scale: 1.0,
            is_custom: true,
        };
        let r4 = resolve_hidden_origin(Some(&saved_gone), 320.0, 52.0, work, &online);
        assert_eq!(r4.reason, OriginReason::MonitorDisconnectedCenter);
    }

    #[test]
    fn capsule_resize_all_8_edges_preserves_opposite_edges_and_limits() {
        let monitor = WorkArea {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
            dpi_scale: 1.0,
        };
        let origin = RectF {
            x: 800.0,
            y: 500.0,
            w: 320.0,
            h: 52.0,
        };
        let orig_r = origin.x + origin.w;
        let orig_b = origin.y + origin.h;

        // West edge drag left (+100w) keeps right edge fixed
        let w_grow = compute_resized_capsule_rect(
            origin,
            ResizeEdge::W,
            -100.0,
            0.0,
            220.0,
            640.0,
            40.0,
            120.0,
            monitor,
        );
        assert_eq!(w_grow.x + w_grow.w, orig_r);
        assert_eq!(w_grow.w, 420.0);
        assert_eq!(w_grow.y, origin.y);
        assert_eq!(w_grow.h, origin.h);

        // West edge shrink past minimum clamps to 220 and keeps right edge fixed
        let w_min = compute_resized_capsule_rect(
            origin,
            ResizeEdge::W,
            500.0,
            0.0,
            220.0,
            640.0,
            40.0,
            120.0,
            monitor,
        );
        assert_eq!(w_min.w, 220.0);
        assert_eq!(w_min.x + w_min.w, orig_r);

        // East edge grow past maximum clamps to 640 and keeps left edge fixed
        let e_max = compute_resized_capsule_rect(
            origin,
            ResizeEdge::E,
            900.0,
            0.0,
            220.0,
            640.0,
            40.0,
            120.0,
            monitor,
        );
        assert_eq!(e_max.x, origin.x);
        assert_eq!(e_max.w, 640.0);

        // North edge grow keeps bottom edge fixed; South edge grow keeps top edge fixed
        let n_grow = compute_resized_capsule_rect(
            origin,
            ResizeEdge::N,
            0.0,
            -50.0,
            220.0,
            640.0,
            40.0,
            120.0,
            monitor,
        );
        assert_eq!(n_grow.y + n_grow.h, orig_b);
        assert_eq!(n_grow.h, 102.0);

        let s_min = compute_resized_capsule_rect(
            origin,
            ResizeEdge::S,
            0.0,
            -200.0,
            220.0,
            640.0,
            40.0,
            120.0,
            monitor,
        );
        assert_eq!(s_min.y, origin.y);
        assert_eq!(s_min.h, 40.0);

        // All 4 corners resize width & height independently while pinning opposite corner
        let nw = compute_resized_capsule_rect(
            origin,
            ResizeEdge::Nw,
            -40.0,
            -20.0,
            220.0,
            640.0,
            40.0,
            120.0,
            monitor,
        );
        assert_eq!((nw.x + nw.w, nw.y + nw.h), (orig_r, orig_b));
        assert_eq!((nw.w, nw.h), (360.0, 72.0));

        let ne = compute_resized_capsule_rect(
            origin,
            ResizeEdge::Ne,
            60.0,
            -18.0,
            220.0,
            640.0,
            40.0,
            120.0,
            monitor,
        );
        assert_eq!((ne.x, ne.y + ne.h), (origin.x, orig_b));
        assert_eq!((ne.w, ne.h), (380.0, 70.0));

        let sw = compute_resized_capsule_rect(
            origin,
            ResizeEdge::Sw,
            -30.0,
            30.0,
            220.0,
            640.0,
            40.0,
            120.0,
            monitor,
        );
        assert_eq!((sw.x + sw.w, sw.y), (orig_r, origin.y));
        assert_eq!((sw.w, sw.h), (350.0, 82.0));

        let se = compute_resized_capsule_rect(
            origin,
            ResizeEdge::Se,
            80.0,
            40.0,
            220.0,
            640.0,
            40.0,
            120.0,
            monitor,
        );
        assert_eq!((se.x, se.y), (origin.x, origin.y));
        assert_eq!((se.w, se.h), (400.0, 92.0));
    }

    #[test]
    fn expand_and_collapse_10_cycles_zero_drift_and_follows_drag() {
        let monitor = WorkArea {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
            dpi_scale: 1.0,
        };
        let work = WorkArea {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1032,
            dpi_scale: 1.0,
        };

        let test_positions = [
            RectF { x: 0.0, y: 0.0, w: 380.0, h: 64.0 },          // top-left
            RectF { x: 1540.0, y: 0.0, w: 380.0, h: 64.0 },       // top-right
            RectF { x: 0.0, y: 1016.0, w: 380.0, h: 64.0 },       // bottom-left over taskbar
            RectF { x: 1540.0, y: 1016.0, w: 380.0, h: 64.0 },    // bottom-right over taskbar
            RectF { x: 770.0, y: 484.0, w: 380.0, h: 64.0 },      // center
        ];

        for orig in test_positions {
            let mut cur = orig;
            let anchor = Some(orig);
            for _ in 0..10 {
                let expanded = resolve_transition_target(
                    cur,
                    WindowSurface::Standard,
                    376.0,
                    450.0,
                    anchor,
                    monitor,
                    work,
                );
                assert!(expanded.x >= work.left as f64);
                assert!(expanded.y >= work.top as f64);
                assert!(expanded.x + expanded.w <= work.right as f64);
                assert!(expanded.y + expanded.h <= work.bottom as f64);

                let collapsed = resolve_transition_target(
                    expanded,
                    WindowSurface::Capsule,
                    orig.w,
                    orig.h,
                    anchor,
                    monitor,
                    work,
                );
                assert_eq!(collapsed, orig);
                cur = collapsed;
            }
        }

        // Dragging standard to top-right and collapsing must form capsule at top-right (not center!)
        let dragged_std = RectF {
            x: 1544.0,
            y: 0.0,
            w: 376.0,
            h: 450.0,
        };
        let collapsed_new = resolve_transition_target(
            dragged_std,
            WindowSurface::Capsule,
            340.0,
            58.0,
            None,
            monitor,
            work,
        );
        assert_eq!(collapsed_new.x, 1920.0 - 340.0);
        assert_eq!(collapsed_new.y, 0.0);
    }
}
