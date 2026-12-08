package com.jeidorf.tokenledger.mobile

import androidx.annotation.StringRes
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.TextLookup

// 额度领域：严重度分档、供应商与窗口的排序/选择、可绘制窗口集合。
//
// 从 `LedgerUiLogic.kt` 拆出的第二块。这些函数决定「额度卡先显示谁、用哪个窗口、
// 剩多少算告警」，是同一条展示规则在安卓端的唯一写法；桌面端对应
// `src/utils/quotaDisplay.ts`。
//
// 同包顶层函数之间不需要 import，所以拆出来对调用方零改动。

/**
 * Quota failures need a recovery action next to the explanation. Loading is intentionally
 * passive, while an empty or unavailable snapshot can be retried without making the user hunt
 * for the global top-bar refresh action.
 */
/**
 * 恢复动作的按钮文案。**返回资源 id 而不是句子**（ADR-ARCH-376）：本函数被 14 处引用、
 * 且部分调用点在 `LazyListScope` 扩展里拿不到 `Resources`，返回 id 让渲染侧各自取。
 */
internal fun quotaRecoveryActionRes(
    quota: QuotaUiState,
    refreshing: Boolean = false
): Int? = when {
    quota is QuotaUiState.Unsynced || quota is QuotaUiState.Unavailable ->
        if (refreshing) R.string.quota_refresh_reading_label else R.string.quota_refresh_action
    else -> null
}

/**
 * 额度剩余量的严重度档位。阈值统一为剩余 <20% 告急、<50% 偏紧（D4，T10.152），
 * 与桌面 `src/utils/quotaOverview.ts` 的 `quotaLevel`、Android 小组件
 * `widgetAvailabilityBand`（WidgetCycling.kt）三端一致；档位文案同步桌面挂件
 * `src/components/WidgetView.tsx` 的 `QUOTA_STATE_LABELS`（充足/偏紧/告急）。
 * 此前本档位与 T10.79 设计验证页里的 `quotaSeverity`（15/40）不一致，而契约测试钉住的
 * 恰好是那一份；设计验证页已删除，阈值与文案现在只有本模块一处。
 */
internal enum class QuotaSeverity(@param:StringRes val labelRes: Int) {
    Healthy(R.string.quota_severity_healthy),
    Warning(R.string.quota_severity_warning),
    Critical(R.string.quota_severity_critical)
}

/**
 * 按**剩余百分比**分档，不看供应商状态。
 *
 * 进度条此前的颜色是 `if (status == Ok) blue else amber`——那表达的是「这个来源
 * 能不能读到数」，不是「还剩多少」，于是 3% 剩余和 95% 剩余同样画成蓝色，
 * 「快用完了」在界面上没有任何视觉权重。T10.79 的设计面早就改成按剩余量分档，
 * T10.152 把三端（桌面、Android 应用、Android 小组件）阈值统一为 20/50，
 * 严格小于。
 *
 * 颜色不是唯一线索：百分比文字同色，读屏描述另外念出档位名。
 *
 * T10.170：`<` 对 NaN 的 IEEE 754 比较恒为 false，非有限值（NaN、±Infinity）此前
 * 会穿过下面两个 `<` 分支落到 `else -> Healthy`——把「未知」显示成「安全」，与
 * 桌面 `src/utils/quotaOverview.ts` 的 `quotaLevel`
 * （`!Number.isFinite(remainingPercent)` 判 critical）口径不一致，也违反
 * GLB-01（未知不得看起来安全）。现在非有限值单列第一个分支判 Critical，与桌面
 * 同口径 fail-closed；原有的 `< 20.0`/`< 50.0` 两个分支未改。
 */
internal fun quotaSeverity(remainingPercent: Double): QuotaSeverity = when {
    !remainingPercent.isFinite() -> QuotaSeverity.Critical
    remainingPercent < 20.0 -> QuotaSeverity.Critical
    remainingPercent < 50.0 -> QuotaSeverity.Warning
    else -> QuotaSeverity.Healthy
}

/**
 * 额度可用百分比的唯一取整（A-Q2，T10.207）：可用 = 100 − round(已用)，钳到 0..100，与桌面
 * `src/utils/quotaOverview.ts` 的 `readQuotaWindow` 同式（`Math.round` 半数向上：已用 49.5 → 可用 50，
 * 已用 80.4 → 可用 20，已用 99.6 → 可用 0）。已用非有限时读不到，返回 null。
 *
 * 今日卡、额度页、摆件、小组件与读屏都从这里取数，并按这个**显示出来的整数**分档
 * （[quotaSeverityForAvailablePercent]），于是同一窗口在哪里都是同一个数、同一个档。
 */
internal fun quotaAvailablePercentForUsed(usedPercent: Double): Int? =
    if (!usedPercent.isFinite()) null
    else (100L - Math.round(usedPercent)).coerceIn(0L, 100L).toInt()

/** 进度型额度值 → 可用整数百分比：百分比窗口取 used；其余窗口按 used ÷ limit 折成百分比后同式取整。 */
internal fun quotaAvailablePercent(value: QuotaDisplayValue.Progress): Int? = when {
    value.unit == QuotaUnit.Percent -> quotaAvailablePercentForUsed(value.used)
    value.limit.isFinite() && value.limit > 0.0 -> quotaAvailablePercentForUsed(value.used / value.limit * 100.0)
    else -> null
}

/** 按显示的整数分档（D4：< 20 告急、< 50 偏紧，严格小于），与桌面 `quotaLevel(reading.remaining)` 相同。 */
internal fun quotaSeverityForAvailablePercent(availablePercent: Int): QuotaSeverity =
    quotaSeverity(availablePercent.toDouble())

/** 读屏的额度数值：今日卡、额度页、摆件与挂件预览念同一句「可用 N%（额度偏紧）」。 */
internal fun quotaAvailableAccessibilityLabel(availablePercent: Int, look: TextLookup): String =
    look.text(
        R.string.quota_available_a11y,
        availablePercent,
        look.text(quotaSeverityForAvailablePercent(availablePercent).labelRes)
    )

/**
 * 便于 0..1 的剩余比例直接分档；档位跟**显示的整数**走（A-Q2），不再按未取整的比例。
 *
 * 剩余比例是 Float，换回已用百分比时带着约 ±3e-6 的误差，恰好落在 k.5 上的已用值（49.5、79.5）
 * 会因此舍向两边。所以先把已用百分比吸附到 5 位小数再取整：来源给出的已用值最多 5 位小数时，
 * 结果与 [quotaAvailablePercent] 和桌面逐一相同。能拿到 [QuotaDisplayValue.Progress] 的调用方
 * 应直接用 [quotaAvailablePercent] 与 [quotaSeverityForAvailablePercent]。
 *
 * T10.170：`coerceIn` 对 NaN 的比较恒为 false，而 `+Infinity` 会被钳到 1f（满额健康），所以在
 * 钳位之前先挡住全部非有限值（NaN、±Infinity），直接判 Critical。
 */
internal fun quotaSeverityForFraction(remainingFraction: Float): QuotaSeverity {
    if (!remainingFraction.isFinite()) return QuotaSeverity.Critical
    val usedPercent = (1.0 - remainingFraction.coerceIn(0f, 1f).toDouble()) * 100.0
    val snapped = Math.round(usedPercent * 100_000.0) / 100_000.0
    val available = quotaAvailablePercentForUsed(snapped) ?: return QuotaSeverity.Critical
    return quotaSeverityForAvailablePercent(available)
}

/**
 * Quota transport arrays deliberately carry no display semantics. Android applies one stable
 * presentation priority and keeps unknown/future providers in their original relative order.
 */
internal fun List<QuotaProviderEnvelope>.orderedQuotaProvidersForDisplay(): List<QuotaProviderEnvelope> =
    withIndex()
        .filter { (_, provider) ->
            provider.windows.isNotEmpty() || provider.status != QuotaProviderStatus.Ok
        }
        .sortedWith(
            compareBy<IndexedValue<QuotaProviderEnvelope>>(
                { (_, provider) -> quotaProviderDisplayPriority(provider.providerId) },
                IndexedValue<QuotaProviderEnvelope>::index
            )
        )
        .map(IndexedValue<QuotaProviderEnvelope>::value)

/** 完整额度页还要展示无窗口的 error/auth-required/unsupported Provider，不能被概览筛选吞掉。 */
internal fun List<QuotaProviderEnvelope>.orderedQuotaProvidersForFullDisplay(): List<QuotaProviderEnvelope> =
    withIndex()
        .sortedWith(
            compareBy<IndexedValue<QuotaProviderEnvelope>>(
                { (_, provider) -> quotaProviderDisplayPriority(provider.providerId) },
                IndexedValue<QuotaProviderEnvelope>::index
            )
        )
        .map(IndexedValue<QuotaProviderEnvelope>::value)

/** 完整额度页将有窗口来源与待处理来源分组，但组内仍复用同一稳定 Provider 顺序。 */
internal fun List<QuotaProviderEnvelope>.orderedQuotaProvidersWithWindowsForFullDisplay(): List<QuotaProviderEnvelope> =
    orderedQuotaProvidersForFullDisplay().filter { it.windows.isNotEmpty() }

internal fun List<QuotaProviderEnvelope>.orderedQuotaProvidersPendingDisplay(): List<QuotaProviderEnvelope> =
    orderedQuotaProvidersForFullDisplay().filter { it.windows.isEmpty() }

/** 契约常量：短窗口 5 小时、长窗口 7 天。生产者以 `windowMinutes` 标注，消费者不得改写。 */
internal const val SHORT_QUOTA_WINDOW_MINUTES = 300
internal const val LONG_QUOTA_WINDOW_MINUTES = 10080

/**
 * 窗口在展示层的语义角色。契约尚未提供 `windowRole` 字段（见 docs/archive/audits/recent-changes-20260725.md §B2），
 * 因此这里以机器可读的 `windowMinutes` 为第一判据，windowId 文本仅在 windowMinutes 缺失时兜底，
 * 避免上游改文案就静默换掉主窗口。
 */
internal enum class QuotaWindowRole { ShortWindow, LongWindow, Unclassified }

internal fun QuotaWindowSnapshot.displayRole(): QuotaWindowRole {
    when (windowMinutes) {
        SHORT_QUOTA_WINDOW_MINUTES -> return QuotaWindowRole.ShortWindow
        LONG_QUOTA_WINDOW_MINUTES -> return QuotaWindowRole.LongWindow
    }
    val kind = windowId.lowercase(java.util.Locale.ROOT)
    return when {
        kind.contains("five-hour") || kind.contains("5-hour") ||
            kind.contains("session") || kind.contains("primary") -> QuotaWindowRole.ShortWindow
        kind.contains("seven-day") || kind.contains("weekly") ||
            kind.contains("week") || kind.contains("secondary") -> QuotaWindowRole.LongWindow
        else -> QuotaWindowRole.Unclassified
    }
}

/**
 * 契约 `quota-provider-v1.md`：“Provider/window 顺序不承载语义”。任何挑选都必须先落到一个
 * 与 transport 顺序无关的确定性序：先按窗口时长升序，再按 windowId 字典序打破并列。
 */
private val quotaWindowDisplayOrder: Comparator<QuotaWindowSnapshot> =
    compareBy<QuotaWindowSnapshot> { it.windowMinutes ?: Int.MAX_VALUE }
        .thenBy { it.windowId }

/** 可绘制百分比进度的窗口，已按确定性序排列。 */
internal fun QuotaProviderEnvelope.drawableProgressWindows(): List<QuotaWindowSnapshot> = windows
    .filter { it.displayValue() is QuotaDisplayValue.Progress }
    .sortedWith(quotaWindowDisplayOrder)

/** Codex 的瓶颈通常是周限额；其余来源第一视线看 5 小时窗口。 */
private fun QuotaProviderEnvelope.preferredWindowRole(): QuotaWindowRole = when (providerId) {
    "openai-codex-local", "codex-app-server" -> QuotaWindowRole.LongWindow
    else -> QuotaWindowRole.ShortWindow
}

/** 已用比例，非进度窗口按 0 处理（它们本就进不了 [drawableProgressWindows]）。 */
private fun QuotaWindowSnapshot.usedFraction(): Float =
    (displayValue() as? QuotaDisplayValue.Progress)?.fraction ?: 0f

/**
 * 同一角色内部的"瓶颈优先"序：已用比例大的排前面，并列时用 `windowId` 字典序确定性打破。
 *
 * 修复的缺陷（真机截图 2026-07-25）：一个 Provider 常有**多个同档窗口**——Antigravity 按模型
 * 分组，同时存在 `antigravity-claude-and-gpt-models-claude-session` 与
 * `antigravity-gemini-models-gemini-session`，两个都是 300 分钟。旧实现在角色内只按
 * `(windowMinutes, windowId)` 取第一个，等于**按字母序**挑：`claude-and-gpt` 恒定排在
 * `gemini` 前面。用户在 Gemini 上用掉 17%、Claude/GPT 那组一点没动，小组件于是稳定显示
 * "Antigravity 100%"。Codex 多 bucket 时同理（长窗口走 `asReversed()`，取到字母序最后一个）。
 *
 * 唯一没出错的是 Claude——因为它只有一个窗口，字母序无从作恶。这正是这类缺陷的特征：
 * 只在数据有并列项时显形，fixture 里恰好 `claude-session` 的 used 是 0，把 bug 也一起固化了。
 *
 * 一行一个 Provider 的"剩余额度"卡只放得下一个数字，那个数字必须是**会先拦住你的那个**，
 * 而不是碰巧排在前面的那个。
 */
private val quotaBindingWindowOrder: Comparator<QuotaWindowSnapshot> =
    compareByDescending<QuotaWindowSnapshot> { it.usedFraction() }
        .thenBy { it.windowId }

/**
 * 为仪表盘卡片、全屏摆件及桌面小组件规则化选出主要展示窗口：先按 providerId 定角色偏好，
 * 再在该角色内取最吃紧的窗口。挑选只依赖 `windowMinutes`、`windowId`、`used` 与 providerId，
 * 不依赖数组下标，因此同一份数据无论传输顺序如何结果都一致。
 */
internal fun QuotaProviderEnvelope.selectPrimaryDisplayWindow(): QuotaWindowSnapshot? {
    val ordered = drawableProgressWindows()
    if (ordered.isEmpty()) return null
    val preferred = preferredWindowRole()
    // 该角色一个都没有时退回全部窗口——但仍按瓶颈优先，而不是按字母序碰运气。
    val candidates = ordered.filter { it.displayRole() == preferred }.ifEmpty { ordered }
    return candidates.sortedWith(quotaBindingWindowOrder).first()
}

/**
 * 次要窗口取与主要窗口互补的角色（主看周限额就配 5 小时，反之亦然），同样在角色内取最吃紧的
 * 那个。排除用契约稳定键 `providerId + scope + windowId` 而不是数据类结构相等。
 */
internal fun QuotaProviderEnvelope.selectSecondaryDisplayWindow(
    primary: QuotaWindowSnapshot?
): QuotaWindowSnapshot? {
    val primaryKey = primary?.stableKey
    val ordered = drawableProgressWindows().filterNot { it.stableKey == primaryKey }
    if (ordered.isEmpty()) return null
    val complement = if (primary?.displayRole() == QuotaWindowRole.LongWindow) {
        QuotaWindowRole.ShortWindow
    } else {
        QuotaWindowRole.LongWindow
    }
    val candidates = ordered.filter { it.displayRole() == complement }.ifEmpty { ordered }
    return candidates.sortedWith(quotaBindingWindowOrder).first()
}

/**
 * 展示层实际选中的窗口是否**不是**该 Provider 偏好的角色。为 true 时界面必须把窗口标签
 * 显示出来：此时那个百分比讲的不是用户以为的那件事（例如 Codex 只剩 5 小时窗口可画，
 * 卡片上却写着一个与"周额度"无关的 100%）。静默替换是上一版缺陷的根源，不能再犯。
 */
internal fun QuotaProviderEnvelope.primaryWindowIsRoleSubstitute(
    primary: QuotaWindowSnapshot?
): Boolean = primary != null && primary.displayRole() != preferredWindowRole()

/**
 * 已展示 `shown` 个窗口后还剩多少个可绘制窗口。Antigravity 常有 4 个窗口，摆件与小组件只放得下
 * 1～2 个；剩余数量必须显式告知用户（“+N”），不能静默截断。
 */
internal fun QuotaProviderEnvelope.hiddenDrawableWindowCount(shown: Int): Int =
    (drawableProgressWindows().size - shown).coerceAtLeast(0)

/** Providers without a drawable percentage window do not consume one of the limited widget slots. */
internal fun quotaProgressWindowsForDisplay(
    providers: List<QuotaProviderEnvelope>,
    limit: Int
): List<Pair<QuotaProviderEnvelope, QuotaWindowSnapshot>> = providers
    .orderedQuotaProvidersForDisplay()
    .asSequence()
    .mapNotNull { provider ->
        provider.selectPrimaryDisplayWindow()
            ?.let { provider to it }
    }
    .take(limit.coerceAtLeast(0))
    .toList()

/**
 * 摆件、预览与小组件共用的额度窗口展示序：先每个 Provider 的**主窗口**（Codex 取周限额，
 * Claude/Antigravity 取 5 小时窗口），再各自的次要窗口，最后才是剩余窗口。
 *
 * 修复的缺陷：此前这些界面各自写 `flatMap { drawableProgressWindows() }`，而
 * [drawableProgressWindows] 是按窗口时长**升序**排的。于是 `take(2)` 必然先命中 Codex 的
 * 5 小时窗口——与 [selectPrimaryDisplayWindow] 的规则正好相反。同一份数据，概览卡显示
 * Codex 周额度、摆件与预览却显示 Codex 5 小时额度，用户看到的是两套互相矛盾的数字。
 *
 * 挑选只依赖 `providerId`、`windowMinutes`、`windowId`，与 transport 数组下标无关
 * （契约 quota-provider-v1 §"Provider/window 顺序不承载语义"）。去重用稳定键
 * `providerId + scope + windowId`，不用数据类结构相等。
 */
internal fun List<QuotaProviderEnvelope>.rankedQuotaWindowsForDisplay():
    List<Pair<QuotaProviderEnvelope, QuotaWindowSnapshot>> {
    val ordered = orderedQuotaProvidersForDisplay()
    if (ordered.isEmpty()) return emptyList()
    val picked = LinkedHashMap<String, Pair<QuotaProviderEnvelope, QuotaWindowSnapshot>>()
    fun add(provider: QuotaProviderEnvelope, window: QuotaWindowSnapshot?) {
        if (window == null) return
        val key = window.stableKey
        if (!picked.containsKey(key)) picked[key] = provider to window
    }
    // 第一轮横扫所有 Provider 的主窗口：一眼看过去，每个来源各占一格，谁都不缺席。
    val primaries = ordered.map { provider -> provider to provider.selectPrimaryDisplayWindow() }
    primaries.forEach { (provider, window) -> add(provider, window) }
    // 第二轮补次要窗口，仍然是每个 Provider 一个，避免 Antigravity 的 4 个窗口把版面吃光。
    primaries.forEach { (provider, primary) ->
        add(provider, provider.selectSecondaryDisplayWindow(primary))
    }
    // 兜底：剩下的按确定性序补齐，保证"全部窗口"这种场景一个都不漏。
    ordered.forEach { provider ->
        provider.drawableProgressWindows().forEach { window -> add(provider, window) }
    }
    return picked.values.toList()
}

/**
 * 全量额度版面按 Provider 连续排列；Provider 内仍保留“主窗口、次窗口、其余窗口”的
 * 确定性顺序。与 [rankedQuotaWindowsForDisplay] 的区别是后者优先让每个 Provider
 * 各露一格，适合截断表面；日报不截断，因此更重要的是让同一软件的窗口待在一起。
 */
internal fun List<QuotaProviderEnvelope>.groupedQuotaWindowsForDisplay():
    List<Pair<QuotaProviderEnvelope, QuotaWindowSnapshot>> =
    orderedQuotaProvidersForDisplay().flatMap { provider ->
        val picked = LinkedHashMap<String, QuotaWindowSnapshot>()
        fun add(window: QuotaWindowSnapshot?) {
            if (window != null && !picked.containsKey(window.stableKey)) {
                picked[window.stableKey] = window
            }
        }
        val primary = provider.selectPrimaryDisplayWindow()
        add(primary)
        add(provider.selectSecondaryDisplayWindow(primary))
        provider.drawableProgressWindows().forEach(::add)
        picked.values.map { provider to it }
    }

/** 纵轴从 0 起，并给真实峰值留出顶部呼吸区，避免峰值顶到边界造成“断崖”错觉。 */
internal fun paddedChartMaximum(
    values: List<Float>,
    headroomFraction: Float = 0.12f
): Float {
    val peak = (values.maxOrNull() ?: 0f).coerceAtLeast(0f)
    if (peak <= 0f) return 1f
    return (peak * (1f + headroomFraction.coerceIn(0f, 0.5f))).coerceAtLeast(1f)
}

private fun quotaProviderDisplayPriority(providerId: String): Int = when (providerId) {
    "openai-codex-local", "codex-app-server" -> 0
    "anthropic-claude-consumer", "claude-code" -> 1
    "google-antigravity-consumer" -> 2
    else -> Int.MAX_VALUE
}
