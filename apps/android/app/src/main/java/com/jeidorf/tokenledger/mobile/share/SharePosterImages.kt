package com.jeidorf.tokenledger.mobile.share

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

/*
 * 面板与全屏看图用的海报位图，都在后台画。第一次画要装八套字体，放在界面线程会把面板升起、大图打开的那几帧卡住。
 */

/** 五种版式各一张预览，画的都是 [summary] 这一份。 */
internal class SharePreviews(val summary: ShareSummary, private val images: Map<ShareLayoutKey, ImageBitmap>) {
    operator fun get(layout: ShareLayoutKey): ImageBitmap = images.getValue(layout)
}

/**
 * [summary] 的五张预览。画好了一起换上；没画好之前返回的还是上一份，它画的是谁见 [SharePreviews.summary]。
 * [withdrawn] 时把手里这份撤掉。
 *
 * 换下来的位图不手动回收：它可能还在淡出，画一张回收过的位图会崩；它占的内存随对象一起由系统回收。
 */
@Composable
internal fun rememberSharePreviews(summary: ShareSummary?, withdrawn: Boolean, widthPx: Int): SharePreviews? {
    val context = LocalContext.current
    // 静态预览没有「过一会儿」，当场画好。
    val atOnce = LocalInspectionMode.current
    var previews by remember {
        mutableStateOf(summary?.takeIf { atOnce }?.let { drawSharePreviews(context, it, widthPx) })
    }
    LaunchedEffect(summary, withdrawn, widthPx) {
        if (withdrawn) previews = null
        if (summary == null || previews?.summary == summary) return@LaunchedEffect
        previews = withContext(Dispatchers.Default) {
            drawSharePreviews(context, summary, widthPx) { ensureActive() }
        }
    }
    return previews
}

private fun drawSharePreviews(
    context: Context,
    summary: ShareSummary,
    widthPx: Int,
    beforeEach: () -> Unit = {}
): SharePreviews = SharePreviews(
    summary,
    ShareLayoutKey.entries.associateWith { layout ->
        beforeEach()
        SharePosterRenderer.render(
            context = context,
            summary = summary,
            layout = layout,
            width = widthPx,
            height = widthPx * SHARE_POSTER_HEIGHT / SHARE_POSTER_WIDTH
        ).asImageBitmap()
    }
)

/** 和导出同一支笔、同一个尺寸的大图。画好之前返回空，由调用方先拿预览垫着；数据更新时旧的留到新的画好。 */
@Composable
internal fun rememberFullSharePoster(
    summary: ShareSummary,
    layout: ShareLayoutKey,
    widthPx: Int,
    heightPx: Int
): ImageBitmap? {
    val context = LocalContext.current
    var poster by remember(layout) { mutableStateOf<Bitmap?>(null) }
    LaunchedEffect(summary, layout, widthPx, heightPx) {
        poster = withContext(Dispatchers.Default) {
            SharePosterRenderer.render(context, summary, layout, widthPx, heightPx)
        }
    }
    val shown = poster
    // 大图一张就有十几兆，换下来、关掉时立刻还回去；它不参与淡出，此刻已经没人在画它。
    DisposableEffect(shown) { onDispose { shown?.recycle() } }
    return remember(shown) { shown?.asImageBitmap() }
}
