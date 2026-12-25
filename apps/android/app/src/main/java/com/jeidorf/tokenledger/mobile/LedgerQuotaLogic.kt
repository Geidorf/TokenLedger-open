package com.jeidorf.tokenledger.mobile

import androidx.annotation.StringRes
import java.time.Instant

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

/** 按显示口径取的可用百分比；不是进度型窗口时为 null。 */
private fun QuotaWindowSnapshot.displayedAvailablePercent(): Int? =
    (displayValue() as? QuotaDisplayValue.Progress)?.let(::quotaAvailablePercent)

/**
 * 额度窗口的「最紧优先」序，全应用只有这一份，与桌面 `compareQuotaReadings` 同一规则：
 * 可用百分比（显示的整数）低的在前；同比例时重置更早的在前，没有重置时间的排在有重置时间的后面；
 * 还相同就按稳定键 `providerId:scope:windowId`，与 transport 数组下标无关。
 * 过期读数照它自己的数字排，不因为过期而提前或靠后。
 */
private val quotaTightestFirst: Comparator<QuotaWindowSnapshot> =
    compareBy<QuotaWindowSnapshot, Int?>(nullsLast()) { it.displayedAvailablePercent() }
        .thenBy(nullsLast<Instant>()) { it.resetInstant }
        .thenBy { it.stableKey }

/** 来源出错、需授权或不支持时，界面不给它的窗口写数。时效只影响标注，与此无关，所以时刻任取。 */
private fun QuotaProviderEnvelope.hidesQuotaValues(): Boolean =
    when (effectiveStatus(Instant.EPOCH)) {
        QuotaProviderStatus.Error, QuotaProviderStatus.AuthRequired, QuotaProviderStatus.Unsupported -> true
        QuotaProviderStatus.Ok, QuotaProviderStatus.Stale -> false
    }

/**
 * 一个来源只放得下一个窗口时放哪个：会先拦住你的那个，也就是最紧的（[quotaTightestFirst]）。
 */
internal fun QuotaProviderEnvelope.selectPrimaryDisplayWindow(): QuotaWindowSnapshot? =
    drawableProgressWindows().minWithOrNull(quotaTightestFirst)

/**
 * 已展示 `shown` 个窗口后还剩多少个可绘制窗口。Antigravity 常有 4 个窗口，摆件与小组件只放得下
 * 1～2 个；剩余数量必须显式告知用户（“+N”），不能静默截断。
 */
internal fun QuotaProviderEnvelope.hiddenDrawableWindowCount(shown: Int): Int =
    (drawableProgressWindows().size - shown).coerceAtLeast(0)

/**
 * 放不下全部窗口的界面（额度条小组件、磁贴、摆件、预览）共用的展示序：全部可绘制窗口按
 * [quotaTightestFirst] 排，取前 N 个就是最紧的 N 个。来源不给数的窗口（出错、需授权、不支持）
 * 说不出有多紧，排在所有读数后面。
 */
internal fun List<QuotaProviderEnvelope>.rankedQuotaWindowsForDisplay():
    List<Pair<QuotaProviderEnvelope, QuotaWindowSnapshot>> =
    orderedQuotaProvidersForDisplay()
        .flatMap { provider -> provider.drawableProgressWindows().map { provider to it } }
        .distinctBy { (_, window) -> window.stableKey }
        .sortedWith(
            compareBy<Pair<QuotaProviderEnvelope, QuotaWindowSnapshot>> { (provider, _) -> provider.hidesQuotaValues() }
                .thenBy(quotaTightestFirst) { (_, window) -> window }
        )

/**
 * 一个来源只占一格的界面（首屏额度卡、额度墙等）：每个来源取最紧的窗口，来源之间也是最紧的在前。
 * 没有可画百分比的来源不占格。
 */
internal fun quotaProgressWindowsForDisplay(
    providers: List<QuotaProviderEnvelope>,
    limit: Int
): List<Pair<QuotaProviderEnvelope, QuotaWindowSnapshot>> = providers
    .rankedQuotaWindowsForDisplay()
    .distinctBy { (provider, _) -> provider.stableKey }
    .take(limit.coerceAtLeast(0))

/** 小组件里并排的来源：最紧的在前；没有可画窗口的来源说不出有多紧，按固定顺序跟在后面。 */
internal fun List<QuotaProviderEnvelope>.tightestQuotaProvidersFirst(): List<QuotaProviderEnvelope> =
    (rankedQuotaWindowsForDisplay().map { (provider, _) -> provider } + orderedQuotaProvidersForDisplay())
        .distinctBy(QuotaProviderEnvelope::stableKey)

/** 不截断的全量版面：同一来源的窗口待在一起，来源按固定顺序，来源内最紧的在前。 */
internal fun List<QuotaProviderEnvelope>.groupedQuotaWindowsForDisplay():
    List<Pair<QuotaProviderEnvelope, QuotaWindowSnapshot>> =
    orderedQuotaProvidersForDisplay().flatMap { provider ->
        provider.drawableProgressWindows()
            .distinctBy(QuotaWindowSnapshot::stableKey)
            .sortedWith(quotaTightestFirst)
            .map { provider to it }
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
