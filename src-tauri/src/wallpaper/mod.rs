use ab_glyph::FontRef;
use chrono::{DateTime, Datelike, Duration, Local, Timelike};
use image::{ImageBuffer, Rgba, RgbaImage};
#[cfg(test)]
use std::fs;
use std::path::Path;

// ============ COLOR CONFIG ============
const BG_TOP: Rgba<u8> = Rgba([22, 22, 28, 255]);
const BG_BOTTOM: Rgba<u8> = Rgba([6, 6, 10, 255]);
const TEXT_PRIMARY: Rgba<u8> = Rgba([245, 245, 247, 255]);
const TEXT_SECONDARY: Rgba<u8> = Rgba([174, 174, 180, 255]);

// APPLE_BLUE/APPLE_GREEN/APPLE_INDIGO/APPLE_PURPLE/APPLE_PINK removed
// (T10.195, T10.190 plan §4 P9 / §6.8): the trend line, model-ranking bar,
// change pill and background glow now draw from the non-tool accent
// constants ACCENT_PRIMARY/ACCENT_AXIS/ACCENT_NEUTRAL (defined near
// TOOL_CHART_SLOT_COLORS_DARK below, but — after the T10.195 review's P3-4
// fix round — deliberately NOT aliased to it, so a future edit to the tool
// slot table cannot silently recolour a non-tool element) instead of Apple
// system colours. APPLE_ORANGE/APPLE_YELLOW/APPLE_TEAL were already removed
// in T10.187; that change's only use was hud_tool_color's old, now-replaced
// Apple-colour table (T10.178 review P2-7).

// ============ WORDING (T10.195, T10.190 plan §6.8) ============
/// The headline metric on both the static wallpaper and the Windows lock
/// screen. Replaces the retired "今日消耗"/"今日使用 … Tokens" labels
/// (GLB-01: 有效 Token = input + output; cache stays a separate line and is
/// never folded into this number).
const METRIC_LABEL_EFFECTIVE_TOKENS: &str = "有效 Token";
/// Replaces the retired "请求次数"/"请求" label (GLB-02: the ledger-row count
/// is called 记录数 everywhere, not "请求次数").
const METRIC_LABEL_RECORD_COUNT: &str = "记录数";
/// The change pill's caption. Replaces "较昨日"/"对比昨日"/"vs 昨日": all three
/// named labels compared "today so far" against the whole of yesterday, which
/// is not a same-bucket comparison (GLB-01). The query behind this label is
/// cut at the same local time of day as "now" — see
/// `yesterday_same_time_window`.
const COMPARE_LABEL: &str = "较昨日同期";
/// Shown in place of a value or a change percentage that cannot be produced
/// honestly: either the read itself failed, or (for the change pill) there is
/// no baseline to compare against. Never replaced with a fake 0 (T10.190 plan
/// §4 P9).
const UNKNOWN_TEXT: &str = "不可得";

// ============ PIXEL DRAWING HELPERS ============

type PixelRect = (i32, i32, i32, i32);

/// Blend two colors with alpha.
mod canvas;
mod curve;
mod lockscreen;
mod panels;
mod stats;
mod tool_chart;

use tool_chart::*;
// `tool_display_name` 被 budget / cli / usage_anomaly 直接调用：私有 glob 导入的绑定不能被
use curve::*;
use lockscreen::*;
use panels::*;
use stats::*;
// 兄弟模块访问，这里显式再导出。
pub use stats::WallStats;
pub(crate) use tool_chart::tool_display_name;
// `wallpaper_update` 构造云备份的 WallStats 时要用哨兵值；examples 构建不需要，故允许未使用。
#[allow(unused_imports)]
pub(crate) use stats::{STAT_BASELINE_MISSING, STAT_UNKNOWN};

use canvas::*;
// 供 `wallpaper_update::preview` 判断系统字体是否可用：模块内 glob 导入的私有绑定
// 不能被兄弟模块访问，这里显式再导出一次。
#[cfg(test)]
pub(crate) use canvas::system_font_available;

// ============ STATS FETCHING ============

// ============ TOOL -> CHART-SLOT COLOUR TABLE (T10.187, shared with the
// desktop app and Android — R-8, docs/design/android-visual-refresh-v2.md
// §3.8; palette values are colour-vision palette B, user decision U-4,
// 2026-09-25) ============
//
// Mirrors `TOOL_CHART_SLOT`/`TOOL_ALIASES`/`hashToolSlot`/
// `assignToolChartSlots`/`colorsForToolsInView` in src/types.ts; keep both in
// sync by hand (T10.178 review P2-6: no cross-language shared source yet,
// only the shared test fixtures under `fixtures/tool-chart-slots-v1/`
// (`slots.json`, `palette-b.json`; moved from `tests/fixtures/` in the
// T10.187 review P3-3 fix round), read by both suites — see
// `tool_chart_slot_tests` below. The colour table itself is now also checked
// against `palette-b.json` directly (T10.187 review P2-1), independently of
// the desktop TS copies, so a drift in either language alone turns a test
// red.
//
// This file's wallpaper always draws on the fixed dark gradient
// `BG_TOP`/`BG_BOTTOM` (no light-ground variant exists here), so only the
// dark half of the shared slot table is needed.

/// Non-tool accent constants (trend line, model-ranking bar/title dots,
/// background glow, change pill, "yesterday" reference line). Independent
/// literals, deliberately NOT aliased to `TOOL_CHART_SLOT_COLORS_DARK` (T10.195
/// review P3-4: the previous revision aliased `ACCENT_VIOLET`/`ACCENT_TEAL` to
/// slots 2/3, so a non-tool background glow and the model-ranking bar/title
/// silently carried an actual tool's identity colour — diluting GLB-05
/// ("工具色绑定工具身份") and meaning a future slot-table edit would have
/// silently recoloured these non-tool elements too). `ACCENT_PRIMARY` is the
/// sole accepted exception, matching slot 1 by user decision U-4 (T10.187);
/// see `non_tool_accents_are_sourced_from_the_palette_b_slot_table_not_hand_copied`,
/// which asserts exactly that. DESIGN §4.4 has the SSOT rule this implements.
const ACCENT_PRIMARY: Rgba<u8> = Rgba([0x6b, 0x9d, 0xff, 255]); // #6b9dff — T10.150 primary. Today's trend line/current-time marker, the "有效 Token" metric/title dot, the model-ranking bar and its title dot, the "记录数" title dot, and one of the background glows.
/// Axis colour (plan `desktop-widgets-wallpaper-visual-v1.md` §6.3, row
/// "昨日虚线、刻度"): the "yesterday" reference line/legend swatch and the
/// chart gridlines/ticks, on both the desktop trend panel and the
/// lock-screen rhythm chart (T10.195 review P3-4). Not one of the 8 dark
/// tool-chart-slot colours, so it needs no exception in the test above.
const ACCENT_AXIS: Rgba<u8> = Rgba([0x8f, 0x97, 0xa5, 255]); // #8f97a5
/// The change pill is always this neutral grey, whether usage went up or
/// down (T10.190 plan §4 P9 / §6.8: lower usage is not bad, so direction is
/// conveyed only by the ↑/↓ glyph, never by colour — replacing the removed
/// `APPLE_PINK`/`APPLE_GREEN`). Also used for the "yesterday" reference
/// curve's translucent area fill (a backdrop for comparison, not a value
/// judgement; the area's own outline is `ACCENT_AXIS` — T10.195 review P3-4).
/// Aliasing `TOOL_CHART_COLOR_OTHER_DARK` here is intentional and does not
/// need the same independence as the two constants above: that "other tool"
/// colour is not one of the 8 numbered tool slots, and DESIGN §4.4 explicitly
/// keeps the pill on `--color-text-muted`'s dark value.
const ACCENT_NEUTRAL: Rgba<u8> = TOOL_CHART_COLOR_OTHER_DARK; // #a5acb9

/// Alpha for the two translucent `ACCENT_NEUTRAL` composites left in this
/// file: the change-pill fill on both the desktop metric and the lock-screen
/// badge (known and unknown states alike). This is not a stylistic pick —
/// 143/255 is (to a few units either side) the only alpha at which a solid
/// `ACCENT_NEUTRAL` composite simultaneously reaches a 3-to-1 contrast ratio
/// against its own backdrop as a graphic and leaves `TEXT_PRIMARY` drawn on
/// top of it at a 4.5-to-1 ratio, checked against every backdrop this file
/// draws it over (desktop KPI panel at both gradient stops, lock-screen
/// summary-card fill sampled from the real embedded bitmap — T10.195 review
/// P3-5). Below roughly 138 the fill-vs-backdrop leg fails; above roughly 145
/// the text-vs-fill leg fails. See docs/task-logs/T10.195/ for the full
/// derivation table — do not retune without rerunning that check. (Until the
/// T10.195 review fix round this constant was also shared by the "yesterday"
/// reference outline; that role moved to `ACCENT_AXIS`/`AXIS_ACCENT_ALPHA`,
/// since axis is a few units darker and 143 no longer clears 3:1 for it.)
const NEUTRAL_ACCENT_ALPHA: u8 = 143;

/// Alpha for `ACCENT_AXIS` composited as the "yesterday" reference line: the
/// desktop trend panel's dotted curve + legend swatch, and the lock-screen
/// rhythm chart's dashed outline + legend swatch (both the compact and full
/// styles). `ACCENT_AXIS` (#8f97a5) is a few units darker than
/// `ACCENT_NEUTRAL` (#a5acb9), so it cannot reuse `NEUTRAL_ACCENT_ALPHA` (143)
/// and still clear a 3-to-1 contrast ratio against the darkest backdrops this
/// file draws it over — the raw `BG_TOP`/`BG_BOTTOM` gradient behind the
/// desktop trend panel (no panel-fill overlay sits under it), and the lock
/// screen's real embedded-bitmap card colour (T10.195 review P3-5). Only
/// roughly 155-200 clears that ratio on every such backdrop; no text is ever
/// drawn on top of this line, so only the graphic (3:1) threshold applies —
/// see docs/task-logs/T10.195/ for the derivation. 170 keeps a margin from
/// both ends of that window.
const AXIS_ACCENT_ALPHA: u8 = 170;

// ============ SUB-PANEL RENDERING LOGIC ============

fn draw_reference_trend_panel(
    img: &mut RgbaImage,
    font: &FontRef,
    bounds: PixelRect,
    stats: &WallStats,
    sf: f32,
) {
    let (x1, y1, x2, y2) = bounds;
    let pad_x = (58.0 * sf) as i32;
    let bottom_pad = (46.0 * sf) as i32;

    // `stats.generated_at`, not a fresh `Local::now()` (T10.195 review P3-2):
    // a refresh straddling midnight must not show a clock/date for one day
    // next to a curve computed for another.
    let now = stats.generated_at;
    let time_text = now.format("%H:%M").to_string();
    let weekdays = [
        "星期一",
        "星期二",
        "星期三",
        "星期四",
        "星期五",
        "星期六",
        "星期日",
    ];
    let date_text = format!(
        "{} {}",
        now.format("%Y年%m月%d日"),
        weekdays[now.weekday().number_from_monday() as usize - 1]
    );

    let f_clock = 58.0 * sf;
    let f_date = 18.0 * sf;
    let f_axis = 12.0 * sf;
    let f_legend = 12.0 * sf;

    // Render clock text
    let tw = text_width(font, &time_text, f_clock);
    draw_text(
        img,
        font,
        &time_text,
        ((x1 + x2) as f32 / 2.0 - tw / 2.0) as i32,
        y1 + (22.0 * sf) as i32,
        f_clock,
        TEXT_PRIMARY,
    );

    // Render date text
    let dw = text_width(font, &date_text, f_date);
    draw_text(
        img,
        font,
        &date_text,
        ((x1 + x2) as f32 / 2.0 - dw / 2.0) as i32,
        y1 + (90.0 * sf) as i32,
        f_date,
        TEXT_SECONDARY,
    );

    // Render Legend
    let legend_y = y1 + (72.0 * sf) as i32;
    let legend_x = x2 - (190.0 * sf) as i32;
    draw_line(
        img,
        legend_x as f32,
        legend_y as f32,
        legend_x as f32 + 24.0 * sf,
        legend_y as f32,
        ACCENT_PRIMARY,
        2.5 * sf,
    );
    draw_text_top_left(
        img,
        font,
        "今天",
        legend_x + (34.0 * sf) as i32,
        legend_y - (9.0 * sf) as i32,
        f_legend,
        TEXT_PRIMARY,
    );

    let dash_x = legend_x + (105.0 * sf) as i32;
    let dotted_pts = vec![
        (dash_x as f32, legend_y as f32),
        (dash_x as f32 + 24.0 * sf, legend_y as f32),
    ];
    draw_dotted_line(
        img,
        &dotted_pts,
        Rgba([
            ACCENT_AXIS[0],
            ACCENT_AXIS[1],
            ACCENT_AXIS[2],
            AXIS_ACCENT_ALPHA,
        ]),
        7.0 * sf,
        1.6 * sf,
    );
    draw_text_top_left(
        img,
        font,
        "昨天",
        dash_x + (34.0 * sf) as i32,
        legend_y - (9.0 * sf) as i32,
        f_legend,
        TEXT_PRIMARY,
    );

    // Chart Bounding Box
    let cx1 = x1 + pad_x + (30.0 * sf) as i32;
    let cy1 = y1 + (128.0 * sf) as i32;
    let cx2 = x2 - pad_x;
    let cy2 = y2 - bottom_pad;

    let today_values = smooth_series(&stats.hourly_trend, 2);
    let yesterday_values = smooth_series(&stats.yesterday_hourly_trend, 2);

    let all_vals: Vec<i64> = stats
        .hourly_trend
        .iter()
        .chain(stats.yesterday_hourly_trend.iter())
        .cloned()
        .collect();
    let max_val = nice_axis_max(&all_vals);

    // Draw horizontal gridlines
    for i in 0..=5 {
        let value = max_val * (5.0 - i as f64) / 5.0;
        let y = cy1 + ((cy2 - cy1) * i) / 5;
        let alpha = if i < 5 { 42 } else { 64 };

        if i < 5 {
            draw_dashed_line(
                img,
                (cx1 as f32, y as f32),
                (cx2 as f32, y as f32),
                Rgba([ACCENT_AXIS[0], ACCENT_AXIS[1], ACCENT_AXIS[2], alpha]),
                (4.0 * sf, 6.0 * sf),
                1.0 * sf,
            );
        } else {
            draw_line(
                img,
                cx1 as f32,
                y as f32,
                cx2 as f32,
                y as f32,
                Rgba([ACCENT_AXIS[0], ACCENT_AXIS[1], ACCENT_AXIS[2], alpha]),
                1.0 * sf,
            );
        }

        let label = if i == 5 {
            "0".to_string()
        } else {
            format_axis_token(value)
        };
        let lw = text_width(font, &label, f_axis);
        draw_text(
            img,
            font,
            &label,
            cx1 - (14.0 * sf) as i32 - lw as i32,
            y - (8.0 * sf) as i32,
            f_axis,
            TEXT_SECONDARY,
        );
    }

    // Draw X-axis labels
    for hour in (0..=24).step_by(2) {
        let x = cx1 + ((cx2 - cx1) * hour) / 24;
        let label = format!("{:02}:00", hour);
        let lw = text_width(font, &label, f_axis);
        draw_text(
            img,
            font,
            &label,
            x - (lw / 2.0) as i32,
            cy2 + (13.0 * sf) as i32,
            f_axis,
            TEXT_SECONDARY,
        );
    }

    // Yesterday is a full-day reference (dotted, spans 0..24).
    let yesterday_points = series_points(
        &yesterday_values,
        cx1 as f32,
        cy1 as f32,
        cx2 as f32,
        cy2 as f32,
        max_val,
    );
    // Today is drawn only up to the current time, as a smooth spline.
    let current_pos = (now.hour() as f32 + now.minute() as f32 / 60.0).min(24.0);
    let today_points = smooth_curve_points(
        &today_values,
        cx1 as f32,
        cy1 as f32,
        cx2 as f32,
        cy2 as f32,
        max_val,
        current_pos,
    );

    if stats.today_total == STAT_UNKNOWN {
        // T10.195 review P2-2: a failed read must show one honest "不可得"
        // line in the plot area, never a curve. `fetch_stats_at`'s failure
        // path leaves both `hourly_trend` and `yesterday_hourly_trend` at
        // `vec![0; 24]`, which — before this fix — drew as a flat line
        // pinned to the baseline, indistinguishable from a real, unusually
        // quiet day (the gridlines/axis/legend/clock above stay: they are
        // the panel's frame, not a data reading).
        let text = UNKNOWN_TEXT;
        let tw = text_width(font, text, f_legend);
        draw_text(
            img,
            font,
            text,
            ((cx1 + cx2) as f32 / 2.0 - tw / 2.0) as i32,
            (cy1 + cy2) / 2,
            f_legend,
            Rgba([174, 196, 224, 170]),
        );
    } else {
        // Draw yesterday dotted curve
        if yesterday_points.len() > 1 {
            draw_dotted_line(
                img,
                &yesterday_points,
                Rgba([
                    ACCENT_AXIS[0],
                    ACCENT_AXIS[1],
                    ACCENT_AXIS[2],
                    AXIS_ACCENT_ALPHA,
                ]),
                9.0 * sf,
                1.7 * sf,
            );
        }

        // Draw today curve: a faint glow under a clean thin line.
        if today_points.len() > 1 {
            for i in 0..(today_points.len() - 1) {
                let p1 = today_points[i];
                let p2 = today_points[i + 1];
                draw_line(
                    img,
                    p1.0,
                    p1.1,
                    p2.0,
                    p2.1,
                    Rgba([ACCENT_PRIMARY[0], ACCENT_PRIMARY[1], ACCENT_PRIMARY[2], 60]),
                    3.5 * sf,
                );
            }
            for i in 0..(today_points.len() - 1) {
                let p1 = today_points[i];
                let p2 = today_points[i + 1];
                draw_line(img, p1.0, p1.1, p2.0, p2.1, ACCENT_PRIMARY, 1.5 * sf);
            }
        }
    }

    // Draw vertical timeline current marker
    let marker_x = cx1 as f32 + (cx2 - cx1) as f32 * current_pos / 24.0;
    draw_dashed_line(
        img,
        (marker_x, cy1 as f32),
        (marker_x, cy2 as f32),
        Rgba([170, 195, 230, 112]),
        (4.0 * sf, 5.0 * sf),
        1.0 * sf,
    );

    // Draw current time label at the top of the vertical timeline
    let label = time_text.clone();
    let f_marker_time = 11.0 * sf;
    let lw = text_width(font, &label, f_marker_time);
    let draw_x = ((marker_x - lw / 2.0) as i32).max(cx1).min(cx2 - lw as i32);
    draw_text(
        img,
        font,
        &label,
        draw_x,
        cy1 - (16.0 * sf) as i32,
        f_marker_time,
        ACCENT_PRIMARY,
    );

    // Current point sits at the end of the today curve (skipped when
    // unknown: there is no real "latest point" to mark — T10.195 review
    // P2-2).
    if stats.today_total != STAT_UNKNOWN {
        let (marker_x, marker_y) = today_points
            .last()
            .copied()
            .unwrap_or((marker_x, cy2 as f32));
        let r = (4.5 * sf).max(3.0);
        draw_circle(
            img,
            marker_x as i32,
            marker_y as i32,
            (r * 2.3) as i32,
            Rgba([ACCENT_PRIMARY[0], ACCENT_PRIMARY[1], ACCENT_PRIMARY[2], 44]),
        );
        draw_circle(
            img,
            marker_x as i32,
            marker_y as i32,
            r as i32,
            ACCENT_PRIMARY,
        );
    }
}

// ============ DRAW LOCKSCREEN COMPONENTS ============

// ============ EXPOSED GENERATOR ENTRY POINTS ============

pub fn draw_desktop_wallpaper_image_with_stats(
    stats: &WallStats,
    width: u32,
    height: u32,
) -> Option<RgbaImage> {
    let font_data = load_system_font()?;
    let font = FontRef::try_from_slice(&font_data).ok()?;

    let mut img = RgbaImage::new(width, height);

    // 1. Background gradient
    draw_vertical_gradient(&mut img, BG_TOP, BG_BOTTOM);

    // 2. Ambient radial blooms — non-tool accents (T10.195, replacing
    // APPLE_BLUE/APPLE_INDIGO/APPLE_PURPLE; T10.190 plan §4 P9 / §6.8). The
    // second and third blooms use the axis and neutral tokens, not
    // tool-identity colours (T10.195 review P3-4).
    let sf = width as f32 / 1920.0;
    draw_ambient_blob(
        &mut img,
        (width as f32 * 0.18) as i32,
        (height as f32 * 0.12) as i32,
        (width as f32 * 0.32) as i32,
        ACCENT_PRIMARY,
        46,
    );
    draw_ambient_blob(
        &mut img,
        (width as f32 * 0.86) as i32,
        (height as f32 * 0.90) as i32,
        (width as f32 * 0.34) as i32,
        ACCENT_NEUTRAL,
        40,
    );
    draw_ambient_blob(
        &mut img,
        (width as f32 * 0.50) as i32,
        (height as f32 * 0.50) as i32,
        (width as f32 * 0.30) as i32,
        ACCENT_AXIS,
        22,
    );

    let px = |val: f32| -> i32 { (val * sf).round() as i32 };

    let content_w = (width as i32 - px(170.0)).min(px(1280.0));
    let top_h = px(300.0);
    let mid_h = px(190.0);
    let heat_h = px(200.0);
    let gap = px(18.0);
    let content_h = top_h + mid_h + heat_h + gap * 2;

    let x1 = (width as i32 - content_w) / 2;
    let x2 = x1 + content_w;
    let y1 = px(50.0).max((height as i32 - content_h) / 2);
    let y2 = y1 + top_h;
    let mid_y1 = y2 + gap;
    let mid_y2 = mid_y1 + mid_h;
    let heat_y1 = mid_y2 + gap;
    let heat_y2 = heat_y1 + heat_h;
    let radius = px(24.0);
    let desktop_card_fill = Rgba([255, 255, 255, 14]);
    let desktop_card_border = Rgba([255, 255, 255, 18]);

    // 3. Render Top trend panel
    draw_reference_trend_panel(&mut img, &font, (x1, y1, x2, y2), stats, sf);

    // 4. Render Middle card (Metrics + Ranking + Distribution)
    draw_card(
        &mut img,
        (x1, mid_y1, x2, mid_y2),
        radius,
        desktop_card_fill,
        desktop_card_border,
    );

    // Draw vertical dividers
    let col1 = x1 + (content_w as f32 * 0.25) as i32;
    let col2 = x1 + (content_w as f32 * 0.46) as i32;
    let col3 = x1 + (content_w as f32 * 0.74) as i32;
    for &sx in &[col1, col2, col3] {
        draw_line(
            &mut img,
            sx as f32,
            (mid_y1 + px(28.0)) as f32,
            sx as f32,
            (mid_y2 - px(28.0)) as f32,
            Rgba([85, 120, 165, 95]),
            1.0 * sf,
        );
    }

    // T10.195 review P3-1: one shared MetricTexts computation for both
    // metrics, instead of each inlining its own format_known_*/ChangeBadge
    // call — see metric_texts's own doc comment.
    let texts = metric_texts(stats);

    // Column 1: Today tokens
    draw_reference_metric(
        &mut img,
        &font,
        (x1, mid_y1, col1, mid_y2),
        sf,
        ReferenceMetricContent {
            title: METRIC_LABEL_EFFECTIVE_TOKENS,
            value: &texts.token_value,
            // No unit subtitle (T10.195): the title already says "有效
            // Token", so a separate "Tokens" subtitle would just repeat it
            // (it made sense only under the old "今日消耗" title).
            subtitle: "",
            color: ACCENT_PRIMARY,
            badge_text: &texts.token_badge,
        },
    );

    // Column 2: Today requests
    draw_reference_metric(
        &mut img,
        &font,
        (col1, mid_y1, col2, mid_y2),
        sf,
        ReferenceMetricContent {
            title: METRIC_LABEL_RECORD_COUNT,
            value: &texts.record_value,
            subtitle: "",
            color: ACCENT_PRIMARY,
            badge_text: &texts.record_badge,
        },
    );

    // Column 3: Model ranking
    draw_reference_model_ranking(&mut img, &font, (col2, mid_y1, col3, mid_y2), stats, sf);

    // Column 4: Tool distribution
    draw_reference_tool_distribution(&mut img, &font, (col3, mid_y1, x2, mid_y2), stats, sf);

    // 5. Render Bottom heatmap panel
    draw_card(
        &mut img,
        (x1, heat_y1, x2, heat_y2),
        radius,
        desktop_card_fill,
        desktop_card_border,
    );
    draw_reference_heatmap_panel(&mut img, &font, (x1, heat_y1, x2, heat_y2), stats, sf);

    Some(img)
}

pub fn draw_desktop_wallpaper_image(db_path: &Path, width: u32, height: u32) -> Option<RgbaImage> {
    let stats = fetch_stats(db_path);
    draw_desktop_wallpaper_image_with_stats(&stats, width, height)
}

pub fn draw_lockscreen_wallpaper_image_with_stats(
    stats: &WallStats,
    width: u32,
    height: u32,
) -> Option<RgbaImage> {
    let font_data = load_system_font()?;
    let font = FontRef::try_from_slice(&font_data).ok()?;

    let ui_sf = (width as f32 / 1920.0).min(height as f32 / 1080.0);
    let mut img = draw_lockscreen_scene_background(width, height, ui_sf);
    let px = |value: f32| -> i32 { (value * ui_sf).round() as i32 };

    // A single telemetry card stays in the right safe zone. Windows owns the
    // center/top clock region and the lower-left sign-in region, so both remain
    // deliberately free of product UI at every 16:9 resolution.
    let margin = px(72.0);
    let card_width = px(390.0);
    // 436 = 312 (header/metrics block, unchanged) + 92 (plot band) + 18 (hour
    // labels) + 14 (bottom padding). The rhythm chart needs a band tall enough
    // for curvature to be visible at all; see docs/design/windows-lockscreen-rhythm-v1.md.
    let card_height = px(436.0);
    let x2 = width as i32 - margin;
    let x1 = x2 - card_width;
    // Clamp so the taller card still clears the top safe zone and the bottom
    // edge on short panels. Because `ui_sf` already tracks height, centring wins
    // at every resolution checked (1366x768 -> y1 229/y2 539 at sf 0.71;
    // 1024x768 -> y1 267/y2 500 at sf 0.53); the clamp is a guard, not the
    // normal path.
    let y1 = ((height as i32 - card_height) / 2)
        .max(px(96.0))
        .min((height as i32 - card_height - px(48.0)).max(px(48.0)));
    let y2 = y1 + card_height;

    draw_lockscreen_summary_card(&mut img, &font, (x1, y1, x2, y2), stats, ui_sf);

    Some(img)
}

pub fn draw_lockscreen_wallpaper_image(
    db_path: &Path,
    width: u32,
    height: u32,
) -> Option<RgbaImage> {
    let stats = fetch_stats(db_path);
    draw_lockscreen_wallpaper_image_with_stats(&stats, width, height)
}

// ============ SYSTEM WALLPAPER SETTERS ============

#[cfg(target_os = "windows")]
pub fn set_wallpaper(path: &Path) -> bool {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    // Convert to backslashes for standard Windows safety
    let win_path_str = path.to_string_lossy().replace("/", "\\");
    let clean_path = Path::new(&win_path_str);

    let path_wstr: Vec<u16> = OsStr::new(clean_path)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    #[link(name = "user32")]
    extern "system" {
        pub fn SystemParametersInfoW(
            uiAction: u32,
            uiParam: u32,
            pvParam: *const u16,
            fWinIni: u32,
        ) -> i32;
    }

    unsafe {
        SystemParametersInfoW(
            0x0014, // SPI_SETDESKWALLPAPER
            0,
            path_wstr.as_ptr(),
            0x01 | 0x02, // SPIF_UPDATEINIFILE | SPIF_SENDCHANGE
        ) != 0
    }
}

#[cfg(target_os = "macos")]
pub fn set_wallpaper(path: &Path) -> bool {
    // Two-step: clear every desktop to its default (missing value), then
    // assign the new picture. The clear happens fast enough that the
    // wallpaper agent treats the subsequent assign as an in-place
    // replacement and skips the ~0.8–1.2s cross-fade transition. Skipping
    // the transition removes the visible flicker to the previous /
    // system-default wallpaper that users reported as a 1s revert.
    let clear_script =
        "tell application \"System Events\" to tell every desktop to set picture to missing value"
            .to_string();
    if let Err(e) = std::process::Command::new("osascript")
        .args(["-e", &clear_script])
        .status()
    {
        log::warn!("macOS wallpaper clear step failed: {}", e);
    }
    std::thread::sleep(std::time::Duration::from_millis(80));
    let path_str = path.to_string_lossy().to_string();
    // AppleScript string literal: a `"` or `\` in the path must not end it.
    let set_script = format!(
        "tell application \"System Events\" to tell every desktop to set picture to POSIX file \"{}\"",
        path_str.replace('\\', "\\\\").replace('"', "\\\"")
    );
    match std::process::Command::new("osascript")
        .args(["-e", &set_script])
        .status()
    {
        Ok(status) => status.success(),
        Err(e) => {
            log::error!("Failed to execute osascript to set wallpaper: {}", e);
            false
        }
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn set_wallpaper(path: &Path) -> bool {
    log::warn!(
        "Desktop wallpaper setting is not yet supported on this platform (path={:?}); skipping.",
        path
    );
    true
}

pub fn set_lockscreen(path: &Path) -> Result<(bool, String), String> {
    if !path.exists() {
        return Err(format!("Lockscreen image does not exist: {:?}", path));
    }

    #[cfg(target_os = "windows")]
    {
        use windows::core::HSTRING;
        use windows::Storage::StorageFile;
        use windows::System::UserProfile::LockScreen;

        let path_str = path.to_string_lossy().replace("/", "\\");

        let run = || -> Result<bool, Box<dyn std::error::Error>> {
            use std::future::IntoFuture;
            let hpath = HSTRING::from(&path_str);
            let rt = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()?;
            let file = rt.block_on(StorageFile::GetFileFromPathAsync(&hpath)?.into_future())?;
            let set_op = LockScreen::SetImageFileAsync(&file)?;
            rt.block_on(set_op.into_future())?;
            Ok(true)
        };

        match run() {
            Ok(_) => Ok((
                true,
                "Lock-screen set successfully via WinRT API".to_string(),
            )),
            Err(e) => Err(format!("WinRT error: {}", e)),
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("Lockscreen wallpaper is only supported on Windows".to_string())
    }
}

/// T10.187: the wallpaper's `hud_tool_color` now shares the same tool ->
/// chart-slot rules as the desktop app and Android (R-8) instead of its own
/// Apple-colour table (T10.178 review P2-7). These tests read the same JSON
/// fixtures as tests/frontend-contracts.test.mjs (T10.178 review P2-6;
/// fixtures moved to `fixtures/tool-chart-slots-v1/` in the T10.187 review
/// P3-3 fix round), so a change to the shared vectors is caught by both
/// language's test suites. `palette_b_fixture_dark_slots_match_the_wallpaper_table_and_other_colour`
/// additionally checks this file's own colour table against the same
/// fixture the desktop TS copies are checked against (T10.187 review P2-1),
/// so this file drifting away from tokens.css/types.ts/chartTheme.ts is
/// caught even though neither language reads the other's source.
/// Same golden strings as `src/utils/toolDisplayName.test.ts`. A display name
/// that changes in only one language fails one of these two tests (TOKE-12).
#[cfg(test)]
mod tests;
