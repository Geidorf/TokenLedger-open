package com.jeidorf.tokenledger.mobile.ui.dimensions

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.DashboardQuery
import com.jeidorf.tokenledger.mobile.DashboardQueryContract
import com.jeidorf.tokenledger.mobile.DashboardRepository
import com.jeidorf.tokenledger.mobile.MobileSession
import com.jeidorf.tokenledger.mobile.SessionRevokedException
import com.jeidorf.tokenledger.mobile.SupabaseHttpException
import com.jeidorf.tokenledger.mobile.isLegacyCustomRangeRejection
import com.jeidorf.tokenledger.mobile.dimensions.DimensionsAccountChangedException
import com.jeidorf.tokenledger.mobile.dimensions.DimensionsReadFailure
import com.jeidorf.tokenledger.mobile.dimensions.DimensionsSignedOutException
import com.jeidorf.tokenledger.mobile.dimensions.UsageDimensions
import com.jeidorf.tokenledger.mobile.dimensions.UsageDimensionsRepository
import com.jeidorf.tokenledger.mobile.dimensions.UsageDimensionsSource
import com.jeidorf.tokenledger.mobile.dimensions.dashboardDimensionsSessionReader
import com.jeidorf.tokenledger.mobile.dimensions.readForUi
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Fetched
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/**
 * 云端用量维度（会话、账号、Context 构成）。[dimensions] 与 [failure] 都为空表示第一次读还没回来；
 * 两个都有说明这一次没读成，屏上还是上次读到的那份。
 */
internal data class DimensionsFeed(
    val signedIn: Boolean,
    val dimensions: UsageDimensions? = null,
    val failure: DimensionsReadFailure? = null,
    /** [dimensions] 是换查询之前的，这个查询的还没到：留在原位，由页面变淡。 */
    val previous: Boolean = false,
    /** 正在读。只给失败后的「重试」用；屏上已有内容时重读不出声。 */
    val reading: Boolean = false,
    val retry: () -> Unit = {}
) {
    val loading: Boolean get() = signedIn && dimensions == null && failure == null
}

/** 截图与预览注入固定的用量维度，不发网络请求。 */
internal val LocalDimensionsFeedOverride = staticCompositionLocalOf<DimensionsFeed?> { null }

/**
 * 只在用到它的子页可见时读；查询、刷新代次、时区或账号变了就重读。重读不先清空，旧的留在原位等新的到
 * （规则见 [V2Fetched]）；换了账号、或读的时候发现登录已失效，才什么都不留。
 * 旧协程由 LaunchedEffect 取消，迟到结果不能写入新范围。
 */
@Composable
internal fun rememberDimensionsFeed(
    session: MobileSession?,
    query: DashboardQuery,
    active: Boolean,
    refreshKey: Any? = null,
    repository: DashboardRepository? = null,
    source: UsageDimensionsSource = remember { UsageDimensionsRepository() }
): DimensionsFeed {
    LocalDimensionsFeedOverride.current?.let { return it }
    val context = LocalContext.current.applicationContext
    val storedRepository = repository ?: remember(context) { DashboardRepository(context) }
    val reader = remember(storedRepository) { dashboardDimensionsSessionReader(storedRepository) }
    val userId = session?.userId
    val timezone = java.time.ZoneId.systemDefault().id.ifBlank { "UTC" }
    var attempt by remember { mutableIntStateOf(0) }
    var fetched by remember(userId, source, reader) { mutableStateOf(V2Fetched<UsageDimensions, DimensionsReadFailure>()) }
    var reading by remember(userId, source, reader) { mutableStateOf(false) }
    var signedOut by remember(userId, source, reader) { mutableStateOf(false) }
    val asked = query to timezone
    val key = listOf(session, query, timezone, refreshKey, attempt, source, reader)
    LaunchedEffect(active, key) {
        if (!active || session == null || userId == null) return@LaunchedEffect
        reading = true
        var ended = false
        val next = try {
            val canonical = DashboardQueryContract.canonical(query, timezone)
            fetched.read(asked, reader.readForUi(userId) { fresh -> source.fetch(fresh, canonical) })
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Throwable) {
            ended = error.endsSession()
            if (ended) V2Fetched() else fetched.failed(asked, error.dimensionsFailure())
        }
        currentCoroutineContext().ensureActive()
        fetched = next
        signedOut = ended
        reading = false
    }
    return DimensionsFeed(
        signedIn = session != null && !signedOut,
        dimensions = fetched.value,
        failure = fetched.failureFor(asked),
        previous = fetched.isPreviousFor(asked),
        reading = reading,
        retry = { attempt++ }
    )
}

/** 读的时候发现登录已经失效或换了人：手里那份不再属于现在这个人。 */
private fun Throwable.endsSession(): Boolean =
    this is SessionRevokedException || this is DimensionsAccountChangedException || this is DimensionsSignedOutException

private fun Throwable.dimensionsFailure(): DimensionsReadFailure =
    if (this is SupabaseHttpException && isLegacyCustomRangeRejection()) {
        DimensionsReadFailure.NotDeployed
    } else {
        DimensionsReadFailure.classify(this)
    }
