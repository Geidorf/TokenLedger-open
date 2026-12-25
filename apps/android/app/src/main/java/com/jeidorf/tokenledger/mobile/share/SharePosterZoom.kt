package com.jeidorf.tokenledger.mobile.share

import kotlin.math.max
import kotlin.math.min

/** 全屏看图时放大到哪、挪到哪：[scale] 倍，图的中心离画面中心 [x]、[y] 像素。 */
internal data class SharePosterZoom(val scale: Float = 1f, val x: Float = 0f, val y: Float = 0f) {

    /**
     * 捏合或拖一下：倍率乘上 [by]，再跟着手挪 [panX]、[panY]。
     * [atX]、[atY] 是两指中点离画面中心多远，图上落在那里的一点始终留在手指下。
     */
    fun pinched(by: Float, atX: Float, atY: Float, panX: Float, panY: Float, frame: SharePosterFrame): SharePosterZoom {
        val zoomed = scaledAround(scale * by, atX, atY)
        return frame.hold(zoomed.copy(x = zoomed.x + panX, y = zoomed.y + panY))
    }

    /** 双击：放大到 [DOUBLE_TAP_SCALE] 倍，图上被点的那一处留在手指下。 */
    fun magnifiedAt(atX: Float, atY: Float, frame: SharePosterFrame): SharePosterZoom =
        frame.hold(scaledAround(DOUBLE_TAP_SCALE, atX, atY))

    /** 走到一半的样子。倍率和位置按同一个分数走，所以手指下的那一点全程不动。 */
    fun towards(target: SharePosterZoom, fraction: Float): SharePosterZoom = SharePosterZoom(
        scale = scale + (target.scale - scale) * fraction,
        x = x + (target.x - x) * fraction,
        y = y + (target.y - y) * fraction
    )

    private fun scaledAround(next: Float, atX: Float, atY: Float): SharePosterZoom {
        val target = next.coerceIn(MIN_SCALE, MAX_SCALE)
        val ratio = target / scale
        return SharePosterZoom(target, x = atX - (atX - x) * ratio, y = atY - (atY - y) * ratio)
    }

    companion object {
        const val MIN_SCALE = 1f
        const val MAX_SCALE = 5f
        const val DOUBLE_TAP_SCALE = 2.5f
    }
}

/** 画面 [width]×[height]，一倍时整张图占 [imageWidth]×[imageHeight]，单位像素。 */
internal data class SharePosterFrame(
    val width: Float,
    val height: Float,
    val imageWidth: Float,
    val imageHeight: Float
) {
    /** 图比画面大的那个方向才挪得动，最多挪到图边：图不会被甩出画面找不回来。 */
    fun hold(zoom: SharePosterZoom): SharePosterZoom {
        val limitX = max(0f, (imageWidth * zoom.scale - width) / 2f)
        val limitY = max(0f, (imageHeight * zoom.scale - height) / 2f)
        return zoom.copy(x = zoom.x.coerceIn(-limitX, limitX), y = zoom.y.coerceIn(-limitY, limitY))
    }

    companion object {
        /** 画面四周留出 [insetX]、[insetY]，把 [posterWidth]×[posterHeight] 的海报完整放进去。 */
        fun fit(
            width: Float,
            height: Float,
            insetX: Float,
            insetY: Float,
            posterWidth: Int,
            posterHeight: Int
        ): SharePosterFrame {
            val fit = min(
                max(0f, width - insetX * 2) / posterWidth,
                max(0f, height - insetY * 2) / posterHeight
            )
            return SharePosterFrame(width, height, posterWidth * fit, posterHeight * fit)
        }
    }
}
