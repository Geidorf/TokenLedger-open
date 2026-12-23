package com.jeidorf.tokenledger.mobile

import java.time.Duration
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime

internal interface DashboardTimeProvider {
    fun nowEpochMillis(): Long

    fun currentDate(): LocalDate

    fun timezoneId(): String

    fun millisUntilNextMidnight(): Long
}

internal object SystemDashboardTimeProvider : DashboardTimeProvider {
    override fun nowEpochMillis(): Long = System.currentTimeMillis()

    override fun currentDate(): LocalDate = LocalDate.now()

    override fun timezoneId(): String = ZoneId.systemDefault().id.ifBlank { "UTC" }

    override fun millisUntilNextMidnight(): Long {
        val now = ZonedDateTime.now()
        val nextMidnight = now.toLocalDate().plusDays(1).atStartOfDay(now.zone)
        return Duration.between(now, nextMidnight).toMillis().coerceAtLeast(1_000L)
    }
}
