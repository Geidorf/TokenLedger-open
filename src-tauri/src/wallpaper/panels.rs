//! 桌面壁纸的面板：指标、模型排行、工具分布、热力图。
//!
//! 从 `wallpaper/mod.rs` 切出的第六块。每个面板都是「一块矩形里怎么排」——
//! 标题点、大数字、变化胶囊、条形分布、热力格子，尺寸一律按 `sf`（缩放因子）等比缩放，
//! 保证 1080p 与 4K、125% 与 150% 缩放下版式一致。
//!
//! 它们只被桌面壁纸的入口调用（锁屏有自己的版面，见 `lockscreen.rs`），因此与绘制原语、
//! 取数文案分开后，桌面版式的改动范围就落在这一个文件里。

use super::*;

pub(super) struct ReferenceMetricContent<'a> {
    pub(super) title: &'a str,
    pub(super) value: &'a str,
    pub(super) subtitle: &'a str,
    pub(super) color: Rgba<u8>,
    /// The pill's full, ready-to-draw text — `ChangeBadge::text()`'s output
    /// (T10.195 review P2-1), e.g. "+17% ↑", "不可得", "新增" or "持平". This
    /// function draws it verbatim; it no longer derives an arrow from the
    /// string's own leading character (the previous per-call-site
    /// arrow-placement logic here and in `draw_lockscreen_badge` is exactly
    /// what let the two drift apart — P3-7 item 2).
    pub(super) badge_text: &'a str,
}

pub(super) fn draw_reference_metric(
    img: &mut RgbaImage,
    font: &FontRef,
    bounds: PixelRect,
    sf: f32,
    content: ReferenceMetricContent<'_>,
) {
    let (x1, y1, x2, y2) = bounds;
    let ReferenceMetricContent {
        title,
        value,
        subtitle,
        color,
        badge_text,
    } = content;
    let pad = (26.0 * sf) as i32;
    let dot = (10.0 * sf) as i32;
    let content_w = 1.max(x2 - x1 - pad * 2);

    let f_label = 15.0 * sf;
    draw_dot_title(
        img,
        font,
        (x1 + pad, y1 + (34.0 * sf) as i32),
        (dot, (12.0 * sf) as i32),
        title,
        f_label,
        (color, TEXT_PRIMARY),
    );

    let f_value = 42.0 * sf;
    let value_font_sz = fit_font_size(font, value, f_value, content_w as f32, 28.0 * sf);
    draw_text(
        img,
        font,
        value,
        x1 + pad,
        y1 + (76.0 * sf) as i32,
        value_font_sz,
        TEXT_PRIMARY,
    );

    let f_body = 14.0 * sf;
    draw_text(
        img,
        font,
        subtitle,
        x1 + pad,
        y1 + (130.0 * sf) as i32,
        f_body,
        TEXT_SECONDARY,
    );

    // Badge. Colour is always ACCENT_NEUTRAL: never red/green for down/up
    // (T10.190 plan §4 P9 / §6.8). Direction is conveyed only by `badge_text`
    // itself (`ChangeBadge::text()` already carries the arrow, or omits it
    // for "不可得"/"基线缺失"/"新增"/"持平" — T10.195 review P2-1, T10.210).
    let f_small = 12.0 * sf;
    let bh = (26.0 * sf) as i32;
    let bw = text_width(font, badge_text, f_small) as i32 + (22.0 * sf) as i32;
    let badge_x = x2 - pad - bw;
    let badge_y = y2 - (44.0 * sf) as i32;

    // COMPARE_LABEL and badge sit on one row, vertically centered with the badge.
    let label = COMPARE_LABEL;
    let f_label_cmp = 12.0 * sf;
    let label_w = text_width(font, label, f_label_cmp);
    let row_center_y = badge_y + bh / 2;
    let label_baseline = row_center_y + (f_label_cmp * 0.34) as i32;
    draw_text(
        img,
        font,
        label,
        badge_x - (10.0 * sf) as i32 - label_w as i32,
        label_baseline,
        f_label_cmp,
        // Opaque TEXT_SECONDARY, not a semi-transparent literal (T10.195
        // review P3-3): `Rgba([174, 174, 180, 175])` only reached 4.14-4.53:1
        // (formula) / 4.22-4.47:1 (measured on the real panel) against the
        // 4.5:1 text threshold at 12px. The lock screen already used the
        // opaque colour here and clears 8.93-9.08:1; this now matches it and
        // reaches 7.17-8.39:1 (formula) / 7.46-8.17:1 (measured).
        TEXT_SECONDARY,
    );

    // Fill alpha is the same across every ChangeBadge variant: the states are
    // told apart by `badge_text` alone, not by a second alpha — see
    // NEUTRAL_ACCENT_ALPHA's doc comment for why a per-state alpha cannot
    // satisfy both contrast legs at once.
    let badge_fill = Rgba([
        ACCENT_NEUTRAL[0],
        ACCENT_NEUTRAL[1],
        ACCENT_NEUTRAL[2],
        NEUTRAL_ACCENT_ALPHA,
    ]);
    draw_card(
        img,
        (badge_x, badge_y, badge_x + bw, badge_y + bh),
        bh / 2,
        badge_fill,
        Rgba([0, 0, 0, 0]),
    );
    let badge_baseline = row_center_y + (f_small * 0.34) as i32;
    let badge_text_w = text_width(font, badge_text, f_small);
    draw_text(
        img,
        font,
        badge_text,
        badge_x + ((bw as f32 - badge_text_w) / 2.0) as i32,
        badge_baseline,
        f_small,
        TEXT_PRIMARY,
    );
}

pub(super) fn draw_reference_model_ranking(
    img: &mut RgbaImage,
    font: &FontRef,
    bounds: PixelRect,
    stats: &WallStats,
    sf: f32,
) {
    let (x1, y1, x2, _y2) = bounds;
    let pad = (24.0 * sf) as i32;
    let dot = (10.0 * sf) as i32;

    let f_label = 15.0 * sf;
    draw_dot_title(
        img,
        font,
        (x1 + pad, y1 + (34.0 * sf) as i32),
        (dot, (12.0 * sf) as i32),
        "模型排行",
        f_label,
        (ACCENT_PRIMARY, TEXT_PRIMARY),
    );

    // T10.195 review P2-2: a failed read draws the title (the panel's frame)
    // and one "不可得" line, never three "— 暂无数据" rows (which claimed a
    // successful read that simply found nothing).
    if stats.today_total == STAT_UNKNOWN {
        draw_text(
            img,
            font,
            UNKNOWN_TEXT,
            x1 + pad,
            y1 + (58.0 * sf) as i32 + (14.0 * sf) as i32,
            13.0 * sf,
            TEXT_SECONDARY,
        );
        return;
    }

    let mut items = stats.model_ranking.clone();
    items.sort_by_key(|item| std::cmp::Reverse(item.1));
    let items_top: Vec<&(String, i64)> = items.iter().take(3).collect();

    // A model's share of today's total is only meaningful when that total is
    // itself a real reading; an unknown or non-positive total must not turn
    // into a fabricated (or division-by-near-zero) percentage (T10.190 plan
    // §4 P9).
    let today_total_for_pct = if stats.today_total == STAT_UNKNOWN || stats.today_total <= 0 {
        None
    } else {
        Some(stats.today_total)
    };

    let rank_col_w = (22.0 * sf) as i32;
    let rank_cx = x1 + pad + rank_col_w / 2;
    let name_x = x1 + pad + rank_col_w;
    let pct_right = x2 - (26.0 * sf) as i32;
    // Only show token column if card is wide enough (>280px at sf=1)
    let show_token_col = (x2 - x1) > (280.0 * sf) as i32;
    let token_right = pct_right - (96.0 * sf) as i32;

    let row_gap = (42.0 * sf) as i32;
    let bar_h = 4.max((4.0 * sf) as i32);
    let bar_offset_y = (28.0 * sf) as i32;
    let text_y_offset = (14.0 * sf) as i32;
    let row_y_start = y1 + (58.0 * sf) as i32;

    let f_body = 13.0 * sf;
    let f_small = 11.0 * sf;

    for idx in 0..3 {
        let row_y = row_y_start + idx as i32 * row_gap;
        let text_y = row_y + text_y_offset;
        let bar_y = row_y + bar_offset_y;

        let has_value = idx < items_top.len() && items_top[idx].1 > 0;
        let rank_str = if has_value {
            (idx + 1).to_string()
        } else {
            "—".to_string()
        };
        let display_name = if has_value {
            let model = &items_top[idx].0;
            model
                .replace("minimax/", "")
                .replace("MiniMax-", "MiniMax ")
                .replace("codex-agent", "Codex")
                .replace("claude-opus", "Claude Opus")
                .replace("claude-", "Claude ")
        } else {
            "暂无数据".to_string()
        };
        let token_text = if has_value {
            format_tokens(items_top[idx].1)
        } else {
            "".to_string()
        };
        let pct_text = if has_value {
            match today_total_for_pct {
                Some(total) => format!("{:.1}%", (items_top[idx].1 as f32 / total as f32) * 100.0),
                None => "".to_string(),
            }
        } else {
            "".to_string()
        };

        let base_color = if has_value {
            TEXT_PRIMARY
        } else {
            TEXT_SECONDARY
        };

        // Rank
        let rank_w = text_width(font, &rank_str, f_body);
        draw_text(
            img,
            font,
            &rank_str,
            rank_cx - (rank_w / 2.0) as i32,
            text_y,
            f_body,
            base_color,
        );

        // Name
        let name_max = if !token_text.is_empty() && show_token_col {
            token_right - (24.0 * sf) as i32 - name_x
        } else {
            pct_right - (48.0 * sf) as i32 - name_x
        }
        .max((40.0 * sf) as i32);

        let display_name_trunc = truncate_text(font, &display_name, f_body, name_max as f32);
        draw_text(
            img,
            font,
            &display_name_trunc,
            name_x,
            text_y,
            f_body,
            base_color,
        );

        // Tokens (only in wide cards)
        if !token_text.is_empty() && show_token_col {
            let tw = text_width(font, &token_text, f_small);
            draw_text(
                img,
                font,
                &token_text,
                token_right - tw as i32,
                text_y,
                f_small,
                TEXT_PRIMARY,
            );
        }

        // Pct
        if !pct_text.is_empty() {
            let pw = text_width(font, &pct_text, f_small);
            draw_text(
                img,
                font,
                &pct_text,
                pct_right - pw as i32,
                text_y,
                f_small,
                TEXT_PRIMARY,
            );
        }

        // Bar. The track alone (no fill) still shows when today's total is
        // unknown — the individual model's own token count is a real reading,
        // it just cannot honestly be drawn as a share of an unread total
        // (T10.190 plan §4 P9).
        if has_value {
            let track_x1 = name_x;
            let track_x2 = pct_right;
            draw_card(
                img,
                (track_x1, bar_y, track_x2, bar_y + bar_h),
                bar_h / 2,
                Rgba([70, 90, 125, 130]),
                Rgba([0, 0, 0, 0]),
            );

            if let Some(total) = today_total_for_pct {
                let fill_w =
                    (track_x2 - track_x1) as f32 * (items_top[idx].1 as f32 / total as f32);
                let fill_w_clamped = fill_w.clamp(0.0, (track_x2 - track_x1) as f32) as i32;
                if fill_w_clamped > 0 {
                    // ACCENT_PRIMARY, not a tool-slot colour (T10.195 review
                    // P3-4): the previous revision used a slot-3-aliased
                    // `ACCENT_TEAL` here because slot 2 (then used for
                    // "violet") only clears ~2.78:1 against this bar's own
                    // track fill (`Rgba([70, 90, 125, 130])` above) — a
                    // pre-existing gap under the retired APPLE_PURPLE too
                    // (~2.74:1). `ACCENT_PRIMARY` clears 3.64:1 / 4.05:1
                    // against the track at the two panel gradient stops (see
                    // `model_ranking_bar_fill_clears_the_graphic_threshold_against_its_track`
                    // and docs/task-logs/T10.195/), so this bar and its title
                    // dot both draw from it instead, matching the trend line.
                    let fill_color =
                        Rgba([ACCENT_PRIMARY[0], ACCENT_PRIMARY[1], ACCENT_PRIMARY[2], 235]);
                    draw_card(
                        img,
                        (track_x1, bar_y, track_x1 + fill_w_clamped, bar_y + bar_h),
                        bar_h / 2,
                        fill_color,
                        Rgba([0, 0, 0, 0]),
                    );
                }
            }
        }
    }
}

pub(super) fn draw_reference_tool_distribution(
    img: &mut RgbaImage,
    font: &FontRef,
    bounds: PixelRect,
    stats: &WallStats,
    sf: f32,
) {
    let (x1, y1, x2, y2) = bounds;
    let pad = (24.0 * sf) as i32;
    let f_label = 15.0 * sf;
    draw_text(
        img,
        font,
        "工具分布",
        x1 + pad,
        y1 + (28.0 * sf) as i32,
        f_label,
        TEXT_PRIMARY,
    );

    let f_body = 13.0 * sf;
    let f_value = 18.0 * sf;
    let f_small = 12.0 * sf;

    // T10.195 review P2-2: a failed read draws the title (frame) and one
    // "不可得" line, never "暂无数据" — that wording claims a successful read
    // that simply found no usage, which is a different, real state (still
    // handled by the `total <= 0` branch just below).
    if stats.today_total == STAT_UNKNOWN {
        draw_text(
            img,
            font,
            UNKNOWN_TEXT,
            x1 + pad,
            y1 + (84.0 * sf) as i32,
            f_body,
            TEXT_SECONDARY,
        );
        return;
    }

    let mut positive_tools = stats.tool_distribution.clone();
    positive_tools.retain(|item| item.1 > 0);
    let total: i64 = positive_tools.iter().map(|item| item.1).sum();

    if total <= 0 {
        draw_text(
            img,
            font,
            "暂无数据",
            x1 + pad,
            y1 + (84.0 * sf) as i32,
            f_body,
            TEXT_SECONDARY,
        );
        return;
    }

    let w = x2 - x1;
    let h = y2 - y1;
    let cx = x1 + (w as f32 * 0.31) as i32;
    let cy = y1 + (h as f32 * 0.56) as i32;
    let r_out = (34.0 * sf).max((w as f32 * 0.19).min(h as f32 * 0.34));
    let r_in = r_out * 0.68;

    // One same-view slot assignment for both the donut and its legend below
    // (T10.187, R-8(c)): sharing it keeps a tool's dot and wedge the same
    // colour even when it collides with a higher-ranked tool's primary slot.
    let tool_names: Vec<String> = positive_tools.iter().map(|item| item.0.clone()).collect();
    let tool_colors = hud_tool_colors_for_view(&tool_names);

    let mut slices = Vec::new();
    for (idx, item) in positive_tools.iter().enumerate() {
        slices.push((item.1 as f32, tool_colors[idx]));
    }
    draw_donut(img, cx, cy, r_in, r_out, &slices);

    let center_total = format_tokens(total);
    let fit_sz = fit_font_size(font, &center_total, f_value, r_in * 1.52, 10.0 * sf);
    let value_w = text_width(font, &center_total, fit_sz);
    // "有效 Token", not "Tokens" (T10.195 review P3-7 item 1): the ring
    // centre's number is today's effective-token total (GLB-01), same as the
    // KPI row's own "有效 Token" metric.
    let label = METRIC_LABEL_EFFECTIVE_TOKENS;
    let label_w = text_width(font, label, f_small);

    let value_h = fit_sz;
    let label_h = f_small;
    let group_h = value_h + (4.0 * sf) + label_h;
    let value_y = cy - (group_h / 2.0) as i32;
    let label_y = value_y + (value_h + 4.0 * sf) as i32;

    draw_text(
        img,
        font,
        &center_total,
        cx - (value_w / 2.0) as i32,
        value_y,
        fit_sz,
        TEXT_PRIMARY,
    );
    draw_text(
        img,
        font,
        label,
        cx - (label_w / 2.0) as i32,
        label_y,
        f_small,
        TEXT_SECONDARY,
    );

    let legend_items: Vec<&(String, i64)> = positive_tools.iter().take(3).collect();
    let legend_x = x1 + (w as f32 * 0.58) as i32;
    let pct_right = x2 - (18.0 * sf) as i32;
    let row_gap = (30.0 * sf) as i32;
    let start_y = cy as f32 - row_gap as f32 * (legend_items.len() as f32 - 1.0) / 2.0 - 9.0 * sf;
    let dot = (8.0 * sf).max(5.0) as i32;

    for (idx, item) in legend_items.iter().enumerate() {
        let y = (start_y + idx as f32 * row_gap as f32) as i32;
        // legend_items is positive_tools' own first 3 entries (same order),
        // so its index also indexes tool_colors (T10.187, R-8(c)).
        let color = tool_colors[idx];
        let pct = format!(
            "{}%",
            ((item.1 as f32 / total as f32) * 100.0).round() as i32
        );
        let pct_w = text_width(font, &pct, f_small);
        let text_x = legend_x + dot + (10.0 * sf) as i32;
        let name_max =
            (pct_right - pct_w as i32 - (14.0 * sf) as i32 - text_x).max((62.0 * sf) as i32);

        let display_name = tool_display_name(&item.0);

        let display_name_trunc = truncate_text(font, &display_name, f_small, name_max as f32);

        let dot_center_y = y - (f_small * 0.34) as i32;
        draw_circle(img, legend_x + dot / 2, dot_center_y, dot / 2, color);
        draw_text(
            img,
            font,
            &display_name_trunc,
            text_x,
            y,
            f_small,
            TEXT_PRIMARY,
        );
        draw_text(
            img,
            font,
            &pct,
            pct_right - pct_w as i32,
            y,
            f_small,
            TEXT_PRIMARY,
        );
    }
}

/// Same 5-level, peak-relative tiering as the dashboard's `rhythmLevel`
/// (src/utils/insightRules.ts): `ceil(value / peak * 5)` clamped to 1..=5, or
/// 0 when there is no value to show or nothing to compare it against — never
/// a hard-coded absolute-token threshold (T10.210).
pub(super) fn rhythm_level(value: i64, peak: i64) -> u8 {
    if value <= 0 || peak <= 0 {
        return 0;
    }
    let level = ((value as f64 / peak as f64) * 5.0).ceil();
    level.clamp(1.0, 5.0) as u8
}

/// The heatmap grid's "no activity" tone — also what a level of 0 blends
/// from, and the level-1..4 ramp's dark end. Close to the old absolute-scale
/// heatmap's own `val == 0` colour, kept for continuity.
pub(super) const HEATMAP_EMPTY: Rgba<u8> = Rgba([20, 30, 48, 200]);

/// Single-hue ramp toward `ACCENT_PRIMARY`, at the same 22/40/58/78/100%
/// weights the dashboard's CSS `color-mix(in oklab, --color-primary X%,
/// --color-bg-elevated)` uses for `YearHeatmap` levels 1-5 (T10.206) — done in
/// plain sRGB via the existing `blend_colors` helper rather than an oklab
/// conversion, since this raster renderer has none; the visual intent (one
/// hue, peak-relative intensity, never an absolute-token colour jump) is what
/// T10.210 asks to match, not a bit-identical blend (T10.210).
pub(super) fn heat_level_color(level: u8) -> Rgba<u8> {
    let pct: u32 = match level {
        1 => 22,
        2 => 40,
        3 => 58,
        4 => 78,
        5 => 100,
        _ => return HEATMAP_EMPTY,
    };
    blend_colors(HEATMAP_EMPTY, ACCENT_PRIMARY, ((pct * 255) / 100) as u8)
}

pub(super) fn draw_reference_heatmap_panel(
    img: &mut RgbaImage,
    font: &FontRef,
    bounds: PixelRect,
    stats: &WallStats,
    sf: f32,
) {
    let (x1, y1, x2, y2) = bounds;
    let pad_x = (48.0 * sf) as i32;
    let pad_y = (34.0 * sf) as i32;
    let bar_w = 4.max((5.0 * sf) as i32);

    // Title accent bar
    draw_card(
        img,
        (
            x1 + pad_x,
            y1 + pad_y,
            x1 + pad_x + bar_w,
            y1 + pad_y + (24.0 * sf) as i32,
        ),
        2.max((2.0 * sf) as i32),
        ACCENT_PRIMARY,
        Rgba([0, 0, 0, 0]),
    );

    let f_title = 17.0 * sf;
    draw_text(
        img,
        font,
        "活跃度",
        x1 + pad_x + (18.0 * sf) as i32,
        y1 + pad_y - (1.0 * sf) as i32,
        f_title,
        TEXT_PRIMARY,
    );

    let legend_w = (118.0 * sf) as i32;
    let chart_x1 = x1 + pad_x;
    let chart_x2 = x2 - pad_x - legend_w;
    let chart_y1 = y1 + (76.0 * sf) as i32;
    let chart_y2 = y2 - (32.0 * sf) as i32;
    let avail_w = chart_x2 - chart_x1;
    let avail_h = chart_y2 - chart_y1;

    // T10.195 review P2-2: a failed read draws the title (frame) and one
    // "不可得" line centered in the plot area, never a full year of "0"
    // cells (`stats.heatmap` is an empty `Vec` on a failed read, which —
    // before this fix — made every cell fall back to `unwrap_or(0)` below).
    if stats.today_total == STAT_UNKNOWN {
        let tw = text_width(font, UNKNOWN_TEXT, f_title);
        draw_text(
            img,
            font,
            UNKNOWN_TEXT,
            ((chart_x1 + chart_x2) as f32 / 2.0 - tw / 2.0) as i32,
            (chart_y1 + chart_y2) / 2,
            f_title,
            TEXT_SECONDARY,
        );
        return;
    }

    let sq = ((avail_w as f32 / (52.0 + 51.0 * 0.42)) as i32)
        .min((avail_h as f32 / (7.0 + 6.0 * 0.42)) as i32);
    // Dynamic ceiling to avoid blowing past available space even with large scale factors.
    let sq = sq.max(4);
    let gap = 1.max((sq as f32 * 0.42) as i32);
    let grid_w = 52 * sq + 51 * gap;
    let grid_h = 7 * sq + 6 * gap;
    // Avoid negative offsets to prevent shifting left / upward past the panel bounds.
    let start_x = chart_x1 + 0.max((avail_w - grid_w) / 2);
    let start_y = chart_y1 + 0.max((avail_h - grid_h) / 2);

    let heatmap_map: std::collections::HashMap<String, i64> =
        stats.heatmap.iter().cloned().collect();
    // `stats.generated_at`, not a fresh `Local::now()` (T10.195 review P3-2).
    let now = stats.generated_at;
    let today = now.format("%Y-%m-%d").to_string();

    let days_to_sunday = (now.weekday().number_from_sunday() as i64 - 1 + 7) % 7;
    let current_week_sunday = now - Duration::days(days_to_sunday);
    let start_date = current_week_sunday - Duration::weeks(51);

    // Same peak-relative 5-level tiering and single-hue ramp as the dashboard's
    // `YearHeatmap` (rhythmLevel + color-mix(primary, --color-bg-elevated)) —
    // replaces the old absolute-threshold, multi-hue green scale (T10.210,
    // T10.187 review P3-5 / T10.195 review P3-8). The peak is this cell grid's
    // own displayed window (last 52 weeks), matching what `YearHeatmap` does
    // for its own displayed year.
    let peak = stats.heatmap.iter().map(|(_, v)| *v).max().unwrap_or(0);

    for col in 0..52 {
        for row in 0..7 {
            let date_val = start_date + Duration::weeks(col) + Duration::days(row);
            let ds = date_val.format("%Y-%m-%d").to_string();
            let x = start_x + col as i32 * (sq + gap);
            let y = start_y + row as i32 * (sq + gap);

            // Clip cells to card bounds.
            if x < chart_x1 || y < chart_y1 || x >= chart_x2 || y >= chart_y2 {
                continue;
            }
            let cell_x2 = (x + sq).min(chart_x2);
            let cell_y2 = (y + sq).min(chart_y2);

            let is_future = date_val > now;
            let value = heatmap_map.get(&ds).cloned().unwrap_or(0);
            let level = rhythm_level(value, peak);
            let fill = if is_future {
                Rgba([23, 34, 53, 130])
            } else {
                heat_level_color(level)
            };
            let cell_radius = 2.max((sq as f32 * 0.2) as i32);

            draw_card(
                img,
                (x, y, cell_x2, cell_y2),
                cell_radius,
                fill,
                Rgba([0, 0, 0, 0]),
            );

            // T10.206's low-level non-colour cue, ported from the dashboard's
            // 1px --color-text-faint inset border: levels 1-2 barely lift off
            // the empty tone, so a faint (never ACCENT_PRIMARY — that would
            // read as a hollow version of the solid level-5 fill) ring marks
            // them as "has some activity" without relying on hue alone.
            if !is_future && (1..=2).contains(&level) {
                draw_card(
                    img,
                    (x, y, cell_x2, cell_y2),
                    cell_radius,
                    Rgba([0, 0, 0, 0]),
                    Rgba([TEXT_SECONDARY[0], TEXT_SECONDARY[1], TEXT_SECONDARY[2], 150]),
                );
            }

            if ds == today {
                let stroke_color = Rgba([230, 255, 235, 245]);
                draw_card(
                    img,
                    (x, y, cell_x2, cell_y2),
                    cell_radius,
                    Rgba([0, 0, 0, 0]),
                    stroke_color,
                );
            }
        }
    }

    // Draw Weekday Labels (日, 二, 四, 六)
    let weekday_labels = [("日", 0), ("二", 2), ("四", 4), ("六", 6)];
    let f_legend = 11.0 * sf;
    for &(label, row) in &weekday_labels {
        let label_y = start_y + row * (sq + gap) + (sq - f_legend as i32) / 2;
        draw_text_top_left(
            img,
            font,
            label,
            start_x - (24.0 * sf) as i32,
            label_y,
            f_legend,
            TEXT_SECONDARY,
        );
    }

    // Draw Month Labels (1月 - 12月)
    let mut last_month = 0;
    for col in 0..52 {
        let date_val = start_date + Duration::weeks(col);
        let m = date_val.month();
        if m != last_month {
            last_month = m;
            let label = format!("{}月", m);
            let label_x = start_x + col as i32 * (sq + gap);
            let label_y = start_y - (20.0 * sf) as i32;
            draw_text_top_left(
                img,
                font,
                &label,
                label_x,
                label_y,
                f_legend,
                TEXT_SECONDARY,
            );
        }
    }

    // Draw Heatmap Legend
    let legend_x = x2 - pad_x - (88.0 * sf) as i32;
    let legend_y = y1 + (54.0 * sf) as i32;
    let legend_h = y2 - y1 - (72.0 * sf) as i32;
    let f_small = 11.0 * sf;

    draw_card(
        img,
        (
            legend_x,
            legend_y,
            legend_x + (88.0 * sf) as i32,
            legend_y + legend_h,
        ),
        (10.0 * sf) as i32,
        Rgba([14, 33, 58, 190]),
        Rgba([64, 111, 166, 130]),
    );
    draw_text(
        img,
        font,
        "强度",
        legend_x + (30.0 * sf) as i32,
        legend_y + (18.0 * sf) as i32,
        f_small,
        TEXT_PRIMARY,
    );

    // Representative levels 5/3/1/0 out of the same 5-level ramp the grid
    // above draws with (T10.210) — matches the dashboard legend's own choice
    // of not spelling out every one of the 5 levels.
    let legend_items = [
        ("高", heat_level_color(5)),
        ("中", heat_level_color(3)),
        ("低", heat_level_color(1)),
        ("无", heat_level_color(0)),
    ];
    for (idx, &(label, color)) in legend_items.iter().enumerate() {
        let y = legend_y + (44.0 * sf) as i32 + idx as i32 * (22.0 * sf) as i32;
        draw_card(
            img,
            (
                legend_x + (26.0 * sf) as i32,
                y,
                legend_x + (44.0 * sf) as i32,
                y + (8.0 * sf) as i32,
            ),
            (3.0 * sf) as i32,
            color,
            Rgba([0, 0, 0, 0]),
        );
        draw_text(
            img,
            font,
            label,
            legend_x + (58.0 * sf) as i32,
            y - (2.0 * sf) as i32,
            f_small,
            TEXT_SECONDARY,
        );
    }
}
