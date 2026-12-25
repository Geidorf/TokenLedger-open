package com.jeidorf.tokenledger.mobile

import com.jeidorf.tokenledger.mobile.routing.RoutingSnapshotSource
import com.jeidorf.tokenledger.mobile.widget.WidgetRefreshWriter
import com.jeidorf.tokenledger.mobile.widget.shouldRetryWidgetRefresh
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** 应用一直没打开、访问令牌过期后，小组件后台任务也能续期取数，并且不与前台争用刷新令牌。 */
class WidgetBackgroundRenewalTest {
    private val nowSeconds = 1_750_000_000L
    private val nowMillis = nowSeconds * 1_000L
    private val expired = MobileSession("access-1", "refresh-1", "A", "a@example.invalid", nowSeconds - 60)
    private val renewed = MobileSession("access-2", "refresh-2", "A", "a@example.invalid", nowSeconds + 3_600)
    private val stats = StatsData(Summary(inputTokens = 12, outputTokens = 8), emptyMap(),
        emptyMap(), emptyList(), emptyMap(), emptyList(), emptyList(), null)
    private val snapshot = QuotaSnapshotJson.parseTransport(JSONObject(
        checkNotNull(javaClass.classLoader?.getResource("quota-provider-v1/transport-v2.json")).readText()
    ).getJSONObject("readResponse").toString())

    @Test
    fun anExpiredTokenIsRenewedOnceAndBothCachesAreWritten() = runBlocking {
        val harness = Harness()
        assertFalse(harness.refresh())
        assertEquals(listOf("refresh-1"), harness.spentRefreshTokens)
        assertEquals(listOf("access-2", "access-2"), harness.usedAccessTokens) // 额度、用量都用新令牌
        assertEquals(renewed, harness.store.load())
        assertNotNull(harness.quota())
        assertNotNull(harness.usage())
    }

    @Test
    fun theAppAndTheWidgetRenewingTogetherSpendTheRefreshTokenOnce() = runBlocking {
        val entered = CompletableDeferred<Unit>()
        val release = CompletableDeferred<Unit>()
        val harness = Harness { entered.complete(Unit); release.await(); renewed }
        val app = async { harness.authority.ensureFresh(harness.authority.lease(expired)) }
        entered.await()
        val widget = async { harness.refresh() }
        repeat(5) { yield() }
        release.complete(Unit)
        assertEquals(renewed, app.await())
        assertFalse(widget.await())
        assertEquals(listOf("refresh-1"), harness.spentRefreshTokens)
        assertNotNull(harness.usage())
    }

    @Test
    fun aRejectedRenewalNeitherSignsOutNorRetries() = runBlocking {
        val harness = Harness { throw DashboardAuthExpiredException(SupabaseHttpException(400, "invalid_grant", "", "")) }
        assertFalse(harness.refresh())
        assertEquals(1, harness.spentRefreshTokens.size)
        assertTrue(harness.usedAccessTokens.isEmpty())
        assertEquals(expired, harness.store.load()) // 登录留着，交给前台处理
        assertNull(harness.usage())
    }

    @Test
    fun losingTheNetworkWhileRenewingIsTransientAndKeepsTheSession() = runBlocking {
        val harness = Harness { throw IOException("offline") }
        assertTrue(harness.refresh())
        assertEquals(expired, harness.store.load())
        assertNull(harness.quota())
    }

    @Test
    fun routingReadsRenewThroughTheSamePath() = runBlocking {
        val harness = Harness()
        val seen = mutableListOf<String>()
        val source = WidgetRefreshWriter.renewingRoutingSource(harness.repository, RoutingSnapshotSource { session ->
            seen += session.accessToken
            throw IOException("stop here")
        })
        assertTrue(runCatching { source.fetch(expired) }.exceptionOrNull() is IOException)
        assertEquals(listOf("access-2"), seen)
    }

    @Test
    fun offlineRetriesStopAfterThreeSoTheHalfHourPeriodResumes() {
        assertEquals(listOf(true, true, true, false), (0..3).map { shouldRetryWidgetRefresh(true, it) })
        assertFalse(shouldRetryWidgetRefresh(false, 0))
    }

    /** 后台任务自己不再看令牌余量跳过联网：到期后续期是共用路径的事。 */
    @Test
    fun workersDoNotSkipTheNetworkByTokenAge() {
        for (name in listOf("WidgetRefreshWorker.kt", "RoutingLiveWidgetRefresh.kt")) {
            val source = File("src/main/java/com/jeidorf/tokenledger/mobile/widget/$name").readText()
            assertFalse(name, source.contains("expiresAtEpochSeconds"))
        }
    }

    private inner class Harness(renew: suspend () -> MobileSession = { renewed }) {
        val spentRefreshTokens = mutableListOf<String>()
        val usedAccessTokens = mutableListOf<String>()
        val store = SessionStore(QuotaCacheTest.InMemorySharedPreferences(), QuotaCacheTest.PlaintextQuotaCacheCipher)
        val authority = SessionAuthority(store, { token -> spentRefreshTokens += token; renew() }, { nowSeconds })
        private val quotaCache = QuotaCache(QuotaCacheTest.InMemorySharedPreferences(), QuotaCacheTest.PlaintextQuotaCacheCipher)
        private val usageCache = DashboardCache(QuotaCacheTest.InMemorySharedPreferences(), QuotaCacheTest.PlaintextQuotaCacheCipher)
        private val lease: SessionSnapshot

        init {
            assertTrue(authority.activate(expired, authority.generation()))
            lease = store.snapshot()
        }

        /** 与 [DashboardRepository] 相同：所有读取先经 [SessionAuthority]。 */
        val repository = object : DashboardDataSource {
            override val isConfigured = true
            override suspend fun restoreSession() = store.load()
            override suspend fun signIn(email: String, password: String): MobileSession = error("unused")
            override suspend fun persistSession(session: MobileSession) = Unit
            override suspend fun clearSession() = error("后台不得登出")
            override suspend fun <T> withFreshSession(
                session: MobileSession,
                read: suspend (MobileSession) -> T
            ): Pair<MobileSession, T> {
                val fresh = authority.ensureFresh(authority.lease(session))
                return fresh to read(fresh)
            }
            override suspend fun fetchStats(session: MobileSession, range: RangeKey, machine: String) =
                withFreshSession(session) { usedAccessTokens += it.accessToken; stats }
        }

        suspend fun refresh() = WidgetRefreshWriter.refresh(
            lease, store,
            object : QuotaDataSource {
                override suspend fun fetchQuotaSnapshots(session: MobileSession): QuotaTransportSnapshot {
                    usedAccessTokens += session.accessToken
                    return snapshot
                }
            },
            repository, quotaCache, usageCache, setOf(RangeKey.Today),
            QuotaCacheWriteIdentity("widget", 1, lease.generation, 0, 0), "UTC", { nowMillis }
        )

        suspend fun quota() = quotaCache.load(QuotaCacheKey("A"), nowMillis)
        suspend fun usage() = usageCache.load(DashboardCacheKey.from("A", DashboardQuery(RangeKey.Today), "UTC", null))
    }
}
