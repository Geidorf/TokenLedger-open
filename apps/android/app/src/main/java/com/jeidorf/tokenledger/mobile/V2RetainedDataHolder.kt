package com.jeidorf.tokenledger.mobile

/**
 * 一页留着自己最后一次读到的统计：[value] 是那一份，[query] 是读它时的查询。
 * 哪一页该看到哪一份由 `V2ShownStatsTracker` 决定，这里只是一个槽位。
 *
 * 这个类留在**根包**：`Milestone1Challenger2StressTest` 按全限定名反射加载它，
 * 换包会让那条压力测试静默失去靶子。
 */
internal class V2RetainedDataHolder(var value: StatsData? = null, var query: DashboardQuery? = null)
