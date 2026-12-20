package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.ui.details.displayedHistoryTokenCount
import com.jeidorf.tokenledger.mobile.ui.sources.ModelCostShare
import com.jeidorf.tokenledger.mobile.ui.sources.modelCostShare
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.json.JSONObject
import java.io.File
import org.junit.Test

class ModelDistributionTest {
    private fun model(
        name: String,
        cost: Double? = 1.0,
        input: Long = 100,
        output: Long = 100,
        cached: Long = 0,
        cacheRead: Long? = null,
        cacheWrite: Long? = null
    ) = ModelStat(
        name = name,
        total = input + output + cached,
        requests = 1,
        input = input,
        output = output,
        cached = cached,
        cost = cost,
        cacheRead = cacheRead,
        cacheWrite = cacheWrite
    )

    @Test
    fun sortsModelsByCostDescendingAndComputesShare() {
        val rows = modelCostDistribution(
            listOf(
                model("cheap", cost = 1.0),
                model("expensive", cost = 9.0)
            )
        )
        assertEquals(listOf("expensive", "cheap"), rows.map { it.model.name })
        assertEquals(90.0, requireNotNull(rows[0].costSharePercent), 1e-9)
        assertEquals(10.0, requireNotNull(rows[1].costSharePercent), 1e-9)
        assertEquals(200L, rows[0].effectiveTokens)
    }

    @Test
    fun keepsKnownFreeModelsDistinctFromMissingRows() {
        val rows = modelCostDistribution(
            listOf(
                model("empty", cost = 0.0, input = 0, output = 0, cached = 0),
                model("real", cost = 2.0, input = 10, output = 20)
            )
        )
        assertEquals(listOf("real", "empty"), rows.map { it.model.name })
        assertEquals(0.0, rows.last().cost)
    }

    @Test
    fun usesSummaryCostAsDenominatorAndKeepsUnallocatedShareVisible() {
        val rows = modelCostDistribution(
            listOf(
                model("primary", cost = 60.0),
                model("secondary", cost = 20.0),
                model("unknown", cost = null, input = 50, output = 0)
            ),
            summaryTotalCost = 100.0
        )

        assertEquals(60.0, requireNotNull(rows.first { it.model.name == "primary" }.costSharePercent), 1e-9)
        assertEquals(20.0, requireNotNull(rows.first { it.model.name == "secondary" }.costSharePercent), 1e-9)
        assertNull(rows.first { it.model.name == "unknown" }.costSharePercent)
    }

    @Test
    fun keepsCacheOnlyModelsAndSortsUnknownCostsByEffectiveTokens() {
        val rows = modelCostDistribution(
            listOf(
                model("cache-only", cost = null, input = 0, output = 0, cached = 100),
                model("small-unknown", cost = null, input = 1, output = 1),
                model("large-unknown", cost = null, input = 20, output = 10)
            )
        )

        assertEquals(
            listOf("large-unknown", "small-unknown", "cache-only"),
            rows.map { it.model.name }
        )
    }

    @Test
    fun costPrivacyAlsoMasksShareAndHistoryUsesCombinedCacheOnce() {
        // ADR-ARCH-243：只断「是哪一种」，「占比已隐藏」这句措辞归资源文件。
        assertEquals(ModelCostShare.Hidden, modelCostShare(costMasked = true, sharePercent = 90.0))
        assertEquals(ModelCostShare.Value("90%"), modelCostShare(costMasked = false, sharePercent = 90.0))

        val detail = LogHistoryItem(
            id = 1,
            tool = "codex",
            model = "gpt",
            inputTokens = 60,
            outputTokens = 40,
            cachedTokens = 30,
            cacheWriteTokens = 10,
            cost = 1.0,
            timestamp = "2026-09-01 10:00:00",
            sessionId = "s",
            machineId = "m"
        )
        assertEquals(100L, displayedHistoryTokenCount(TokenDisplayMode.Effective, detail))
        assertEquals(130L, displayedHistoryTokenCount(TokenDisplayMode.All, detail))
    }

    @Test
    fun derivedModelMetricsNeverWrapLongOrDoubleOverflow() {
        val overflow = ModelStat(
            name = "overflow",
            total = Long.MAX_VALUE,
            requests = 1,
            input = Long.MAX_VALUE,
            output = 1,
            cached = 1,
            cost = 1.0,
            cacheRead = 1,
            cacheWrite = 0
        )
        val row = modelCostDistribution(listOf(overflow)).single()
        assertNull(row.effectiveTokens)
        assertNull(row.cacheReusePercent)
        assertNull(modelCacheBreakdown(overflow).totalTokens)
        assertEquals(Long.MAX_VALUE, overflow.effectiveTokens)

        val costOverflowRows = modelCostDistribution(
            listOf(model("a", cost = Double.MAX_VALUE), model("b", cost = Double.MAX_VALUE))
        )
        assertTrue(costOverflowRows.all { it.costSharePercent == null })
    }

    @Test
    fun breakdownUsesReadWriteSplitWhenPresent() {
        val breakdown = modelCacheBreakdown(
            model("m", input = 200, output = 50, cached = 1300, cacheRead = 800, cacheWrite = 500)
        )
        assertTrue(breakdown.hasReadWriteSplit)
        assertEquals(
            listOf("input", "output", "cacheRead", "cacheWrite"),
            breakdown.segments.map { it.kind }
        )
        assertEquals(80.0, breakdown.reusePercent!!, 1e-9)
    }

    @Test
    fun breakdownFallsBackToCombinedWhenSplitAbsent() {
        val breakdown = modelCacheBreakdown(
            model("m", input = 200, output = 50, cached = 1300)
        )
        assertFalse(breakdown.hasReadWriteSplit)
        assertEquals(
            listOf("input", "output", "cacheCombined"),
            breakdown.segments.map { it.kind }
        )
        assertNull(breakdown.reusePercent)
    }

    @Test
    fun sharedFixturePreservesUnknownAndZeroCostAndOnlyAcceptsProvenSplit() {
        val stats = StatsJson.parse(fixture("unknown-cost-cache-provenance-v2.json"))
        val rows = modelCostDistribution(stats.models.values.toList(), stats.summary.totalCost)

        assertEquals(
            listOf("explicit-split", "inconsistent-cache-split", "known-free", "unknown-cost-combined-cache"),
            rows.map { it.model.name }
        )
        assertEquals(0.0, rows.first { it.model.name == "known-free" }.cost)
        assertEquals(30L, stats.models.getValue("known-free").cacheRead)
        assertEquals(0L, stats.models.getValue("known-free").cacheWrite)
        assertNull(rows.first { it.model.name == "unknown-cost-combined-cache" }.cost)
        assertEquals(0.0, rows.first { it.model.name == "known-free" }.costSharePercent)
        assertNull(rows.first { it.model.name == "unknown-cost-combined-cache" }.costSharePercent)

        val explicit = modelCacheBreakdown(stats.models.getValue("explicit-split"))
        assertTrue(explicit.hasReadWriteSplit)
        assertEquals(listOf(80L, 20L), explicit.segments.takeLast(2).map { it.tokens })

        val convertedExplicit = stats.models.getValue("explicit-split").toCompositionEntry().toModelStat()
        assertEquals(80L, convertedExplicit.cacheRead)
        assertEquals(20L, convertedExplicit.cacheWrite)

        listOf("unknown-cost-combined-cache", "inconsistent-cache-split").forEach { name ->
            val source = stats.models.getValue(name)
            val breakdown = modelCacheBreakdown(source)
            assertFalse(breakdown.hasReadWriteSplit)
            assertEquals("cacheCombined", breakdown.segments.last().kind)
            assertNull(breakdown.reusePercent)
            val converted = source.toCompositionEntry().toModelStat()
            assertNull(converted.cacheRead)
            assertNull(converted.cacheWrite)
        }
    }

    @Test
    fun mixedOrNegativeCacheFieldsNeverInferTheMissingSide() {
        listOf(
            model("write-only", cached = 100, cacheWrite = 20),
            model("read-only", cached = 100, cacheRead = 80),
            model("negative", cached = 100, cacheRead = -1, cacheWrite = 101)
        ).forEach { source ->
            val breakdown = modelCacheBreakdown(source)
            assertFalse(breakdown.hasReadWriteSplit)
            assertEquals("cacheCombined", breakdown.segments.last().kind)
            assertNull(breakdown.reusePercent)
        }
    }

    private fun fixture(name: String): String {
        val resource = checkNotNull(javaClass.classLoader?.getResource("dashboard-stats-v2/$name")) {
            "Missing shared dashboard fixture: $name"
        }
        return resource.readText()
    }

    private fun ModelStat.toCompositionEntry(): CompositionEntry = CompositionEntry(
        value = name,
        tokens = total,
        inputTokens = input,
        outputTokens = output,
        cachedTokens = cached,
        cacheWriteTokens = cacheWrite,
        requests = requests,
        cost = cost,
        cacheReadTokens = cacheRead
    )

    /**
     * 跨端黄金用例：与桌面读同一份 `fixtures/model-cost-distribution-v1/cases.json`。
     * 两端是同一业务规则的两套实现（过滤、金额占比、三级排序 tiebreak），改规则必须两端一起过。
     */
    @Test
    fun matchesTheDesktopGoldenCases() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }
            .take(8)
            .map { File(it, "fixtures/model-cost-distribution-v1/cases.json") }
            .firstOrNull { it.isFile }
            ?: error("找不到 fixtures/model-cost-distribution-v1/cases.json（当前目录 ${File("").absolutePath}）")
        val cases = JSONObject(file.readText(Charsets.UTF_8)).getJSONArray("cases")
        assertTrue("黄金用例条数 ${cases.length()}", cases.length() >= 6)
        for (index in 0 until cases.length()) {
            val item = cases.getJSONObject(index)
            val name = item.getString("name")
            val summary = if (item.isNull("summaryTotalCost")) null else item.getDouble("summaryTotalCost")
            val models = item.getJSONArray("models")
            val rows = modelCostDistribution(
                (0 until models.length()).map { i ->
                    val m = models.getJSONObject(i)
                    val input = m.getLong("input")
                    val output = m.getLong("output")
                    val cached = m.getLong("cached")
                    ModelStat(
                        name = m.getString("name"),
                        total = input + output + cached,
                        requests = m.getLong("requests"),
                        input = input,
                        output = output,
                        cached = cached,
                        cost = if (m.isNull("cost")) null else m.getDouble("cost"),
                        cacheRead = if (m.has("cacheRead")) m.getLong("cacheRead") else null,
                        cacheWrite = if (m.has("cacheWrite")) m.getLong("cacheWrite") else null
                    )
                },
                summary
            )
            val expectedOrder = item.getJSONArray("expectedOrder")
            assertEquals(
                name,
                (0 until expectedOrder.length()).map { expectedOrder.getString(it) },
                rows.map { it.model.name }
            )
            val expected = item.getJSONArray("expected")
            for (i in 0 until expected.length()) {
                val want = expected.getJSONObject(i)
                val row = rows.first { it.model.name == want.getString("name") }
                if (want.has("cost")) {
                    if (want.isNull("cost")) assertNull(name, row.cost) else assertEquals(name, want.getDouble("cost"), row.cost!!, 1e-9)
                }
                if (want.has("costSharePercent")) {
                    if (want.isNull("costSharePercent")) assertNull(name, row.costSharePercent)
                    else assertEquals(name, want.getDouble("costSharePercent"), row.costSharePercent!!, 1e-9)
                }
                if (want.has("effectiveTokens")) {
                    assertEquals(name, want.getLong("effectiveTokens"), row.effectiveTokens)
                }
                if (want.has("cacheReusePercent")) {
                    assertEquals(name, want.getDouble("cacheReusePercent"), row.cacheReusePercent!!, 1e-9)
                }
            }
        }
    }

    /**
     * 命中缓存读写拆分的跨端黄金用例：与桌面读同一份 `fixtures/model-cache-split-v1/cases.json`。
     * 两端是同一条判据的两套实现（`splitModelCacheRead` / `provenCacheSplit`），
     * 决定 UI 画四段还是三段、复用率能否计算。
     */
    @Test
    fun cacheSplitMatchesTheDesktopGoldenCases() {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }
            .take(8)
            .map { File(it, "fixtures/model-cache-split-v1/cases.json") }
            .firstOrNull { it.isFile }
            ?: error("找不到 fixtures/model-cache-split-v1/cases.json（当前目录 ${File("").absolutePath}）")
        val cases = JSONObject(file.readText(Charsets.UTF_8)).getJSONArray("cases")
        assertTrue("黄金用例条数 ${cases.length()}", cases.length() >= 9)
        for (index in 0 until cases.length()) {
            val item = cases.getJSONObject(index)
            val name = item.getString("name")
            val model = ModelStat(
                name = name,
                total = 0,
                requests = 1,
                input = 0,
                output = 0,
                cached = item.getLong("cached"),
                cost = null,
                cacheRead = if (item.isNull("cacheRead")) null else item.getLong("cacheRead"),
                cacheWrite = if (item.isNull("cacheWrite")) null else item.getLong("cacheWrite")
            )
            val breakdown = modelCacheBreakdown(model)
            assertEquals(name, item.getBoolean("expectSplit"), breakdown.hasReadWriteSplit)
            val segments = breakdown.segments.associateBy { it.kind }
            if (item.getBoolean("expectSplit")) {
                assertEquals(name, item.getLong("expectRead"), segments.getValue("cacheRead").tokens)
                assertEquals(name, item.getLong("expectWrite"), segments.getValue("cacheWrite").tokens)
            } else {
                // 不认拆分时降级为「缓存合计」，不出现读写两段。
                assertNull(name, segments["cacheRead"])
                assertNull(name, segments["cacheWrite"])
                assertEquals(name, item.getLong("cached"), segments.getValue("cacheCombined").tokens)
            }
        }
    }
}
