package com.jeidorf.tokenledger.mobile

import java.time.Instant
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import org.json.JSONArray
import org.json.JSONObject

// 额度展示裁决：窗口该显示成进度、绝对金额还是不计费；状态该降级成什么。
//
// 从 `QuotaSnapshots.kt` 拆出。它保证「完整额度页、应用内卡片、桌面小组件」三处画的是同一套
// 颜色与同一个数——所以只该有一份实现（`QuotaWindowConsistencyTest` 逐例钉住与桌面
// `quotaOverview.ts` 相等）。
internal sealed interface QuotaDisplayValue {
    data class Progress(
        val used: Double,
        val limit: Double,
        val remaining: Double?,
        val unit: QuotaUnit,
        val fraction: Float,
        val currency: String? = null
    ) : QuotaDisplayValue

    data class Absolute(
        val used: Double?,
        val limit: Double?,
        val remaining: Double?,
        val unit: QuotaUnit,
        val currency: String? = null
    ) : QuotaDisplayValue

    data object UnlimitedCredits : QuotaDisplayValue
}


internal fun QuotaWindowSnapshot.displayValue(): QuotaDisplayValue? {
    if (status != QuotaWindowStatus.Ok && status != QuotaWindowStatus.Stale) return null
    if (reasonCode == "credits_unlimited") return QuotaDisplayValue.UnlimitedCredits
    if (unit == QuotaUnit.Credits) {
        return QuotaDisplayValue.Absolute(used, limit, remaining, unit)
    }
    if (unit == QuotaUnit.Percent && used != null) {
        val percentLimit = 100.0
        return QuotaDisplayValue.Progress(
            used = used,
            limit = percentLimit,
            remaining = remaining ?: percentLimit - used,
            unit = unit,
            fraction = (used / percentLimit).coerceIn(0.0, 1.0).toFloat()
        )
    }
    if (used != null && limit != null && limit > 0.0) {
        return QuotaDisplayValue.Progress(
            used = used,
            limit = limit,
            remaining = remaining,
            unit = unit,
            fraction = (used / limit).coerceIn(0.0, 1.0).toFloat(),
            currency = currency
        )
    }
    return QuotaDisplayValue.Absolute(used, limit, remaining, unit, currency)
}


internal fun QuotaWindowSnapshot.effectiveStatus(
    now: Instant,
    forceStale: Boolean = false
): QuotaWindowStatus {
    if (status != QuotaWindowStatus.Ok) return status
    val staleAt = runCatching { observedInstant.plusSeconds(staleAfterSeconds.toLong()) }
        .getOrElse { return QuotaWindowStatus.Error }
    val resetPassed = resetInstant?.let { !now.isBefore(it) } == true
    return if (forceStale || !now.isBefore(staleAt) || resetPassed) {
        QuotaWindowStatus.Stale
    } else {
        QuotaWindowStatus.Ok
    }
}


/**
 * Provider 与窗口状态的唯一展示裁决。Provider 的显式错误/授权态优先；Provider 自身为
 * ok 时再使用窗口的时效状态，确保完整额度页、应用内卡片与桌面小组件不会各画一套颜色。
 */
internal fun QuotaProviderEnvelope.effectiveStatus(
    now: Instant,
    forceStale: Boolean = false
): QuotaProviderStatus {
    if (status != QuotaProviderStatus.Ok) return status
    val windowStatuses = windows.map { it.effectiveStatus(now, forceStale) }
    return when {
        QuotaWindowStatus.Error in windowStatuses -> QuotaProviderStatus.Error
        QuotaWindowStatus.AuthRequired in windowStatuses -> QuotaProviderStatus.AuthRequired
        QuotaWindowStatus.Stale in windowStatuses -> QuotaProviderStatus.Stale
        else -> QuotaProviderStatus.Ok
    }
}


internal fun QuotaTransportSnapshot.nextFreshnessDeadline(
    now: Instant
): Instant? = buildList {
    providers.asSequence()
        .flatMap { it.windows.asSequence() }
        .filter { it.status == QuotaWindowStatus.Ok }
        .forEach { window ->
            runCatching { window.observedInstant.plusSeconds(window.staleAfterSeconds.toLong()) }
                .getOrNull()
                ?.takeIf { it.isAfter(now) }
                ?.let(::add)
            window.resetInstant?.takeIf { it.isAfter(now) }?.let(::add)
        }
}.minOrNull()

