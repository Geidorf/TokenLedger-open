package com.jeidorf.tokenledger.mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.w3c.dom.Element
import javax.xml.parsers.DocumentBuilderFactory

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
    fun resourceTextsKeepTheSpacesThatQuotesProtect() {
        assertEquals("最近：", resourceTexts().text(R.string.routing_footer_recent_prefix))
        assertEquals("Recent: ", resourceTexts("values-en").text(R.string.routing_footer_recent_prefix))
    }

    @Test
    fun countPicksTheSingularOnlyInALanguageThatHasOne() {
        val english = resourceTexts("values-en")
        assertEquals("1 record", english.count(R.plurals.detail_record_count, 1, "1"))
        assertEquals("0 records", english.count(R.plurals.detail_record_count, 0, "0"))
        assertEquals("2,048 records", english.count(R.plurals.detail_record_count, 2048, "2,048"))
        assertEquals("1 条记录", resourceTexts().count(R.plurals.detail_record_count, 1, "1"))
    }

    @Test
    fun longCountsFitTheQuantityThatPicksASentence() {
        assertEquals(listOf(0, 0, 1, Int.MAX_VALUE), listOf(-3L, 0L, 1L, Long.MAX_VALUE).map(::pluralQuantity))
    }

    @Test
    fun noArgumentTemplateIgnoresExtraArgs() {
        val lookup = MapTextLookup(mapOf(3 to "已完成"))
        assertEquals("已完成", lookup.text(3))
    }
}

/**
 * 直接读 `res/` 里的句子：一句话要由好几条资源拼成，或要看英文说成什么样时用它，不在测试里再抄一份。
 * [dir] 是 `values`（中文）或 `values-en`。
 */
internal fun resourceTexts(dir: String = "values"): TextLookup {
    val files = listOf("strings.xml", "wallpaper_strings.xml").map { file ->
        DocumentBuilderFactory.newInstance().newDocumentBuilder()
            .parse(sharedFixture("apps/android/app/src/main/res/$dir/$file").byteInputStream()).documentElement
    }
    val stringIds = resourceIds(R.string::class.java)
    val pluralIds = resourceIds(R.plurals::class.java)
    val strings = files.flatMap { it.elements("string") }
        .associate { stringIds.getValue(it.getAttribute("name")) to resourceText(it.textContent) }
    fun quantity(name: String) = files.flatMap { it.elements("plurals") }.flatMap { plural ->
        plural.elements("item").filter { it.getAttribute("quantity") == name }
            .map { pluralIds.getValue(plural.getAttribute("name")) to resourceText(it.textContent) }
    }.toMap()
    return MapTextLookup(strings + quantity("other"), singular = quantity("one"))
}

private fun resourceIds(type: Class<*>): Map<String, Int> =
    type.fields.filter { it.type == Int::class.javaPrimitiveType }.associate { it.name to it.getInt(null) }

private fun Element.elements(tag: String): List<Element> =
    getElementsByTagName(tag).let { nodes -> (0 until nodes.length).map { nodes.item(it) as Element } }

/** 与 aapt2 一样：首尾的空白去掉，整句用双引号包着的才留。 */
private fun resourceText(raw: String): String {
    val text = raw.trim()
    val kept = if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) text.substring(1, text.length - 1) else text
    return kept.replace("\\n", "\n").replace("\\'", "'").replace("\\\"", "\"")
}

/** 范围标签的测试替身（ADR-ARCH-302）：JVM 里拿不到真 `Resources`，句子显式写在这里。 */
internal fun rangeFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.list_name_separator to "、",
        R.string.range_today to "今日",
        R.string.range_week to "本周",
        R.string.range_month to "本月",
        R.string.range_year to "今年",
        R.string.range_all to "总计",
        R.string.range_custom to "自定义",
        R.string.range_custom_span to "%1\$s 至 %2\$s",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
        R.string.nav_all_devices to "全部设备",
        R.string.audit_filter_machines to "设备：%1\$s",
        R.string.audit_filter_tools to "工具：%1\$s",
        R.string.audit_filter_models to "模型：%1\$s",
        R.string.audit_filter_search to "搜索：%1\$s",
        R.string.audit_source_structure to "%1\$s：预估费用占比 %2\$s%%，有效 Token 占比 %3\$s%%",
        R.string.trend_scrub_tokens to "有效 Token %1\$s",
        R.string.quota_severity_healthy to "额度充足",
        R.string.quota_severity_warning to "额度偏紧",
        R.string.quota_severity_critical to "额度告急",
        R.string.quota_available_a11y to "可用 %1\$d%%（%2\$s）",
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
        R.string.widget_range_effective_tokens to "%1\$s有效 Token",
        R.string.widget_dated_effective_tokens to "%1\$s 有效 Token",
        R.string.widget_usage_until to "截至 %1\$s",
        R.string.widget_usage_description to "%1\$s %2\$s，预估费用 %3\$s，更新于%4\$s",
        R.string.widget_quota_unsynced_short to "额度未同步",
        R.string.widget_quota_unsynced_a11y to "额度尚未同步",
        R.string.widget_usage_unsynced_short to "用量未同步",
        R.string.widget_pinned_source_missing to "所选来源暂时读不到",
        R.string.widget_a11y_need_login to "TokenLedger，需要登录",
        R.string.widget_a11y_no_data to "TokenLedger，暂无数据",
        R.string.widget_a11y_provider_clause to "%1\$s，%2\$s",
        R.string.widget_a11y_clause_separator to "；",
        R.plurals.widget_hidden_sources to "+%1\$d 来源",
        // ADR-ARCH-340：状态词、额度周期句与 provider 整句读屏（providerAccessibilityDescription 用）。
        R.string.widget_status_ok to "可用",
        R.string.widget_status_stale to "历史数据",
        R.string.widget_status_auth_required to "需授权",
        R.string.widget_status_unsupported to "不支持",
        R.string.widget_quota_period to "额度周期",
        R.string.widget_provider_a11y to "%1\$s，%2\$s，%3\$s，%4\$s，%5\$s，更新于%6\$s",
        R.string.widget_provider_available_a11y to "%1\$s可用",
        R.string.widget_reset_unavailable to "重置时间不可用",
        R.string.widget_updated_at to "更新于 %1\$s",
        R.plurals.widget_extra_sources to "；+%1\$d 来源",
        R.string.widget_countdown_days_hours to "%1\$d天%2\$dh 后重置",
        R.string.widget_countdown_hours_minutes to "%1\$dh%2\$dm 后重置",
        R.string.widget_countdown_minutes to "%1\$dm 后重置",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
        R.string.widget_freshness_unknown to "时间未知",
        R.string.widget_hidden_not_shown to "；%1\$s未在卡片上显示",
        R.string.widget_locked_mode to "当前卡片固定为「%1\$s」。",
        R.string.widget_label to "TokenLedger 额度",
        R.string.routing_live_status_reading to "正在读取…",
        R.string.routing_live_empty_reading to "正在读取实时路由",
        R.string.routing_live_status_unsynced to "未同步",
        R.string.routing_live_empty_unsynced to "在电脑端「桌面挂件 › 手机动态壁纸」打开同步后显示",
        R.string.routing_live_status_not_deployed to "未部署",
        R.string.routing_live_empty_not_deployed to "云端尚未部署实时路由同步",
        R.string.routing_live_status_unauthorized to "需重新登录",
        R.string.routing_live_empty_unauthorized to "登录已过期，打开 TokenLedger 重新登录",
        R.string.routing_live_read_just_now to "刚刚读取",
        R.string.routing_live_read_ago to "%1\$s读取",
        R.string.routing_live_online to "桌面在线 · %1\$s",
        R.string.routing_live_offline to "桌面离线 · %1\$s在线",
        R.string.routing_live_empty_no_requests to "暂无请求",
        R.string.routing_live_row_failed to "%1\$s 失败",
        R.string.routing_live_row_failed_status to "%1\$s 失败 · %2\$s",
        R.string.routing_live_row_done to "%1\$s 已处理",
        R.string.routing_live_row_hop to "%1\$s → %2\$s",
        R.string.routing_live_row_a11y to "%1\$s，%2\$s",
        R.string.routing_live_title to "实时路由",
        R.string.routing_live_open_hint to "双击打开 TokenLedger",
        R.string.routing_live_a11y_signed_out to "实时路由；需要登录；双击打开 TokenLedger",
        R.string.widget_routing_request to "请求",
        R.string.quota_pace_faster to "用得偏快",
        R.string.quota_pace_on_track to "没有超出匀速",
        R.string.quota_pace_a11y_note to "按时间匀速应剩 %1\$d%%，%2\$s",
        R.string.quota_reset_expired to "已过重置时间",
        R.string.widget_reset_within_minute to "1 分钟内重置",
        R.string.widget_reset_days_hours to "%1\$d 天 %2\$d 小时后重置",
        R.string.widget_reset_days to "%1\$d 天后重置",
        R.string.widget_reset_hours_minutes to "%1\$d 小时 %2\$d 分钟后重置",
        R.string.widget_reset_hours to "%1\$d 小时后重置",
        R.string.widget_reset_minutes to "%1\$d 分钟后重置",
        R.string.quota_reset_last_known to "上次记录：%1\$s",
        R.string.ambient_rhythm_hour to "24 小时节奏",
        R.string.ambient_rhythm_day to "按日节奏",
        R.string.ambient_rhythm_week to "按周节奏",
        R.string.ambient_rhythm_month to "按月节奏",
        R.string.ambient_rhythm_other to "节奏",
        R.string.ambient_previous_yesterday to "昨日",
        R.string.ambient_previous_cycle to "上一周期",
        R.string.audit_filter_machines to "设备：%1\$s",
        R.string.audit_filter_tools to "工具：%1\$s",
        R.string.audit_filter_models to "模型：%1\$s",
        R.string.audit_filter_search to "搜索：%1\$s",
        R.string.nav_all_devices to "全部设备",
        R.string.routing_ago_just_now to "刚刚",
        R.string.routing_ago_seconds to "%1\$d 秒前",
        R.string.routing_ago_minutes to "%1\$d 分钟前",
        R.string.routing_ago_hours to "%1\$d 小时前",
        R.string.routing_footer_recent_prefix to "最近：",
        R.string.routing_announce_again_prefix to "又一条：",
        R.string.trend_empty_cost to "当前范围暂无费用趋势",
        R.string.trend_empty_tokens to "当前范围暂无 Token 趋势",
        R.string.trend_previous_unavailable to "上一周期数据不可得",
        R.string.trend_scrub_tokens to "有效 Token %1\$s",
        R.string.quota_severity_healthy to "额度充足",
        R.string.quota_severity_warning to "额度偏紧",
        R.string.quota_severity_critical to "额度告急",
        R.string.quota_available_a11y to "可用 %1\$d%%（%2\$s）",
        R.string.widget_remaining_amount to "剩 %1\$s",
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
        R.string.cost_mask_hide_action to "隐藏预估费用",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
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
        R.string.share_title_journal_today to "我的 AI 协作日记",
        R.string.share_title_journal_week to "我的 AI 协作周记",
        R.string.share_title_journal_month to "我的 AI 协作月记",
        R.string.share_title_journal_year to "我的 AI 协作年记",
        R.string.share_title_journal_custom to "我的 AI 协作复盘",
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
        R.string.share_period_custom_span to "%1\$d年%2\$d月%3\$d日—%4\$d年%5\$d月%6\$d日",
        R.string.share_highlight_today_peak to "今天的协作峰值出现在 %1\$s",
        R.string.share_highlight_today_trace to "今天留下了一段可验证的 AI 协作轨迹",
        R.plurals.share_highlight_week_days to "这周，我和 AI 并肩协作了 %1\$d 天",
        R.string.share_highlight_week_peak to "本周高光落在 %1\$s",
        R.string.share_highlight_week_trace to "这周留下了一段可验证的 AI 协作轨迹",
        R.plurals.share_highlight_month_days to "这个月已有 %1\$d 天留下协作记录",
        R.string.share_highlight_month_trace to "这个月留下了一段可验证的 AI 协作轨迹",
        R.string.share_highlight_year_streak to "今年最长连续记录 %1\$d 天",
        R.plurals.share_highlight_year_days to "今年已有 %1\$d 个活跃协作日",
        R.string.share_highlight_year_trace to "今年的 AI 协作记录仍在积累",
        R.plurals.share_highlight_all_days to "已有 %1\$d 天写入我的 AI 协作账本",
        R.string.share_highlight_all_trace to "每一次协作，都在累积成个人里程碑",
        R.plurals.share_highlight_custom_days to "这段区间有 %1\$d 个活跃协作日",
        R.string.share_highlight_custom_peak to "区间高光落在 %1\$s",
        R.string.share_highlight_custom_trace to "这段区间留下了一段可验证的 AI 协作轨迹",
        R.string.share_highlight_unknown to "时间洞察不可得，核心用量仍按来源数据展示",
        R.string.share_data_source to "已同步账本",
        R.string.share_data_source_stale to "已同步账本 · 历史快照",
        R.string.share_peak_weekday_tokens to "%1\$s · %2\$s",
        R.string.share_peak_in_progress to "%1\$s（进行中）",
        R.string.share_weekday_mon to "周一",
        R.string.share_weekday_tue to "周二",
        R.string.share_weekday_wed to "周三",
        R.string.share_weekday_thu to "周四",
        R.string.share_weekday_fri to "周五",
        R.string.share_weekday_sat to "周六",
        R.string.share_weekday_sun to "周日",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
        R.string.share_error_no_app to "暂时没有可用的分享应用，请安装或启用一个支持图片分享的应用后重试。",
        R.string.share_error_denied to "系统暂时拒绝了图片分享授权，请返回后重试。",
        R.string.share_error_generation to "图片生成失败，请保留当前选择后重试。",
    )
)

/** 引导页四步文案的测试替身（ADR-ARCH-309）。 */
internal fun onboardingFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.onboarding_account_title to "登录同一个账户",
        R.string.onboarding_account_done to "已登录。手机只读云端汇总，不保存服务商密钥，也不直连 WebDAV。",
        R.string.onboarding_account_todo to "用电脑上 TokenLedger 云端同步的那个账户登录。",
        R.string.onboarding_desktop_title to "在桌面开启云端同步",
        R.string.onboarding_desktop_reading to "正在读取云端数据…",
        R.plurals.onboarding_desktop_done_machines to "已收到 %1\$d 台设备的用量。",
        R.string.onboarding_desktop_done to "已收到桌面端同步的用量。",
        R.string.onboarding_desktop_todo to "在电脑上打开 TokenLedger，到「设置 › 云端账户」登录同一个账户并完成首次同步，用量就会出现在这里。",
        R.string.onboarding_desktop_recheck to "重新检查",
        R.string.onboarding_wallpaper_title to "设置锁屏动态壁纸",
        R.string.onboarding_wallpaper_unavailable to "这个版本还没有带锁屏动态壁纸。",
        R.string.onboarding_wallpaper_done to "锁屏正在显示网关路由动画。桌面需在「设置 › 桌面挂件」打开「把实时路由同步到手机」。",
        R.string.onboarding_wallpaper_todo to "锁屏显示网关的近实时路由动画。桌面还要在「设置 › 桌面挂件」打开「把实时路由同步到手机」。",
        R.string.onboarding_wallpaper_action to "设为壁纸",
        R.string.onboarding_widget_title to "添加桌面小组件",
        R.plurals.onboarding_widget_done to "桌面上已有 %1\$d 个小组件。",
        R.string.onboarding_widget_todo to "今日用量、额度、综合看板，不打开应用也能一眼看到。",
        R.string.onboarding_widget_action to "添加",
        R.string.onboarding_widget_manual to "这台手机的桌面不支持应用内添加：在桌面长按空白处，选「小组件」里的 TokenLedger。",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
    )
)

/** 明细聚合粒度的测试替身（ADR-ARCH-312）。 */
internal fun granularityFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.granularity_hour to "云端小时聚合",
        R.string.granularity_log to "日志聚合",
        R.string.granularity_request to "逐次请求",
        R.string.granularity_detail to "聚合明细",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
    )
)

/** 明细记录数与看板加载读屏的测试替身（ADR-ARCH-315）。 */
internal fun formattingFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.plurals.detail_record_count to "%1\$s 条记录",
        R.string.dashboard_loading_a11y_refreshing to "正在刷新看板，当前仍显示上一次可验证快照",
        R.string.dashboard_loading_a11y_loading to "正在加载看板",
        R.string.common_unavailable to "不可得",
        R.string.daily_amount_masked_accessibility to "预估费用已隐藏",
        R.string.daily_amount_unavailable_accessibility to "预估费用不可得",
        R.string.daily_amount_unit_cny to "元",
        R.string.daily_amount_unit_usd to "美元",
        R.string.daily_amount_below_cent to "预估费用不足0.01%1\$s",
        R.string.daily_amount_accessibility to "预估费用%1\$s%2\$s",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
        R.string.trend_scrub_tokens to "有效 Token %1\$s",
    )
)

/** 日历热力格与月摘要的测试替身（ADR-ARCH-326）。 */
internal fun heatmapFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.list_name_separator to "、",
        R.string.heatmap_metric_tokens to "有效 Token",
        R.string.heatmap_empty_tokens to "无消耗",
        R.string.heatmap_empty_requests to "无记录",
        R.string.heatmap_empty_cost to "无费用",
        R.plurals.record_count_short to "%1\$s 条",
        R.string.heatmap_day_pattern to "M月d日",
        R.string.heatmap_day_future to "未来",
        R.string.heatmap_day_not_queried to "未查询",
        R.string.heatmap_day_a11y to "%1\$s，%2\$s",
        R.string.heatmap_month_pattern to "M月",
        R.string.heatmap_month_peak to "，最高 %1\$d 日",
        R.plurals.heatmap_month_summary to "%1\$s：合计 %2\$s，活跃 %3\$d 天%4\$s。双击选择日期",
        R.string.heatmap_color_by to "按%1\$s着色",
        R.plurals.heatmap_year_summary to "年度累计%1\$s · %2\$d 天活跃\n%3\$s 至 %4\$s · %5\$s",
        R.string.heatmap_peak_label to "峰值 %1\$s",
        R.string.common_unavailable to "不可得",
        R.string.hero_metric_records to "记录数",
        R.string.ambient_metric_cost to "费用",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
        R.string.heatmap_month_query_note to "；当前查询 %1\$s",
        R.string.heatmap_month_unqueried_note to "；%1\$s未查询",
        R.string.heatmap_month_no_trusted to "%1\$s：尚无可信数据%2\$s。双击选择日期",
        R.string.heatmap_day_run_single to "%1\$d 日",
        R.string.heatmap_day_run_range to "%1\$d 日至 %2\$d 日",
    )
)

/** 快速设置磁贴的测试替身（ADR-ARCH-327）。 */
internal fun tileFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.a11y_list_separator to "，",
        R.string.tile_signed_out to "未登录",
        R.string.tile_signed_out_a11y to "未登录，点按打开 TokenLedger 登录",
        R.string.tile_today_cost to "今日 %1\$s",
        R.string.tile_stale_percent to "历史 %1\$d%%",
        R.string.tile_available_percent to "可用 %1\$d%%",
        R.string.tile_pending_refresh to "待刷新",
        R.string.tile_stale_a11y to "历史数据，可用 %1\$d%%",
        R.string.tile_clause_separator to "，",
        R.string.tile_quota_unsynced to "额度未同步",
        R.string.tile_quota_unsynced_a11y to "%1\$s，额度未同步",
        R.string.tile_cost_hidden_a11y to "今日预估费用已隐藏",
        R.string.tile_cost_a11y to "今日预估费用 %1\$s",
        R.string.tile_no_data to "暂无数据",
        R.string.tile_no_data_a11y to "暂无数据，点按打开 TokenLedger 同步",
        R.string.common_unavailable to "不可得",
        R.string.widget_reset_within_minute to "1 分钟内重置",
        R.string.widget_reset_days_hours to "%1\$d 天 %2\$d 小时后重置",
        R.string.widget_reset_days to "%1\$d 天后重置",
        R.string.widget_reset_hours_minutes to "%1\$d 小时 %2\$d 分钟后重置",
        R.string.widget_reset_hours to "%1\$d 小时后重置",
        R.string.widget_reset_minutes to "%1\$d 分钟后重置",
        R.string.widget_status_ok to "可用",
        R.string.widget_status_stale to "历史数据",
        R.string.widget_status_auth_required to "需授权",
        R.string.widget_status_unsupported to "不支持",
        R.string.widget_quota_period to "额度周期",
        R.string.widget_provider_a11y to "%1\$s，%2\$s，%3\$s，%4\$s，%5\$s，更新于%6\$s",
        R.string.widget_provider_available_a11y to "%1\$s可用",
        R.string.ambient_quota_label to "额度",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
        R.string.quota_severity_healthy to "额度充足",
        R.string.quota_severity_warning to "额度偏紧",
        R.string.quota_severity_critical to "额度告急",
        R.string.quota_available_a11y to "可用 %1\$d%%（%2\$s）",
        R.string.widget_remaining_amount to "剩 %1\$s",
    )
)

/** 趋势表与滑动读屏的测试替身（ADR-ARCH-328）。 */
internal fun trendFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.a11y_list_separator to "，",
        R.string.common_unavailable to "不可得",
        R.string.trend_tokens_value to "%1\$s 有效 Token",
        R.string.trend_cost_value to "预估费用 %1\$s",
        R.plurals.detail_record_count to "%1\$s 条记录",
        R.string.daily_amount_unavailable_accessibility to "预估费用不可得",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
        R.string.trend_scrub_tokens to "有效 Token %1\$s",
    )
)

/** 导航目的地的测试替身（ADR-ARCH-334）。 */
internal fun navFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.dest_usage to "用量",
        R.string.dest_routing to "路由",
        R.string.dest_quota to "额度",
        R.string.dest_me to "我的",
        R.string.dest_settings to "设置",
        R.string.pane_overview to "概览",
        R.string.pane_trend to "趋势",
        R.string.pane_sources to "来源",
        R.string.pane_calendar to "日历",
        R.string.pane_details to "请求",
        R.string.pane_sessions to "会话",
        R.string.action_view_trend to "查看趋势",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
    )
)

/** 挂件路由行的测试替身（ADR-ARCH-336）。 */
internal fun routingLineFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.widget_routing_reading to "路由 · 正在读取…",
        R.string.widget_routing_not_synced to "路由 · 在电脑端「桌面挂件 › 手机动态壁纸」打开同步后显示",
        R.string.widget_routing_not_deployed to "路由 · 云端尚未部署实时路由同步",
        R.string.widget_routing_unauthorized to "路由 · 登录已过期，打开 TokenLedger 重新登录",
        R.string.widget_routing_offline_idle to "路由 · 暂无请求 · 桌面 %1\$s在线",
        R.string.widget_routing_online_idle to "路由 · 桌面在线 · 暂无请求",
        R.string.widget_routing_request to "请求",
        R.string.widget_routing_failed to "路由 · %1\$s 失败 · %2\$s",
        R.string.widget_routing_handled to "路由 · %1\$s 已处理 · %2\$s",
        R.string.widget_routing_rerouted to "路由 · %1\$s → %2\$s（已切换）· %3\$s",
        R.string.widget_routing_normal to "路由 · %1\$s → %2\$s · %3\$s",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
        R.string.routing_live_status_reading to "正在读取…",
        R.string.routing_live_empty_reading to "正在读取实时路由",
        R.string.routing_live_status_unsynced to "未同步",
        R.string.routing_live_empty_unsynced to "在电脑端「桌面挂件 › 手机动态壁纸」打开同步后显示",
        R.string.routing_live_status_not_deployed to "未部署",
        R.string.routing_live_empty_not_deployed to "云端尚未部署实时路由同步",
        R.string.routing_live_status_unauthorized to "需重新登录",
        R.string.routing_live_empty_unauthorized to "登录已过期，打开 TokenLedger 重新登录",
        R.string.routing_live_read_just_now to "刚刚读取",
        R.string.routing_live_read_ago to "%1\$s读取",
        R.string.routing_live_online to "桌面在线 · %1\$s",
        R.string.routing_live_offline to "桌面离线 · %1\$s",
        R.string.routing_live_empty_no_requests to "暂无请求",
        R.string.routing_live_row_failed to "%1\$s 失败",
        R.string.routing_live_row_failed_status to "%1\$s 失败 · %2\$s",
        R.string.routing_live_row_done to "%1\$s 已处理",
        R.string.routing_live_row_hop to "%1\$s → %2\$s",
        R.string.routing_live_row_a11y to "%1\$s，%2\$s",
        R.string.routing_live_title to "实时路由",
        R.string.routing_live_open_hint to "双击打开 TokenLedger",
        R.string.routing_live_a11y_signed_out to "实时路由；需要登录；双击打开 TokenLedger",
        R.string.widget_routing_request to "请求",
    )
)

/** 挂件额度条的测试替身（ADR-ARCH-337）。 */
internal fun quotaBarFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.tile_available_percent to "可用 %1\$d%%",
        R.string.tile_stale_percent to "历史 %1\$d%%",
        R.string.tile_stale_a11y to "历史数据，可用 %1\$d%%",
        R.string.tile_clause_separator to "，",
        R.string.widget_unavailable to "不可用",
        R.string.ambient_quota_history to "历史数据",
        R.string.widget_reset_unavailable to "重置时间不可用",
        R.string.widget_updated_at to "更新于 %1\$s",
        R.plurals.widget_hidden_windows to "+%1\$d 个窗口",
        R.string.widget_reset_within_minute to "1 分钟内重置",
        R.string.widget_reset_days_hours to "%1\$d 天 %2\$d 小时后重置",
        R.string.widget_reset_days to "%1\$d 天后重置",
        R.string.widget_reset_hours_minutes to "%1\$d 小时 %2\$d 分钟后重置",
        R.string.widget_reset_hours to "%1\$d 小时后重置",
        R.string.widget_reset_minutes to "%1\$d 分钟后重置",
        R.string.widget_status_ok to "可用",
        R.string.widget_status_stale to "历史数据",
        R.string.widget_status_auth_required to "需授权",
        R.string.widget_status_unsupported to "不支持",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
        R.string.quota_severity_healthy to "额度充足",
        R.string.quota_severity_warning to "额度偏紧",
        R.string.quota_severity_critical to "额度告急",
        R.string.quota_available_a11y to "可用 %1\$d%%（%2\$s）",
        R.string.widget_remaining_amount to "剩 %1\$s",
    )
)

/** 挂件重置倒计时的测试替身（ADR-ARCH-338）。 */
internal fun quotaResetFixtures(): TextLookup = MapTextLookup(
    mapOf(
        R.string.widget_reset_within_minute to "1 分钟内重置",
        R.string.widget_reset_days_hours to "%1\$d 天 %2\$d 小时后重置",
        R.string.widget_reset_days to "%1\$d 天后重置",
        R.string.widget_reset_hours_minutes to "%1\$d 小时 %2\$d 分钟后重置",
        R.string.widget_reset_hours to "%1\$d 小时后重置",
        R.string.widget_reset_minutes to "%1\$d 分钟后重置",
        R.string.widget_reset_unavailable to "重置时间不可用",
        R.string.widget_freshness_just_now to "刚刚",
        R.string.widget_freshness_minutes to "%1\$d 分钟前",
        R.string.widget_freshness_hours to "%1\$d 小时前",
        R.string.widget_freshness_days to "%1\$d 天前",
    )
)
