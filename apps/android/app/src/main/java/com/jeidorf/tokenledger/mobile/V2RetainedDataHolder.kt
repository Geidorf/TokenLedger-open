package com.jeidorf.tokenledger.mobile

/**
 * 跨实体切换时保留上一帧统计的槽位（Compose `remember(dataRetentionKey)` 的载体）。
 *
 * 原来它挤在 `LedgerDashboardV2Ui.kt` 那个 316 行「一行转发」门面里；门面按域收敛后（ADR-ARCH-236）
 * 这个类本身仍要留在**根包**：`Milestone1Challenger2StressTest` 按全限定名反射加载它，
 * 换包会让那条压力测试静默失去靶子。
 */
internal class V2RetainedDataHolder(var value: StatsData? = null)
