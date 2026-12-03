package com.jeidorf.tokenledger.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class TextLookupTest {
    @Test
    fun mapLookupFillsPositionalPlaceholders() {
        val lookup = MapTextLookup(mapOf(7 to "%1\$s有效 Token %2\$s，更新于%3\$s"))
        assertEquals("本周有效 Token 1.28M，更新于刚刚", lookup.text(7, "本周", "1.28M", "刚刚"))
    }

    @Test
    fun mapLookupCollapsesEscapedPercent() {
        // 资源里写 `%%` 才渲染出一个百分号（ADR-ARCH-290），这条钉子防止替身把 `%%` 原样吐出来。
        val lookup = MapTextLookup(mapOf(9 to "额度未同步 · 不代表 0%%"))
        assertEquals("额度未同步 · 不代表 0%", lookup.text(9))
    }

    @Test
    fun mapLookupFailsLoudlyOnMissingId() {
        val lookup = MapTextLookup(emptyMap())
        assertThrows(IllegalArgumentException::class.java) { lookup.text(42) }
    }

    @Test
    fun noArgumentTemplateIgnoresExtraArgs() {
        val lookup = MapTextLookup(mapOf(3 to "已完成"))
        assertEquals("已完成", lookup.text(3))
    }
}

/** 范围标签的测试替身（ADR-ARCH-302）：JVM 里拿不到真 `Resources`，句子显式写在这里。 */
internal fun rangeFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.range_today to "今日",
        R.string.range_week to "本周",
        R.string.range_month to "本月",
        R.string.range_year to "今年",
        R.string.range_all to "总计",
        R.string.range_custom to "自定义",
        R.string.range_custom_span to "%1\$s 至 %2\$s"
    )
)

/** 挂件读屏与额度文案的测试替身（ADR-ARCH-302）；句式与 `values/strings.xml` 保持一致。 */
internal fun widgetFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.widget_range_today to "今日",
        R.string.widget_range_week to "本周",
        R.string.widget_range_month to "本月",
        R.string.widget_available_value to "可用 %1\$s",
        R.string.widget_unavailable to "不可用",
        R.string.widget_stale_value to "历史 %1\$s",
        R.string.ambient_quota_history to "历史数据",
        R.string.ambient_quota_label to "额度",
        R.string.widget_usage_description to "%1\$s有效 Token %2\$s，预估费用 %3\$s，更新于%4\$s",
        R.string.widget_quota_unsynced_short to "额度未同步",
        R.string.widget_usage_unsynced_short to "用量未同步",
        R.string.widget_pinned_source_missing to "所选来源暂时读不到",
        R.string.widget_a11y_need_login to "TokenLedger，需要登录",
        R.string.widget_a11y_no_data to "TokenLedger，暂无数据",
        R.string.widget_a11y_provider_clause to "%1\$s，%2\$s",
        R.string.widget_a11y_clause_separator to "；",
        R.string.widget_hidden_sources to "+%1\$d 来源"
    )
)

/** 隐藏费用开关三句的测试替身（ADR-ARCH-305）。 */
internal fun costMaskFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.cost_mask_hidden_hint to "预估费用已隐藏，双击显示",
        R.string.cost_mask_shown_hint to "预估费用已显示，双击隐藏",
        R.string.cost_mask_state_hidden to "已隐藏",
        R.string.cost_mask_state_shown to "已显示",
        R.string.cost_mask_show_action to "显示预估费用",
        R.string.cost_mask_hide_action to "隐藏预估费用"
    )
)

/** 分享海报标题的测试替身（ADR-ARCH-306）。 */
internal fun shareFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.share_title_today to "我的 AI 协作日报",
        R.string.share_title_week to "我的 AI 协作周报",
        R.string.share_title_month to "我的 AI 协作月报",
        R.string.share_title_year to "我的 AI 协作年报",
        R.string.share_title_all to "AI 协作里程碑",
        R.string.share_title_custom to "我的 AI 协作复盘",
        R.string.share_date_cn to "%1\$d年%2\$d月%3\$d日",
        R.string.share_period_unknown_today to "来源日期不可得",
        R.string.share_period_unknown_week to "本周 · 来源截止不可得",
        R.string.share_period_unknown_month to "本月 · 来源截止不可得",
        R.string.share_period_unknown_year to "今年 · 来源截止不可得",
        R.string.share_period_unknown_all to "累计 · 来源截止不可得",
        R.string.share_period_unknown_custom to "自定义区间 · 来源截止不可得",
        R.string.share_period_week_span to "%1\$d月%2\$d日—%3\$d月%4\$d日",
        R.string.share_period_until_date to "截至 %1\$s",
        R.string.share_period_month_span to "%1\$d年%2\$d月 · 截至%3\$d日",
        R.string.share_period_month to "%1\$d年%2\$d月",
        R.string.share_period_year to "%1\$d年 · 截至%2\$d月%3\$d日",
        R.string.share_period_all to "累计至 %1\$s",
        R.string.share_period_custom_span to "%1\$d年%2\$d月%3\$d日—%4\$d年%5\$d月%6\$d日"
    )
)
