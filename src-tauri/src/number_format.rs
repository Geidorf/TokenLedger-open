//! 给人看的 Token、次数与预估费用写法（DESIGN §4.4）。托盘、菜单栏标题、壁纸、命令行与 MCP
//! 的文字共用，与前端、Android 对同一份黄金用例。

use crate::language::Text;

/// 读不到费用时的写法，与前端 `COST_UNAVAILABLE`（`src/utils/format.ts`）同字。
pub(crate) const COST_UNAVAILABLE: Text = Text::new("不可得", "Unavailable");

/// Token 量级缩写，与前端 `formatTokens`（`src/utils/format.ts`，DESIGN §4.4）逐字相同，两端共用
/// `fixtures/token-format-v1/cases.json`（T10.191）：不足 1,000 写整数；K 保留 1 位小数，M、B 保留
/// 2 位，按绝对值选单位、负数再加 `-`；舍入后达到 1000 就进位到下一单位（999,999 写 `1.00M`，
/// 不写 `1000.0K`），B 是最高单位；读不到写「—」，不写 0（GLB-01）。小数位按显示值（十进制）
/// 四舍五入、半数远离 0（T10.204）：输入本来就是整数 Token 数，全程用 i128 整数运算求商与余数，
/// 不经过浮点数，因此 1,150 → `1.2K`，不是二进制精确值舍入误写的 `1.1K`。
pub(crate) fn format_tokens(value: Option<i64>) -> String {
    const UNITS: [(i128, u32, &str); 3] = [
        (1_000, 1, "K"),
        (1_000_000, 2, "M"),
        (1_000_000_000, 2, "B"),
    ];
    let Some(value) = value else {
        return "—".to_string();
    };
    let magnitude = i128::from(value.unsigned_abs());
    if magnitude < 1_000 {
        return value.to_string();
    }
    let mut unit = if magnitude >= 1_000_000_000 {
        2
    } else if magnitude >= 1_000_000 {
        1
    } else {
        0
    };
    let mut text = format_unit_magnitude(magnitude, UNITS[unit].0, UNITS[unit].1);
    if unit + 1 < UNITS.len() && text.parse::<f64>().is_ok_and(|shown| shown >= 1_000.0) {
        unit += 1;
        text = format_unit_magnitude(magnitude, UNITS[unit].0, UNITS[unit].1);
    }
    let sign = if value < 0 { "-" } else { "" };
    format!("{sign}{text}{}", UNITS[unit].2)
}

/// 次数：整数带千分位，与前端 `formatNum` 相同；读不到写「—」。
pub(crate) fn format_count(value: Option<i64>) -> String {
    let Some(value) = value else {
        return "—".to_string();
    };
    let sign = if value < 0 { "-" } else { "" };
    let digits = value.unsigned_abs().to_string();
    format!("{sign}{}", group_thousands(digits.as_bytes()))
}

/// 图表刻度，与前端 `formatAxisTokens` 同一套单位与进位，去掉末尾的 0：`1.5M`、`2B`（不写 `2000M`）。
pub(crate) fn format_axis_tokens(value: i64) -> String {
    let text = format_tokens(Some(value));
    let number = text.trim_end_matches(['K', 'M', 'B']);
    if !number.contains('.') {
        return text;
    }
    let trimmed = number.trim_end_matches('0').trim_end_matches('.');
    format!("{trimmed}{}", &text[number.len()..])
}

/// `magnitude / base` 舍入到 `digits` 位小数、按十进制半数远离 0（T10.204，取代原先复刻 JS
/// `toFixed` 二进制舍入的 `js_to_fixed`）：整数乘以 `10^digits` 后做整数除法取商与余数，余数的
/// 两倍达到 `base` 就进一——不经过浮点数，因此不会遇到 1,150 / 1,000 = 1.15 这类十进制小数在
/// 二进制下无法精确表示、导致 `{:.1}` 误舍成 1.1 的问题。
fn format_unit_magnitude(magnitude: i128, base: i128, digits: u32) -> String {
    let scale = 10_i128.pow(digits);
    let scaled_numerator = magnitude * scale;
    let whole = scaled_numerator / base;
    let remainder = scaled_numerator - whole * base;
    let scaled = if remainder * 2 >= base {
        whole + 1
    } else {
        whole
    };
    let digits = digits as usize;
    let text = format!("{scaled:0width$}", width = digits + 1);
    let split = text.len() - digits;
    format!("{}.{}", &text[..split], &text[split..])
}

/// 汇总级预估费用（T10.154 §4.1），与前端 `formatEstimatedUsd(value, 'summary')` 逐字相同，两端共用
/// `fixtures/estimated-usd-format-v1/cases.json`（T10.191）：`≈$` + 千分位 + 两位小数；
/// 0 < v < 0.01 写 `<$0.01`；已知 0（含 -0）写 `≈$0.00`；读不到、非有限或为负写「不可得」（GLB-01）。
///
/// 舍入对齐看板的 `Intl.NumberFormat`：先取 f64 的最短往返十进制串（Rust 的 `{}` 与 JS 的
/// `Number#toString` 给出同一组数字），再按第三位小数四舍五入（半数远离 0）。所以 1.005 写 `≈$1.01`；
/// 按二进制精确值舍入的 `{:.2}` 会写成 `≈$1.00`（1.005 实际存成 1.00499…）。
pub(crate) fn format_estimated_usd(value: Option<f64>) -> String {
    let Some(value) = value.filter(|value| value.is_finite() && *value >= 0.0) else {
        return COST_UNAVAILABLE.to_string();
    };
    if value == 0.0 {
        return "≈$0.00".to_string();
    }
    if value < 0.01 {
        return "<$0.01".to_string();
    }
    // `{}` 不用科学计数：1e21 也写成 22 位整数。
    let shortest = value.to_string();
    let (whole, fraction) = shortest.split_once('.').unwrap_or((shortest.as_str(), ""));
    let digit = |index: usize| {
        fraction
            .as_bytes()
            .get(index)
            .map_or(0, |byte| u32::from(byte - b'0'))
    };
    let mut cents = digit(0) * 10 + digit(1) + u32::from(digit(2) >= 5);
    let mut whole = whole.as_bytes().to_vec();
    if cents == 100 {
        cents = 0;
        increment_decimal_digits(&mut whole);
    }
    format!("≈${}.{cents:02}", group_thousands(&whole))
}

/// 给 ASCII 十进制整数串加一（999 → 1000）。
fn increment_decimal_digits(digits: &mut Vec<u8>) {
    for digit in digits.iter_mut().rev() {
        if *digit == b'9' {
            *digit = b'0';
        } else {
            *digit += 1;
            return;
        }
    }
    digits.insert(0, b'1');
}

/// 每三位加一个逗号（1234567 → 1,234,567），与 `Intl.NumberFormat('en-US')` 的千分位相同。
fn group_thousands(digits: &[u8]) -> String {
    let mut grouped = String::with_capacity(digits.len() + digits.len() / 3);
    for (index, digit) in digits.iter().enumerate() {
        if index > 0 && (digits.len() - index).is_multiple_of(3) {
            grouped.push(',');
        }
        grouped.push(char::from(*digit));
    }
    grouped
}

#[cfg(test)]
mod tests {
    use super::*;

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
    const USD_FORMAT_CASES: &str =
        include_str!("../../fixtures/estimated-usd-format-v1/cases.json");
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
    fn counts_are_grouped_like_the_dashboard() {
        assert_eq!(format_count(Some(999)), "999");
        assert_eq!(format_count(Some(1_234_567)), "1,234,567");
        assert_eq!(format_count(Some(-1_000)), "-1,000");
        assert_eq!(format_count(None), "—");
    }

    #[test]
    fn axis_ticks_match_the_dashboard_ladder() {
        for (value, expected) in [
            (0, "0"),
            (100, "100"),
            (800_000, "800K"),
            (999_950, "1M"),
            (1_500_000, "1.5M"),
            (100_000_000, "100M"),
            (2_000_000_000, "2B"),
            (8_000_000_000, "8B"),
        ] {
            assert_eq!(format_axis_tokens(value), expected);
        }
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
}
