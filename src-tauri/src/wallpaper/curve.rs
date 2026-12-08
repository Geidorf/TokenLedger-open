//! 曲线与坐标轴数学：把一串数字变成可画的点、平滑曲线与面积。
//!
//! 从 `wallpaper/mod.rs` 切出的第四块。两块内容：
//!
//! 1. **坐标轴**：`format_axis_token`（1.2M 这类刻度文案）、`nice_axis_max`（把峰值抬到
//!    「好看」的刻度上限）、`bucket_hourly_values`（把逐小时值合并成桶）；
//! 2. **曲线**：`smooth_series` 的滑动平均、单调三次 Hermite 插值（`monotone_*`，保证曲线
//!    不越过数据点、不出现假峰）、Catmull-Rom 样条（`smooth_curve_points`）、以及面积填充。
//!
//! 单调插值不是「更好看的平滑」而是**正确性要求**：额度/用量趋势若在数据点之间冲高，
//! 用户会看到一条并不存在的峰。这部分数学值得单独成文件被读懂、被测。

use image::{Rgba, RgbaImage};

use super::canvas::*;

pub(super) fn format_axis_token(value: f64) -> String {
    if value >= 1_000_000.0 {
        format!("{:.0}M", value / 1_000_000.0)
    } else if value >= 1_000.0 {
        format!("{:.0}K", value / 1_000.0)
    } else {
        format!("{:.0}", value)
    }
}

pub(super) fn nice_axis_max(values: &[i64]) -> f64 {
    let max_val = values.iter().cloned().max().unwrap_or(0).max(1) as f64;
    let target = max_val * 1.18;
    let magnitude = 10.0_f64.powi(target.log10().max(0.0).floor() as i32);
    for &step in &[1.0, 2.0, 4.0, 5.0, 8.0, 10.0] {
        let candidate = step * magnitude;
        if candidate >= target {
            return candidate;
        }
    }
    10.0 * magnitude
}

pub(super) fn smooth_series(values: &[i64], passes: usize) -> Vec<f64> {
    let mut current: Vec<f64> = values.iter().map(|&v| v as f64).collect();
    for _ in 0..passes {
        let mut next = current.clone();
        for i in 1..(current.len() - 1) {
            next[i] = 0.25 * current[i - 1] + 0.5 * current[i] + 0.25 * current[i + 1];
        }
        current = next;
    }
    current
}

pub(super) fn bucket_hourly_values(values: &[i64], bucket_hours: usize) -> Vec<i64> {
    let mut res = Vec::new();
    for chunk in values.chunks(bucket_hours) {
        let sum: i64 = chunk.iter().sum();
        let avg = if chunk.is_empty() {
            0
        } else {
            sum / chunk.len() as i64
        };
        res.push(avg);
    }
    res
}

pub(super) fn series_points(
    values: &[f64],
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    max_val: f64,
) -> Vec<(f32, f32)> {
    let mut pts = Vec::new();
    if values.is_empty() {
        return pts;
    }
    let w = x2 - x1;
    let h = y2 - y1;
    let max_v = max_val.max(1.0) as f32;
    let num_steps = (values.len() - 1) as f32;
    for (idx, &val) in values.iter().enumerate() {
        let px = x1 + idx as f32 * (w / num_steps.max(1.0));
        let py = y2 - (val as f32 / max_v) * h;
        pts.push((px, py));
    }
    pts
}

/// Fritsch-Carlson tangents for shape-preserving (monotone) cubic Hermite
/// interpolation over a unit-spaced series.
///
/// Uniform Catmull-Rom overshoots on spiky token data: a quiet hour next to a
/// burst produces a dip below zero or a peak above the real maximum, which is
/// why `smooth_curve_points` had to clamp with `.max(0.0)`. Clamping hides the
/// negative half of the artifact but keeps the invented peak. Fritsch-Carlson
/// instead limits each tangent so the interpolant can never leave the interval
/// spanned by its two endpoints, so the drawn curve never claims usage that the
/// ledger does not contain.
pub(super) fn monotone_tangents(values: &[f64]) -> Vec<f64> {
    let n = values.len();
    if n < 2 {
        return vec![0.0; n];
    }
    // Secant slopes between consecutive samples (unit spacing).
    let deltas: Vec<f64> = (0..n - 1).map(|i| values[i + 1] - values[i]).collect();

    let mut tangents = vec![0.0_f64; n];
    tangents[0] = deltas[0];
    tangents[n - 1] = deltas[n - 2];
    for i in 1..n - 1 {
        // A local extremum must stay flat, otherwise the curve overshoots it.
        tangents[i] = if deltas[i - 1] * deltas[i] <= 0.0 {
            0.0
        } else {
            (deltas[i - 1] + deltas[i]) / 2.0
        };
    }

    for i in 0..n - 1 {
        if deltas[i] == 0.0 {
            // Flat segment: both endpoints must be flat or the curve bulges.
            tangents[i] = 0.0;
            tangents[i + 1] = 0.0;
            continue;
        }
        let alpha = tangents[i] / deltas[i];
        let beta = tangents[i + 1] / deltas[i];
        // Fritsch-Carlson circle constraint: keep (alpha, beta) inside radius 3.
        let magnitude = alpha * alpha + beta * beta;
        if magnitude > 9.0 {
            let scale = 3.0 / magnitude.sqrt();
            tangents[i] = scale * alpha * deltas[i];
            tangents[i + 1] = scale * beta * deltas[i];
        }
    }
    tangents
}

/// Evaluates the monotone cubic Hermite segment starting at `values[i]`.
pub(super) fn monotone_hermite_at(values: &[f64], tangents: &[f64], i: usize, t: f64) -> f64 {
    let t2 = t * t;
    let t3 = t2 * t;
    let h00 = 2.0 * t3 - 3.0 * t2 + 1.0;
    let h10 = t3 - 2.0 * t2 + t;
    let h01 = -2.0 * t3 + 3.0 * t2;
    let h11 = t3 - t2;
    h00 * values[i] + h10 * tangents[i] + h01 * values[i + 1] + h11 * tangents[i + 1]
}

/// Sub-samples per hour. 16 keeps a 24 h curve under 400 points, which is well
/// below the cost of the surrounding glow pass while leaving no visible facets
/// once the plot band is tall enough for curvature to show at all.
pub(super) const RHYTHM_SUBSAMPLES_PER_HOUR: usize = 16;

/// Dense, shape-preserving screen points for an hourly series.
///
/// Unlike `smooth_curve_points` this does not pre-smooth the input: monotone
/// interpolation already produces a smooth path, so the box blur only cost
/// fidelity (it flattened real peaks) without buying smoothness.
///
/// `axis_span` is the x-axis denominator in hours (23.0 for a 24-slot day) and
/// is deliberately decoupled from `values.len()`. Truncation is the caller's
/// job: pass `&today[..=current_hour]` and the line ends at the last hour that
/// actually happened while still landing on the same x grid as a full-length
/// "yesterday" series. Interpolating up to a fractional cutoff instead would
/// pull the tail toward `values[current_hour + 1]`, which is structurally 0
/// because that hour is in the future — the curve would dive to the baseline
/// and invent a collapse in usage that never occurred.
pub(super) fn monotone_curve_points(
    values: &[f64],
    x1: f32,
    x2: f32,
    y_top: f32,
    y_bottom: f32,
    max_val: f64,
    axis_span: f32,
) -> Vec<(f32, f32)> {
    let n = values.len();
    if n < 2 {
        return Vec::new();
    }
    let max_v = max_val.max(1.0) as f32;
    let w = x2 - x1;
    let h = y_bottom - y_top;
    let span = if axis_span > 0.0 {
        axis_span
    } else {
        (n - 1) as f32
    };
    let end = (n - 1) as f32;
    let tangents = monotone_tangents(values);
    let to_screen = |hour: f32, v: f32| (x1 + hour / span * w, y_bottom - (v / max_v) * h);

    let total = (end * RHYTHM_SUBSAMPLES_PER_HOUR as f32).ceil() as usize;
    let mut pts = Vec::with_capacity(total + 1);
    for k in 0..=total {
        let hour = (k as f32 / RHYTHM_SUBSAMPLES_PER_HOUR as f32).min(end);
        let seg = (hour.floor() as usize).min(n - 2);
        let tt = (hour - seg as f32) as f64;
        // No clamp: the interpolant is guaranteed to stay inside [values[i], values[i+1]].
        let v = monotone_hermite_at(values, &tangents, seg, tt) as f32;
        pts.push(to_screen(hour, v));
        if hour >= end {
            break;
        }
    }
    pts
}

/// Fills the band between a curve and its baseline using one vertical span per
/// image column.
///
/// `draw_polygon` would work but costs O(bbox_area x vertex_count) ray casts —
/// roughly 44M inside-tests for a 4K lock-screen chart with ~380 curve points.
/// Walking columns is O(filled pixels) and gives the same result for a function
/// graph, which is what an hourly series always is.
pub(super) fn fill_curve_area(
    img: &mut RgbaImage,
    points: &[(f32, f32)],
    baseline_y: f32,
    color: Rgba<u8>,
    alpha: u8,
) {
    if points.len() < 2 || alpha == 0 {
        return;
    }
    let width = img.width() as i32;
    let height = img.height() as i32;

    for segment in points.windows(2) {
        let (mut ax, mut ay) = segment[0];
        let (mut bx, mut by) = segment[1];
        if bx < ax {
            std::mem::swap(&mut ax, &mut bx);
            std::mem::swap(&mut ay, &mut by);
        }
        let x_start = ax.ceil() as i32;
        let x_end = bx.floor() as i32;
        if x_end < x_start {
            continue;
        }
        let dx = bx - ax;
        for x in x_start..=x_end {
            if x < 0 || x >= width {
                continue;
            }
            let t = if dx.abs() < f32::EPSILON {
                0.0
            } else {
                ((x as f32 - ax) / dx).clamp(0.0, 1.0)
            };
            let curve_y = ay + (by - ay) * t;
            let (top, bottom) = if curve_y <= baseline_y {
                (curve_y, baseline_y)
            } else {
                (baseline_y, curve_y)
            };
            let y_start = top.ceil().max(0.0) as i32;
            let y_end = bottom.floor().min((height - 1) as f32) as i32;
            for y in y_start..=y_end {
                if y < 0 || y >= height {
                    continue;
                }
                let bg = *img.get_pixel(x as u32, y as u32);
                img.put_pixel(x as u32, y as u32, blend_colors(bg, color, alpha));
            }
        }
    }
}

/// Catmull-Rom spline interpolation between p1 and p2 (p0/p3 are neighbors).
///
/// Still used by the desktop wallpaper trend chart. New lock-screen work should
/// prefer `monotone_curve_points`, which cannot overshoot the sampled data.
pub(super) fn catmull_rom(p0: f32, p1: f32, p2: f32, p3: f32, t: f32) -> f32 {
    let t2 = t * t;
    let t3 = t2 * t;
    0.5 * ((2.0 * p1)
        + (-p0 + p2) * t
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3)
}

/// Dense, spline-smoothed screen points for an hourly series. The curve runs
/// from hour 0 to `cutoff_hours` (fractional), so the "today" line can stop at
/// the current time instead of dragging a flat zero tail to 24:00.
pub(super) fn smooth_curve_points(
    values: &[f64],
    x1: f32,
    y1: f32,
    x2: f32,
    y2: f32,
    max_val: f64,
    cutoff_hours: f32,
) -> Vec<(f32, f32)> {
    let _ = y1;
    let n = values.len();
    if n < 2 {
        return Vec::new();
    }
    let max_v = max_val.max(1.0) as f32;
    let w = x2 - x1;
    let h = y2 - y1;
    let span = (n - 1) as f32;
    let end = cutoff_hours.clamp(0.0, span);
    let val_at = |i: i64| values[i.clamp(0, (n - 1) as i64) as usize] as f32;
    let to_screen = |hour: f32, v: f32| (x1 + hour / span * w, y2 - (v / max_v) * h);

    let sub = 12usize; // sub-samples per hour segment
    let total = (end * sub as f32).ceil() as usize;
    let mut pts = Vec::with_capacity(total + 1);
    for k in 0..=total {
        let hour = (k as f32 / sub as f32).min(end);
        let seg = hour.floor() as i64;
        let tt = hour - seg as f32;
        let v = catmull_rom(
            val_at(seg - 1),
            val_at(seg),
            val_at(seg + 1),
            val_at(seg + 2),
            tt,
        )
        .max(0.0);
        pts.push(to_screen(hour, v));
        if hour >= end {
            break;
        }
    }
    pts
}
