//! 锁屏壁纸：场景背景 + 摘要卡 + 小时节奏曲线，均为 Windows 锁屏专用。
//!
//! 从 `wallpaper/mod.rs` 切出的第五块。桌面壁纸与锁屏壁纸是**两个独立渲染目标**：
//! 画布尺寸、可用面板、字体缩放、以及「能显示什么」都不同（锁屏没有「昨日同期」的数据源，
//! 也不显示模型排行）。此前它们共用一个 5,000 行文件，改锁屏要绕着桌面面板找人。
//!
//! 本文件里的面板复用与桌面相同的绘制原语与取数文案（`use super::*` 取用同族的
//! `draw_card`/`draw_text*`/`format_*`），只编排锁屏自己的版面。

use super::*;

pub(super) fn draw_lockscreen_scene_background(width: u32, height: u32, sf: f32) -> RgbaImage {
    // The lock screen needs to stay visually calm around the system clock and
    // sign-in affordances. Use the curated raster background as the primary
    // scene, while keeping the legacy procedural scene below as a resilient
    // fallback if the embedded asset can ever not be decoded.
    if let Ok(source) = image::load_from_memory(include_bytes!("../../assets/lockscreen-bg-v2.png"))
    {
        let source = source.to_rgba8();
        let scale =
            (width as f32 / source.width() as f32).max(height as f32 / source.height() as f32);
        let resized_width = (source.width() as f32 * scale).ceil() as u32;
        let resized_height = (source.height() as f32 * scale).ceil() as u32;
        let resized = image::imageops::resize(
            &source,
            resized_width,
            resized_height,
            image::imageops::FilterType::Lanczos3,
        );
        let crop_x = resized_width.saturating_sub(width) / 2;
        let crop_y = resized_height.saturating_sub(height) / 2;
        return image::imageops::crop_imm(&resized, crop_x, crop_y, width, height).to_image();
    }

    let mut img = ImageBuffer::new(width, height);
    // Gradient: (4,11,26) to (1,4,12)
    draw_vertical_gradient(&mut img, Rgba([6, 14, 32, 255]), Rgba([2, 6, 16, 255]));

    let w_f = width as f32;
    let h_f = height as f32;
    let ui_sf = sf * (width as f32 / 1920.0).min(height as f32 / 1080.0);

    // Soft blooms: non-tool accents, replacing APPLE_BLUE and an inline
    // literal that was APPLE_INDIGO's RGB (T10.190 plan §4 P9 / §6.8). The
    // second bloom uses the neutral token, not a tool-identity colour (T10.195
    // review P3-4) — this fallback scene only renders if the embedded
    // lock-screen bitmap ever fails to decode (see
    // `draw_lockscreen_scene_background`'s own doc comment above).
    draw_ambient_blob(
        &mut img,
        (w_f * 0.58) as i32,
        (h_f * 0.42) as i32,
        (w_f * 0.42) as i32,
        ACCENT_PRIMARY,
        38,
    );
    draw_ambient_blob(
        &mut img,
        (w_f * 0.42) as i32,
        (h_f * 0.58) as i32,
        (w_f * 0.26) as i32,
        ACCENT_NEUTRAL,
        28,
    );

    // Stars
    let mut seed = 20260605_u64;
    let mut rand = move || -> u64 {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
        seed
    };

    for _ in 0..90 {
        let x = (w_f * 0.40) as i32 + (rand() as i32).abs() % ((w_f * 0.36) as i32).max(1);
        let y = (h_f * 0.08) as i32 + (rand() as i32).abs() % ((h_f * 0.37) as i32).max(1);
        let a = 45 + (rand() % 95) as u8;
        let r = 1 + (rand() % 3) as i32;
        draw_circle(&mut img, x, y, r, Rgba([180, 215, 255, a]));
    }

    // Ocean band
    let horizon = (h_f * 0.610) as i32;
    for y in horizon..(height as i32) {
        let t = (y - horizon) as f32 / (height as i32 - horizon).max(1) as f32;
        let r = (11.0 + 8.0 * (1.0 - t)) as u8;
        let g = (33.0 + 20.0 * (1.0 - t)) as u8;
        let b = (58.0 + 52.0 * (1.0 - t)) as u8;
        let a = (218.0 - 76.0 * t) as u8;
        draw_line_horizontal(&mut img, 0, width as i32 - 1, y, Rgba([r, g, b, 255]), a);
    }

    // Horizon line
    for y in (horizon - 1)..=(horizon + 2) {
        draw_line_horizontal(
            &mut img,
            0,
            width as i32 - 1,
            y,
            Rgba([70, 125, 170, 255]),
            110,
        );
    }

    // Ocean waves
    for idx in 0..34 {
        let y = horizon
            + ((idx * idx) as f32 / 34.0 * h_f * 0.010) as i32
            + (idx as f32 * ui_sf * 1.65) as i32;
        let x1 = (w_f * (0.23 + (idx % 7) as f32 * 0.016)) as i32;
        let x2 = (w_f * (0.75 - (idx % 5) as f32 * 0.014)) as i32;
        let alpha = (58 - idx).max(8) as u8;
        draw_line_horizontal(&mut img, x1, x2, y, Rgba([126, 182, 230, 255]), alpha);
    }

    let draw_poly = |im: &mut RgbaImage, pts: &[(f32, f32)], fill: Rgba<u8>| {
        let pts_scaled: Vec<(f32, f32)> =
            pts.iter().map(|&(px, py)| (px * w_f, py * h_f)).collect();
        draw_polygon(im, &pts_scaled, fill);
    };

    // Sea stacks (rocks)
    draw_poly(
        &mut img,
        &[
            (0.59, 0.62),
            (0.64, 0.45),
            (0.69, 0.57),
            (0.74, 0.63),
            (0.69, 0.66),
        ],
        Rgba([8, 20, 29, 235]),
    );
    draw_poly(
        &mut img,
        &[
            (0.35, 0.63),
            (0.38, 0.51),
            (0.44, 0.62),
            (0.48, 0.66),
            (0.39, 0.66),
        ],
        Rgba([8, 19, 30, 232]),
    );
    draw_poly(
        &mut img,
        &[
            (0.47, 0.64),
            (0.49, 0.61),
            (0.515, 0.64),
            (0.535, 0.66),
            (0.49, 0.66),
        ],
        Rgba([7, 17, 28, 205]),
    );

    for &x in &[0.38_f32, 0.62_f32, 0.66_f32] {
        draw_circle(
            &mut img,
            (w_f * x) as i32,
            horizon + (46.0 * ui_sf) as i32,
            (18.0 * ui_sf) as i32,
            Rgba([78, 128, 180, 22]),
        );
    }

    // Cave foreground silhouettes
    draw_poly(
        &mut img,
        &[
            (0.0, 0.0),
            (1.0, 0.0),
            (1.0, 0.16),
            (0.92, 0.18),
            (0.84, 0.12),
            (0.75, 0.05),
            (0.59, 0.05),
            (0.50, 0.13),
            (0.42, 0.23),
            (0.31, 0.31),
            (0.21, 0.33),
            (0.15, 0.43),
            (0.0, 0.56),
        ],
        Rgba([0, 3, 10, 244]),
    );
    draw_poly(
        &mut img,
        &[
            (0.0, 0.0),
            (0.0, 1.0),
            (0.43, 1.0),
            (0.36, 0.86),
            (0.31, 0.73),
            (0.24, 0.61),
            (0.17, 0.51),
            (0.14, 0.42),
            (0.0, 0.56),
        ],
        Rgba([0, 3, 10, 244]),
    );
    draw_poly(
        &mut img,
        &[
            (0.78, 0.0),
            (1.0, 0.0),
            (1.0, 1.0),
            (0.84, 1.0),
            (0.80, 0.86),
            (0.78, 0.68),
            (0.765, 0.49),
            (0.78, 0.30),
        ],
        Rgba([0, 3, 10, 236]),
    );
    draw_poly(
        &mut img,
        &[
            (0.0, 1.0),
            (1.0, 1.0),
            (1.0, 0.87),
            (0.86, 0.84),
            (0.66, 0.80),
            (0.43, 0.79),
            (0.26, 0.82),
            (0.0, 0.85),
        ],
        Rgba([0, 4, 12, 214]),
    );

    // Rock textures on cave borders
    for _ in 0..260 {
        let side = rand() % 3;
        let (x, y, length, angle) = match side {
            0 => {
                // top
                let x = (rand() as i32).abs() % width as i32;
                let y = (rand() as i32).abs() % (h_f * 0.34) as i32;
                let length = 24.0 * ui_sf + (rand() as f32 / u64::MAX as f32) * 86.0 * ui_sf;
                let angle = 0.15 + (rand() as f32 / u64::MAX as f32) * 0.70;
                (x, y, length, angle)
            }
            1 => {
                // left
                let x = (rand() as i32).abs() % (w_f * 0.38) as i32;
                let y = (h_f * 0.18) as i32
                    + (rand() as i32).abs() % (height as i32 - (h_f * 0.18) as i32).max(1);
                let length = 30.0 * ui_sf + (rand() as f32 / u64::MAX as f32) * 110.0 * ui_sf;
                let angle = 0.45 + (rand() as f32 / u64::MAX as f32) * 0.70;
                (x, y, length, angle)
            }
            _ => {
                // right
                let x = (w_f * 0.76) as i32
                    + (rand() as i32).abs() % (width as i32 - (w_f * 0.76) as i32).max(1);
                let y = (rand() as i32).abs() % height as i32;
                let length = 34.0 * ui_sf + (rand() as f32 / u64::MAX as f32) * 116.0 * ui_sf;
                let angle = 1.85 + (rand() as f32 / u64::MAX as f32) * 0.70;
                (x, y, length, angle)
            }
        };
        let dx = angle.cos() * length;
        let dy = angle.sin() * length;
        let alpha = 8 + (rand() % 27) as u8;
        draw_line(
            &mut img,
            x as f32,
            y as f32,
            x as f32 + dx,
            y as f32 + dy,
            Rgba([18, 62, 86, alpha]),
            1.0 * ui_sf,
        );
    }

    img
}

/// Visual weight of an hourly rhythm chart, sized to fit the lock-screen summary card.
pub(super) struct RhythmChartStyle {
    grid_rows: i32,
    today_stroke: f32,
    today_glow: f32,
    yesterday_area_alpha: u8,
    yesterday_outline_alpha: u8,
    dash_len: f32,
    dash_gap: f32,
    outline_stroke: f32,
    current_dot_radius: f32,
    label_font: f32,
}

impl RhythmChartStyle {
    fn compact(sf: f32) -> Self {
        Self {
            grid_rows: 3,
            today_stroke: 1.8 * sf,
            today_glow: 3.5 * sf,
            // 30, not 42 (T10.195 review open point 2): lowers the "yesterday"
            // area fill toward the WCAG 1.4.11 decorative allowance while the
            // dashed outline (which carries the actual shape) keeps its own
            // higher-contrast alpha below.
            yesterday_area_alpha: 30,
            yesterday_outline_alpha: AXIS_ACCENT_ALPHA,
            dash_len: 4.0 * sf,
            dash_gap: 4.0 * sf,
            outline_stroke: 1.0 * sf,
            current_dot_radius: 3.0 * sf,
            label_font: 10.0 * sf,
        }
    }
}

/// Dashed stroke that follows a polyline, so a curve can carry a dashed outline
/// without being decomposed into straight axis-aligned runs.
pub(super) fn draw_dashed_polyline(
    img: &mut RgbaImage,
    points: &[(f32, f32)],
    color: Rgba<u8>,
    dash_len: f32,
    gap_len: f32,
    thickness: f32,
) {
    if points.len() < 2 || dash_len <= 0.0 {
        return;
    }
    let period = dash_len + gap_len.max(0.0);
    let mut travelled = 0.0_f32;
    for segment in points.windows(2) {
        let (ax, ay) = segment[0];
        let (bx, by) = segment[1];
        let seg_len = ((bx - ax).powi(2) + (by - ay).powi(2)).sqrt();
        if seg_len <= f32::EPSILON {
            continue;
        }
        let mut consumed = 0.0_f32;
        while consumed < seg_len {
            let phase = (travelled + consumed) % period;
            if phase < dash_len {
                let remaining_dash = (dash_len - phase).min(seg_len - consumed);
                let t0 = consumed / seg_len;
                let t1 = (consumed + remaining_dash) / seg_len;
                draw_line(
                    img,
                    ax + (bx - ax) * t0,
                    ay + (by - ay) * t0,
                    ax + (bx - ax) * t1,
                    ay + (by - ay) * t1,
                    color,
                    thickness,
                );
                consumed += remaining_dash.max(0.5);
            } else {
                consumed += (period - phase).min(seg_len - consumed).max(0.5);
            }
        }
        travelled = (travelled + seg_len) % period;
    }
}

/// Draws the shared "24 小时节奏" chart: yesterday as a translucent filled area
/// with a dashed outline, today as a solid curve truncated at the current hour.
///
/// `x1..x2` / `y1..y2` is the plot band itself — callers reserve their own space
/// for the section title, legend and hour labels around it.
#[allow(clippy::too_many_arguments)]
pub(super) fn draw_hourly_rhythm_chart(
    img: &mut RgbaImage,
    font: &FontRef,
    x1: i32,
    y1: i32,
    x2: i32,
    y2: i32,
    today: &[i64],
    yesterday: &[i64],
    current_hour: usize,
    axis_clock_hour: impl Fn(usize) -> usize,
    style: &RhythmChartStyle,
    sf: f32,
) {
    let has_today = today.iter().any(|&v| v > 0);
    let has_yesterday = yesterday.iter().any(|&v| v > 0);

    if !has_today && !has_yesterday {
        // Honest empty state instead of a flat line pretending to be a reading.
        let text = "今日与昨日均无记录";
        let tw = text_width(font, text, style.label_font);
        draw_text(
            img,
            font,
            text,
            x1 + ((x2 - x1) as f32 - tw) as i32 / 2,
            y1 + (y2 - y1) / 2 + (style.label_font * 0.35) as i32,
            style.label_font,
            Rgba([174, 196, 224, 120]),
        );
        return;
    }

    // One shared axis so the two days are actually comparable.
    let combined: Vec<i64> = today.iter().chain(yesterday.iter()).cloned().collect();
    let max_val = nice_axis_max(&combined);
    let baseline_y = y2 as f32;
    // Both series share one x mapping: hour -> x1 + hour / axis_span * width.
    // Today's series is shorter than yesterday's, so the denominator must come
    // from the day length, never from the slice length.
    let axis_span = (today.len().max(yesterday.len()).max(2) - 1) as f32;

    if style.grid_rows > 0 {
        for row in 0..=style.grid_rows {
            let y = y1 + ((y2 - y1) * row) / style.grid_rows;
            if row == style.grid_rows {
                draw_line(
                    img,
                    x1 as f32,
                    y as f32,
                    x2 as f32,
                    y as f32,
                    Rgba([ACCENT_AXIS[0], ACCENT_AXIS[1], ACCENT_AXIS[2], 70]),
                    1.0 * sf,
                );
            } else {
                draw_dashed_line(
                    img,
                    (x1 as f32, y as f32),
                    (x2 as f32, y as f32),
                    Rgba([ACCENT_AXIS[0], ACCENT_AXIS[1], ACCENT_AXIS[2], 40]),
                    (5.0 * sf, 7.0 * sf),
                    0.9 * sf,
                );
            }
        }
    }

    // Yesterday: full day, translucent area plus a thin dashed outline. Drawn
    // first so today's solid curve always wins the overlap.
    if has_yesterday {
        let yesterday_values: Vec<f64> = yesterday.iter().map(|&v| v as f64).collect();
        let yesterday_points = monotone_curve_points(
            &yesterday_values,
            x1 as f32,
            x2 as f32,
            y1 as f32,
            y2 as f32,
            max_val,
            axis_span,
        );
        if yesterday_points.len() > 1 {
            // Area fill stays ACCENT_NEUTRAL (the pill's own neutral token);
            // only the outline moves to ACCENT_AXIS (T10.195 review P3-4/§6.3).
            fill_curve_area(
                img,
                &yesterday_points,
                baseline_y,
                ACCENT_NEUTRAL,
                style.yesterday_area_alpha,
            );
            draw_dashed_polyline(
                img,
                &yesterday_points,
                Rgba([
                    ACCENT_AXIS[0],
                    ACCENT_AXIS[1],
                    ACCENT_AXIS[2],
                    style.yesterday_outline_alpha,
                ]),
                style.dash_len,
                style.dash_gap,
                style.outline_stroke,
            );
        }
    }

    // Today: solid curve that stops at the current hour. Hours that have not
    // happened yet are stored as 0, so they are cut away rather than drawn —
    // otherwise the curve would fall to the baseline and show a collapse in
    // usage that is really just the rest of the day not existing yet.
    if !today.is_empty() {
        let last_hour = current_hour.min(today.len() - 1);
        let today_values: Vec<f64> = today[..=last_hour].iter().map(|&v| v as f64).collect();
        let today_points = monotone_curve_points(
            &today_values,
            x1 as f32,
            x2 as f32,
            y1 as f32,
            y2 as f32,
            max_val,
            axis_span,
        );
        if today_points.len() > 1 {
            for segment in today_points.windows(2) {
                draw_line(
                    img,
                    segment[0].0,
                    segment[0].1,
                    segment[1].0,
                    segment[1].1,
                    Rgba([ACCENT_PRIMARY[0], ACCENT_PRIMARY[1], ACCENT_PRIMARY[2], 60]),
                    style.today_glow,
                );
            }
            for segment in today_points.windows(2) {
                draw_line(
                    img,
                    segment[0].0,
                    segment[0].1,
                    segment[1].0,
                    segment[1].1,
                    ACCENT_PRIMARY,
                    style.today_stroke,
                );
            }
        }
        // Before 01:00 there is only one sample, so there is no line to draw —
        // but the reading still exists and deserves its marker.
        let (mx, my) = today_points.last().copied().unwrap_or_else(|| {
            (
                x1 as f32 + (last_hour as f32 / axis_span.max(1.0)) * (x2 - x1) as f32,
                y2 as f32 - (today[last_hour] as f32 / max_val.max(1.0) as f32) * (y2 - y1) as f32,
            )
        });
        draw_circle(
            img,
            mx as i32,
            my as i32,
            (style.current_dot_radius * 1.6) as i32,
            Rgba([ACCENT_PRIMARY[0], ACCENT_PRIMARY[1], ACCENT_PRIMARY[2], 60]),
        );
        draw_circle(
            img,
            mx as i32,
            my as i32,
            style.current_dot_radius as i32,
            ACCENT_PRIMARY,
        );
    }

    for hour in [0_usize, 6, 12, 18, 24] {
        let label = format!("{:02}", axis_clock_hour(hour));
        let tw = text_width(font, &label, style.label_font);
        let x = x1 as f32 + (hour as f32 / axis_span.max(1.0)) * (x2 - x1) as f32;
        // Keep the first and last label inside the plot band.
        let text_x = (x - tw / 2.0).max(x1 as f32).min(x2 as f32 - tw).round() as i32;
        draw_text(
            img,
            font,
            &label,
            text_x,
            y2 + (style.label_font * 1.15) as i32,
            style.label_font,
            Rgba([174, 196, 224, 118]),
        );
    }

    let legend_font = style.label_font;
    let swatch = 18.0 * sf;
    let gap = 6.0 * sf;
    let today_label = "今日";
    let yesterday_label = "昨日";
    let today_w = text_width(font, today_label, legend_font);
    let yesterday_w = text_width(font, yesterday_label, legend_font);
    let total = swatch + gap + today_w + 14.0 * sf + swatch + gap + yesterday_w;
    let mut cursor = x2 as f32 - total;
    let legend_y = y1 as f32 - 7.0 * sf;

    draw_line(
        img,
        cursor,
        legend_y,
        cursor + swatch,
        legend_y,
        ACCENT_PRIMARY,
        style.today_stroke,
    );
    draw_text(
        img,
        font,
        today_label,
        (cursor + swatch + gap) as i32,
        (legend_y + legend_font * 0.35) as i32,
        legend_font,
        Rgba([174, 196, 224, 170]),
    );
    cursor += swatch + gap + today_w + 14.0 * sf;

    draw_dashed_polyline(
        img,
        &[(cursor, legend_y), (cursor + swatch, legend_y)],
        Rgba([
            ACCENT_AXIS[0],
            ACCENT_AXIS[1],
            ACCENT_AXIS[2],
            style.yesterday_outline_alpha,
        ]),
        style.dash_len,
        style.dash_gap,
        style.outline_stroke,
    );
    draw_text(
        img,
        font,
        yesterday_label,
        (cursor + swatch + gap) as i32,
        (legend_y + legend_font * 0.35) as i32,
        legend_font,
        Rgba([174, 196, 224, 170]),
    );
}

pub(super) fn draw_lockscreen_summary_card(
    img: &mut RgbaImage,
    font: &FontRef,
    bounds: PixelRect,
    stats: &WallStats,
    sf: f32,
) {
    let (x1, y1, x2, y2) = bounds;
    let px = |value: f32| -> i32 { (value * sf).round() as i32 };
    let pad = px(30.0);
    let card_width = x2 - x1;

    draw_card(
        img,
        (x1, y1, x2, y2),
        px(24.0),
        Rgba([3, 10, 22, 176]),
        Rgba([132, 178, 226, 48]),
    );

    // Quiet header: the card reads as one product surface instead of a stack
    // of dashboard widgets competing with the Windows lock-screen UI.
    draw_circle(img, x1 + pad, y1 + px(34.0), px(4.0).max(2), ACCENT_PRIMARY);
    draw_text(
        img,
        font,
        METRIC_LABEL_EFFECTIVE_TOKENS,
        x1 + pad + px(14.0),
        y1 + px(40.0),
        15.0 * sf,
        TEXT_PRIMARY,
    );
    let brand = "TOKENLEDGER";
    let brand_font = 10.5 * sf;
    let brand_width = text_width(font, brand, brand_font);
    draw_text(
        img,
        font,
        brand,
        x2 - pad - brand_width as i32,
        y1 + px(39.0),
        brand_font,
        Rgba([174, 196, 224, 142]),
    );

    // T10.195 review P3-1: one shared MetricTexts computation for both
    // metrics, instead of each inlining its own format_known_*/ChangeBadge
    // call — see metric_texts's own doc comment.
    let texts = metric_texts(stats);
    let value_font = fit_font_size(
        font,
        &texts.token_value,
        46.0 * sf,
        card_width as f32 - (pad * 2) as f32 - 74.0 * sf,
        31.0 * sf,
    );
    let value_y = y1 + px(105.0);
    draw_text(
        img,
        font,
        &texts.token_value,
        x1 + pad,
        value_y,
        value_font,
        TEXT_PRIMARY,
    );
    // No separate "Tokens" unit label here (T10.195): METRIC_LABEL_EFFECTIVE_TOKENS
    // above already names the unit, so repeating it next to the number was
    // redundant once the title changed from "今日消耗" to "有效 Token".

    let badge_width =
        draw_lockscreen_badge(img, font, x1 + pad, y1 + px(126.0), &texts.token_badge, sf);
    draw_text(
        img,
        font,
        COMPARE_LABEL,
        x1 + pad + badge_width + px(12.0),
        y1 + px(146.0),
        12.0 * sf,
        TEXT_SECONDARY,
    );

    let separator_y = y1 + px(178.0);
    draw_line(
        img,
        (x1 + pad) as f32,
        separator_y as f32,
        (x2 - pad) as f32,
        separator_y as f32,
        Rgba([112, 148, 190, 50]),
        0.9 * sf,
    );

    let middle_x = x1 + card_width / 2;
    draw_text(
        img,
        font,
        METRIC_LABEL_RECORD_COUNT,
        x1 + pad,
        y1 + px(211.0),
        12.0 * sf,
        TEXT_SECONDARY,
    );
    draw_text(
        img,
        font,
        &texts.record_value,
        x1 + pad,
        y1 + px(246.0),
        25.0 * sf,
        TEXT_PRIMARY,
    );

    draw_line(
        img,
        middle_x as f32,
        (y1 + px(198.0)) as f32,
        middle_x as f32,
        (y1 + px(256.0)) as f32,
        Rgba([112, 148, 190, 42]),
        0.8 * sf,
    );

    let model_x = middle_x + px(24.0);
    draw_text(
        img,
        font,
        "主力模型",
        model_x,
        y1 + px(211.0),
        12.0 * sf,
        TEXT_SECONDARY,
    );
    // T10.195 review P2-2: "暂无数据" claims a successful read that simply
    // found no top model; a failed read must say "不可得" instead.
    let model_name = if stats.today_total == STAT_UNKNOWN {
        UNKNOWN_TEXT
    } else {
        stats
            .model_ranking
            .first()
            .map(|(name, _)| name.as_str())
            .unwrap_or("暂无数据")
    };
    let model_text = truncate_text(font, model_name, 15.0 * sf, (x2 - pad - model_x) as f32);
    draw_text(
        img,
        font,
        &model_text,
        model_x,
        y1 + px(245.0),
        15.0 * sf,
        TEXT_PRIMARY,
    );

    draw_text(
        img,
        font,
        "24 小时节奏",
        x1 + pad,
        y1 + px(286.0),
        11.0 * sf,
        Rgba([174, 196, 224, 156]),
    );
    // The plot band is 92 layout units tall. The previous 22-unit band over a
    // ~330-unit width was a 15:1 box, so no interpolation could make the line
    // read as a curve; the height is the fix, the interpolation is the polish.
    let rhythm_bounds = (x1 + pad, y1 + px(312.0), x2 - pad, y1 + px(404.0));
    if stats.today_total == STAT_UNKNOWN {
        // T10.195 review P2-2: a failed read leaves both curves at zero
        // (`WallStats::unavailable`), which would otherwise hit
        // `draw_hourly_rhythm_chart`'s own "今日与昨日均无记录" branch — a real,
        // honest message for a genuinely quiet day, but a false one for a read
        // that never happened. One "不可得" line in the same plot band instead.
        let (rx1, ry1, rx2, ry2) = rhythm_bounds;
        let tw = text_width(font, UNKNOWN_TEXT, 11.0 * sf);
        draw_text(
            img,
            font,
            UNKNOWN_TEXT,
            ((rx1 + rx2) as f32 / 2.0 - tw / 2.0) as i32,
            (ry1 + ry2) / 2,
            11.0 * sf,
            Rgba([174, 196, 224, 170]),
        );
    } else {
        let (rx1, ry1, rx2, ry2) = rhythm_bounds;
        draw_hourly_rhythm_chart(
            img,
            font,
            rx1,
            ry1,
            rx2,
            ry2,
            &stats.hourly_trend,
            &stats.yesterday_hourly_trend,
            stats.elapsed_hours(),
            |hour| stats.axis_clock_hour(hour),
            &RhythmChartStyle::compact(sf),
            sf,
        );
    }
}

/// The lock-screen change pill. Colour is always `ACCENT_NEUTRAL`: never
/// red/green for down/up (T10.190 plan §4 P9 / §6.8) — direction is conveyed
/// only by `text` itself (T10.195 review P2-1: `text` is `ChangeBadge::text()`'s
/// output, e.g. "+17% ↑"/"不可得"/"基线缺失"/"新增"/"持平" (T10.210), drawn verbatim here — this
/// function used to re-derive its own arrow-first, sign-kept label from the
/// string's leading character, e.g. "↓-3.0%" against the desktop's
/// "-3.0% ↓"; that duplicated, drifting logic is gone, see P3-7 item 2).
pub(super) fn draw_lockscreen_badge(
    img: &mut RgbaImage,
    font: &FontRef,
    x: i32,
    y: i32,
    text: &str,
    sf: f32,
) -> i32 {
    let label = text;
    let h = (28.0 * sf) as i32;
    let w = text_width(font, label, 12.0 * sf) as i32 + (24.0 * sf) as i32;

    // Same alpha regardless of the badge's state — see NEUTRAL_ACCENT_ALPHA's
    // doc comment; the states differ only in `label`'s text.
    let fill = Rgba([
        ACCENT_NEUTRAL[0],
        ACCENT_NEUTRAL[1],
        ACCENT_NEUTRAL[2],
        NEUTRAL_ACCENT_ALPHA,
    ]);

    draw_card(img, (x, y, x + w, y + h), h / 2, fill, Rgba([0, 0, 0, 0]));

    let f = 12.0 * sf;
    let text_w = text_width(font, label, f);
    let baseline = y + h / 2 + (f * 0.34) as i32;
    draw_text(
        img,
        font,
        label,
        x + ((w as f32 - text_w) / 2.0) as i32,
        baseline,
        f,
        TEXT_PRIMARY,
    );

    w
}
