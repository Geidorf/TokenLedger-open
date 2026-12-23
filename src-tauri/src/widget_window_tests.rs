//! `widget_window` 的测试：弹层锚定与几何、悬停会话、桌面挂件位置与托盘文案。
//!
//! 从 `widget_window.rs` 外迁（原内联 527 行，占全文 29%）。本文件是它的子模块，
//! `use super::*` 仍可访问该模块的私有项。

use super::*;

const SIZE: (f64, f64) = (340.0, 440.0);
const WORK_AREA: Bounds = Bounds {
    x: 0.0,
    y: 0.0,
    width: 1920.0,
    height: 1040.0,
};

#[test]
fn macos_popover_without_tray_rect_stays_below_menu_bar() {
    for bounds in [
        Bounds {
            x: 0.0,
            y: 50.0,
            width: 2880.0,
            height: 1750.0,
        },
        Bounds {
            x: -1920.0,
            y: -1060.0,
            width: 1920.0,
            height: 1040.0,
        },
    ] {
        let anchor = popover_anchor(None, bounds, true);
        let (x, y) = place_widget(anchor, bounds, (728.0, 800.0), 24.0);
        assert_eq!(y, bounds.y + 24.0);
        assert_eq!(x, bounds.x + bounds.width - 728.0 - 24.0);
        assert_eq!(popover_anchor(None, bounds, false), None);
        let rect = Anchor {
            x: bounds.x + 900.0,
            y: bounds.y - 50.0,
            width: 48.0,
            height: 50.0,
        };
        assert_eq!(popover_anchor(Some(rect), bounds, true), Some(rect));
        assert_eq!(
            place_widget(Some(rect), bounds, (728.0, 800.0), 24.0).1,
            bounds.y + 24.0
        );
    }
}

#[test]
fn tray_anchor_places_the_widget_above_and_centered_on_the_click() {
    let anchor = Anchor::point(1800.0, 1030.0);
    let (x, y) = place_widget(Some(anchor), WORK_AREA, SIZE, 12.0);
    assert_eq!(y, 1030.0 - 12.0 - 440.0);
    // 水平居中会越过右边距，因此被夹回工作区内。
    assert_eq!(x, 1920.0 - 340.0 - 12.0);
}

#[test]
fn anchor_near_the_top_edge_opens_the_widget_below_the_icon() {
    let anchor = Anchor {
        x: 900.0,
        y: 4.0,
        width: 24.0,
        height: 24.0,
    };
    let (x, y) = place_widget(Some(anchor), WORK_AREA, SIZE, 12.0);
    assert_eq!(y, 4.0 + 24.0 + 12.0);
    assert_eq!(x, 900.0 + 12.0 - 170.0);
}

#[test]
fn without_an_anchor_the_widget_sits_in_the_bottom_right_corner() {
    let (x, y) = place_widget(None, WORK_AREA, SIZE, 12.0);
    assert_eq!((x, y), (1920.0 - 340.0 - 12.0, 1040.0 - 440.0 - 12.0));
}

#[test]
fn secondary_monitor_offsets_are_respected() {
    let bounds = Bounds {
        x: -1920.0,
        y: 0.0,
        width: 1920.0,
        height: 1080.0,
    };
    let (x, y) = place_widget(None, bounds, SIZE, 12.0);
    assert_eq!(
        (x, y),
        (-1920.0 + 1920.0 - 340.0 - 12.0, 1080.0 - 440.0 - 12.0)
    );
}

#[test]
fn a_work_area_smaller_than_the_widget_falls_back_to_the_margin_corner() {
    let bounds = Bounds {
        x: 0.0,
        y: 0.0,
        width: 300.0,
        height: 300.0,
    };
    let (x, y) = place_widget(None, bounds, SIZE, 12.0);
    assert_eq!((x, y), (12.0, 12.0));
}

#[test]
fn tray_text_carries_cost_and_effective_tokens() {
    let (tooltip, title) = tray_status_text(Some(1_234_567), Some(12.345));
    assert_eq!(
        tooltip,
        "TokenLedger · 今日预估费用 ≈$12.35 · 1.23M 有效 Token · 悬停或单击查看挂件"
    );
    assert_eq!(title, "≈$12.35");
    assert_eq!(
        tray_status_text(Some(950), Some(0.0)).0,
        "TokenLedger · 今日预估费用 ≈$0.00 · 950 有效 Token · 悬停或单击查看挂件"
    );
    assert_eq!(format_tokens(Some(45_600)), "45.6K");
}

#[test]
fn tray_tooltip_adds_the_tightest_quota_and_title_follows_the_metric() {
    let quota = TightestQuota {
        remaining: 37,
        source: "Claude".to_string(),
        window: "5 小时额度".to_string(),
    };
    let (tooltip, title) = tray_status_text(Some(1_234_567), Some(12.345));
    assert_eq!(
            tray_tooltip(&tooltip, Some(&quota)),
            "TokenLedger · 今日预估费用 ≈$12.35 · 1.23M 有效 Token · 最紧额度 Claude 5 小时额度 可用 37% · 悬停或单击查看挂件"
        );
    assert_eq!(tray_tooltip(&tooltip, None), tooltip);
    assert_eq!(tray_title("cost", &title, Some(&quota)), "≈$12.35");
    assert_eq!(tray_title("quota", &title, Some(&quota)), "37%");
    // 读不到额度不写 0%（GLB-01）。
    assert_eq!(tray_title("quota", &title, None), "额度 —");
}

#[test]
fn panel_layout_has_its_own_height_and_the_popover_adds_the_bar() {
    assert_eq!(
        widget_card_size("desktop", "panel"),
        (WIDGET_CARD_WIDTH, 560.0)
    );
    assert_eq!(
        widget_card_size("popover", "panel"),
        (WIDGET_CARD_WIDTH, 560.0 + WIDGET_TRAY_BAR_EXTRA)
    );
}

#[test]
fn tray_text_says_unavailable_instead_of_zero_when_cost_is_unknown() {
    // T10.154 D67/D68：读不到费用时写「不可得」，不能把未知画成 $0.00。
    let (tooltip, title) = tray_status_text(Some(1_234_567), None);
    assert_eq!(
        tooltip,
        "TokenLedger · 今日预估费用不可得 · 1.23M 有效 Token · 悬停或单击查看挂件"
    );
    assert_eq!(title, "不可得");
    assert!(!tooltip.contains('$'));
    assert!(!tooltip.contains("成本"));
}

#[test]
fn tray_text_follows_the_dashboard_amount_and_token_formats() {
    // T10.186 评审 P3-3：托盘金额没有千分位、微小正数写成 ≈$0.00、1.005 比看板少一分；
    // Rust 的 format_tokens 把 999,999 写成 1000.0K。现在与看板逐字相同。
    let (tooltip, title) = tray_status_text(Some(999_999), Some(1234.5));
    assert_eq!(
        tooltip,
        "TokenLedger · 今日预估费用 ≈$1,234.50 · 1.00M 有效 Token · 悬停或单击查看挂件"
    );
    assert_eq!(title, "≈$1,234.50");
    let (tooltip, title) = tray_status_text(Some(1_000_000_000), Some(0.004));
    assert_eq!(
        tooltip,
        "TokenLedger · 今日预估费用 <$0.01 · 1.00B 有效 Token · 悬停或单击查看挂件"
    );
    assert_eq!(title, "<$0.01");
    assert_eq!(tray_status_text(Some(7), Some(1.005)).1, "≈$1.01");
    // 读不到 Token 写「—」，不写 0（GLB-01）。
    assert_eq!(
        tray_status_text(None, Some(0.0)).0,
        "TokenLedger · 今日预估费用 ≈$0.00 · — 有效 Token · 悬停或单击查看挂件"
    );
}

#[test]
fn format_unit_magnitude_rounds_the_decimal_value_and_breaks_exact_ties_upward() {
    // T10.204：按显示值（十进制）四舍五入、半数远离 0，不复刻 JS `toFixed` 的二进制舍入。
    assert_eq!(format_unit_magnitude(1_150, 1_000, 1), "1.2");
    assert_eq!(format_unit_magnitude(1_005_000, 1_000_000, 2), "1.01");
    assert_eq!(format_unit_magnitude(1_250, 1_000, 1), "1.3");
    assert_eq!(format_unit_magnitude(1_125_000, 1_000_000, 2), "1.13");
    assert_eq!(format_unit_magnitude(0, 1_000, 2), "0.00");
    assert_eq!(
        format_unit_magnitude(999_995_000_000, 1_000_000_000, 2),
        "1000.00"
    );
}

/// 金额与 Token 的黄金用例与 `src/utils/format.test.ts` 共用（T10.191）：同一输入，两端必须写出同一串。
const USD_FORMAT_CASES: &str = include_str!("../../fixtures/estimated-usd-format-v1/cases.json");
const TOKEN_FORMAT_CASES: &str = include_str!("../../fixtures/token-format-v1/cases.json");

#[derive(serde::Deserialize)]
struct GoldenCases<T> {
    cases: Vec<GoldenCase<T>>,
}

#[derive(serde::Deserialize)]
struct GoldenCase<T> {
    input: Option<T>,
    expected: String,
}

fn golden_cases<T: serde::de::DeserializeOwned>(json: &str) -> Vec<GoldenCase<T>> {
    serde_json::from_str::<GoldenCases<T>>(json)
        .expect("黄金用例是合法 JSON")
        .cases
}

#[test]
fn estimated_usd_matches_the_shared_golden_cases() {
    let cases = golden_cases::<String>(USD_FORMAT_CASES);
    assert!(cases.len() >= 20, "金额黄金用例只剩 {} 条", cases.len());
    let mismatches: Vec<String> = cases
        .iter()
        .filter_map(|case| {
            // 输入写成十进制字符串，交给 Rust 自己的正确舍入解析（NaN、Infinity、-0 也能写）。
            let value = case.input.as_deref().map(|raw| {
                raw.parse::<f64>()
                    .unwrap_or_else(|_| panic!("不是数字：{raw}"))
            });
            let actual = format_estimated_usd(value);
            (actual != case.expected)
                .then(|| format!("{:?} → {actual}，期望 {}", case.input, case.expected))
        })
        .collect();
    assert!(mismatches.is_empty(), "与前端不一致：{mismatches:#?}");
}

#[test]
fn tokens_match_the_shared_golden_cases() {
    let cases = golden_cases::<i64>(TOKEN_FORMAT_CASES);
    assert!(cases.len() >= 20, "Token 黄金用例只剩 {} 条", cases.len());
    let mismatches: Vec<String> = cases
        .iter()
        .filter_map(|case| {
            let actual = format_tokens(case.input);
            (actual != case.expected)
                .then(|| format!("{:?} → {actual}，期望 {}", case.input, case.expected))
        })
        .collect();
    assert!(mismatches.is_empty(), "与前端不一致：{mismatches:#?}");
}

#[test]
fn popover_only_hides_when_unpinned_and_nothing_is_hovered() {
    assert!(popover_should_hide(false, false, false));
    assert!(!popover_should_hide(true, false, false));
    assert!(!popover_should_hide(false, true, false));
    assert!(!popover_should_hide(false, false, true));
    assert!(!popover_should_hide(true, true, true));
}

#[test]
fn hover_show_needs_the_pointer_to_still_be_on_the_tray_icon() {
    // 只有指针还停在图标上、且挂件当前不可见时才弹出。
    assert!(popover_should_show(true, false));
    // 已经显示：从挂件滑回图标不该重新定位窗口。
    assert!(!popover_should_show(true, true));
    // 计时到点前指针已经划走：这次弹出作废。
    assert!(!popover_should_show(false, false));
}

#[test]
fn queued_hover_show_cannot_borrow_a_new_pointer_session() {
    let state = WidgetPopoverState::new();
    state.set_tray_hovered(true);
    let queued = state.begin_show();
    assert!(state.should_show_generation(queued, false));
    // 旧计时已经排入主线程；其间离开再进入，不能借新悬停状态提前弹出。
    state.set_tray_hovered(false);
    state.cancel_pending_show();
    state.set_tray_hovered(true);
    let current = state.begin_show();
    assert!(!state.should_show_generation(queued, false));
    assert!(state.should_show_generation(current, false));
    assert!(!state.should_show_generation(current, true));
}

#[test]
fn passing_over_the_tray_icon_cancels_the_pending_show() {
    let state = WidgetPopoverState::new();
    state.set_tray_hovered(true);
    let generation = state.begin_show();
    assert!(state.owns_show(generation));
    // 鼠标只是路过：停留计时还没到点就离开了。
    state.set_tray_hovered(false);
    state.cancel_pending_show();
    assert!(!state.owns_show(generation));
    // 再次进入产生新的 generation，旧计时线程醒来时不再拥有弹出权。
    state.set_tray_hovered(true);
    let next = state.begin_show();
    assert_ne!(generation, next);
    assert!(state.owns_show(next));
    // 显式关闭（含托盘双击、Escape）同样作废待弹出。
    release_pin(&state);
    assert!(!state.owns_show(next));
}

#[test]
fn popover_state_generations_cancel_stale_hides() {
    let state = WidgetPopoverState::new();
    assert!(!state.is_pinned());
    state.set_tray_hovered(true);
    assert!(!state.should_hide());
    state.set_tray_hovered(false);
    assert!(state.should_hide());
    let generation = state.begin_hide();
    assert!(state.owns_hide(generation));
    // 指针在超时前回到挂件：这次隐藏作废。
    state.set_widget_hovered(true);
    state.cancel_pending_hide();
    assert!(!state.owns_hide(generation));
    assert!(!state.should_hide());
    // 钉住后即使指针全部离开也不隐藏；解除钉住恢复默认。
    state.set_widget_hovered(false);
    state.set_pinned(true);
    assert!(!state.should_hide());
    release_pin(&state);
    assert!(state.should_hide());
}

#[test]
fn dismiss_clears_pointer_session_before_next_hover() {
    let state = WidgetPopoverState::new();
    state.set_pinned(true);
    state.set_widget_hovered(true);
    state.set_tray_hovered(true);
    let generation = state.begin_hide();
    release_pin(&state);
    assert!(state.should_hide());
    assert!(!state.owns_hide(generation));
    state.set_tray_hovered(true);
    assert!(!state.should_hide());
    state.set_tray_hovered(false);
    assert!(state.should_hide());
}

#[test]
fn desktop_widget_position_is_restored_only_while_still_on_screen() {
    let saved = Some((1200.0, 500.0));
    assert_eq!(
        restore_desktop_position(saved, WORK_AREA, SIZE, 12.0),
        (1200.0, 500.0)
    );
    // 显示器拔掉后旧坐标落在工作区外：回到右下角。
    assert_eq!(
        restore_desktop_position(Some((4000.0, 500.0)), WORK_AREA, SIZE, 12.0),
        (1920.0 - 340.0 - 12.0, 1040.0 - 440.0 - 12.0)
    );
    assert_eq!(
        restore_desktop_position(None, WORK_AREA, SIZE, 12.0),
        (1920.0 - 340.0 - 12.0, 1040.0 - 440.0 - 12.0)
    );
    // 只露出一半以上仍算在屏内（用户故意贴边）。
    assert_eq!(
        restore_desktop_position(Some((-160.0, 500.0)), WORK_AREA, SIZE, 12.0),
        (-160.0, 500.0)
    );
}

#[test]
fn desktop_monitor_probe_keeps_saved_physical_coordinates_at_mixed_dpi_seam() {
    // 左屏 150%、右屏 100%，接缝 x=1920；逻辑宽 364 若直接
    // 当作物理宽探测 1882，会留在左屏；正确物理中心是 1973。
    let probe = desktop_monitor_probe(Some((1700.0, 500.0)), (364.0, 388.0), 1.5).unwrap();
    assert_eq!((probe.x, probe.y), (1973.0, 791.0));
    assert_eq!((probe.width, probe.height), (0.0, 0.0));
    assert!(desktop_monitor_probe(None, (364.0, 388.0), 1.5).is_none());
}

#[test]
fn desktop_widget_close_during_exit_is_not_a_removal() {
    let state = DesktopWidgetState::new();
    assert!(!state.is_exiting());
    state.mark_exiting();
    assert!(state.is_exiting());
}

#[test]
fn summary_numbers_tolerate_missing_fields() {
    // 缺字段是读不到，不当成 0（GLB-01）：托盘写「—」与「不可得」。
    assert_eq!(summary_numbers(&serde_json::json!({})), (None, None));
    assert_eq!(
        summary_numbers(&serde_json::json!({ "summary": { "totalTokens": 42, "totalCost": 1.5 } })),
        (Some(42), Some(1.5))
    );
    assert_eq!(
        summary_numbers(&serde_json::json!({ "summary": { "totalTokens": "42" } })),
        (None, None)
    );
}

#[test]
fn summary_numbers_keep_unreadable_cost_unknown_instead_of_zero() {
    let with_cost = |cost: Value| {
        summary_numbers(&serde_json::json!({ "summary": { "totalTokens": 7, "totalCost": cost } }))
    };
    // serde_json 把 NaN/∞ 写成 null；负数和字符串同样不是可验证的费用。
    assert_eq!(with_cost(serde_json::json!(f64::NAN)), (Some(7), None));
    assert_eq!(with_cost(Value::Null), (Some(7), None));
    assert_eq!(with_cost(serde_json::json!(-1.0)), (Some(7), None));
    assert_eq!(with_cost(serde_json::json!("1.5")), (Some(7), None));
    // 真 0 仍是已知的 0，-0.0 也按 0 写，不会出现「≈$-0.00」。
    assert_eq!(with_cost(serde_json::json!(0.0)), (Some(7), Some(0.0)));
    let (_, negative_zero) = with_cost(serde_json::json!(-0.0));
    assert_eq!(tray_status_text(Some(7), negative_zero).1, "≈$0.00");
}

#[test]
fn widget_card_size_matches_cardmodel_ts_widget_card_size() {
    // 抄自 src/components/widget/cardModel.ts 的 DESKTOP_HEIGHTS / TRAY_BAR_EXTRA /
    // WIDGET_CARD_WIDTH（T10.192，方案 §6.4）。两边各自维护，不是自动跨语言比对；
    // 改任何一边先看另一边是否也要改（本任务日志的开放点也记了这件事）。
    let cases: [(&str, &str, (f64, f64)); 10] = [
        ("desktop", "usage", (364.0, 388.0)),
        ("desktop", "combo", (364.0, 172.0)),
        ("desktop", "quota", (364.0, 272.0)),
        ("desktop", "compact", (364.0, 104.0)),
        ("desktop", "routing", (364.0, 300.0)),
        ("popover", "usage", (364.0, 414.0)),
        ("popover", "combo", (364.0, 198.0)),
        ("popover", "quota", (364.0, 298.0)),
        ("popover", "compact", (364.0, 130.0)),
        ("popover", "routing", (364.0, 326.0)),
    ];
    for (surface, layout, expected) in cases {
        assert_eq!(
            widget_card_size(surface, layout),
            expected,
            "{surface}/{layout}"
        );
    }
    // 闭合集合以外的板式回落默认板式，和前端 sanitize_enum 一样，不 panic、不给零尺寸。
    assert_eq!(widget_card_size("desktop", "unknown"), (364.0, 388.0));
}

const SECONDARY_MONITOR: Bounds = Bounds {
    x: -1920.0,
    y: 40.0,
    width: 1920.0,
    height: 1080.0,
};

#[test]
fn shrinking_near_the_bottom_right_edge_keeps_that_corner_fixed() {
    // 窗口贴在工作区右下角；改成更小的板式时右边和下边应该保持贴边不动，
    // 只有左边和上边随之内收。
    let old_rect = (1920.0 - 340.0 - 12.0, 1040.0 - 440.0 - 12.0, 340.0, 440.0);
    let (x, y) = resize_anchored_to_nearest_corner(old_rect, (364.0, 104.0), WORK_AREA, 12.0);
    assert_eq!(x, old_rect.0 + old_rect.2 - 364.0);
    assert_eq!(y, old_rect.1 + old_rect.3 - 104.0);
}

#[test]
fn growing_near_the_top_left_edge_keeps_that_corner_fixed() {
    // 窗口贴在工作区左上角；改成更大的板式时左边和上边不动，右边和下边向外长。
    let old_rect = (12.0, 12.0, 340.0, 104.0);
    let (x, y) = resize_anchored_to_nearest_corner(old_rect, (364.0, 388.0), WORK_AREA, 12.0);
    assert_eq!((x, y), (12.0, 12.0));
}

#[test]
fn a_secondary_monitor_anchors_relative_to_its_own_bounds() {
    // 副屏原点是负数；贴在它自己右下角的窗口改板式后仍要贴在这块屏幕的右下角，
    // 不能被当成贴在主屏（原点 0,0）的右下角。
    let old_rect = (
        SECONDARY_MONITOR.x + SECONDARY_MONITOR.width - 340.0 - 12.0,
        SECONDARY_MONITOR.y + SECONDARY_MONITOR.height - 440.0 - 12.0,
        340.0,
        440.0,
    );
    let (x, y) =
        resize_anchored_to_nearest_corner(old_rect, (364.0, 172.0), SECONDARY_MONITOR, 12.0);
    assert_eq!(x, old_rect.0 + old_rect.2 - 364.0);
    assert_eq!(y, old_rect.1 + old_rect.3 - 172.0);
    assert!(x >= SECONDARY_MONITOR.x + 12.0);
}

#[test]
fn the_window_never_grows_past_the_work_area() {
    // 1366×768 屏、150% 缩放、任务栏 72 物理像素：工作区 1366×696 物理像素，
    // 「托盘面板」要 586×1.5 = 879 高，截到工作区减两侧边距。
    let bounds = Bounds {
        x: 0.0,
        y: 0.0,
        width: 1366.0,
        height: 696.0,
    };
    let panel = widget_card_size("popover", "panel");
    let (width, height) = fit_size_to_work_area((panel.0 * 1.5, panel.1 * 1.5), bounds, 18.0);
    assert_eq!(width, panel.0 * 1.5);
    assert_eq!(height, 696.0 - 36.0);
    // 放得下时尺寸不变。
    let small = fit_size_to_work_area((300.0, 200.0), bounds, 12.0);
    assert_eq!(small, (300.0, 200.0));
}

#[test]
fn a_size_larger_than_the_work_area_still_clamps_inside_it() {
    // 工作区比新尺寸还小：贴住的角会被夹回工作区内，不会有一半探出屏幕。
    let tiny_area = Bounds {
        x: 0.0,
        y: 0.0,
        width: 300.0,
        height: 300.0,
    };
    let old_rect = (12.0, 12.0, 288.0 - 12.0, 288.0 - 12.0);
    let (x, y) = resize_anchored_to_nearest_corner(old_rect, (364.0, 388.0), tiny_area, 12.0);
    assert_eq!((x, y), (12.0, 12.0));
}

#[test]
fn closing_the_widget_only_hides_it() {
    assert!(should_hide_widget_window_on_close("widget"));
    assert!(!should_hide_widget_window_on_close("main"));
    assert!(!should_hide_widget_window_on_close("wallpaper"));
}
