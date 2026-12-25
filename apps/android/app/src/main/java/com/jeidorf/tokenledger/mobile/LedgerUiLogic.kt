package com.jeidorf.tokenledger.mobile

import androidx.annotation.StringRes

/** 外观名称在资源里（ADR-ARCH-310）；枚举保持无 Compose / 无 Resources 依赖。 */
enum class LedgerAppearance(val storedValue: String, @StringRes val labelRes: Int) {
    Dark("dark", R.string.appearance_dark),
    Light("light", R.string.appearance_light),
    EInk("eink", R.string.appearance_eink);

    companion object {
        fun fromStored(
            value: String?,
            fallback: LedgerAppearance = Dark
        ): LedgerAppearance = entries.firstOrNull {
            it.storedValue == value
        } ?: fallback
    }
}

/**
 * Token 口径。**不再带 `label`**（ADR-ARCH-269）：「有效 / 含缓存」两句在 `values/` 与 `values-en/`，
 * 由 `renderLabel(res)` 取。`tokenModeToggle` 是 Modifier 扩展、拿不到资源，两个标签由调用方传参。
 */
internal enum class TokenDisplayMode(val storedValue: String) {
    Effective("effective"),
    // A-Q8（T10.172 Q8）：范围里已有「全部」，Token 口径的这一档改叫「含缓存」，与桌面「概览含缓存」
    // 一致。storedValue 不变，已存的偏好照常读回。
    All("all");

    companion object {
        fun fromStored(value: String?): TokenDisplayMode = entries.firstOrNull {
            it.storedValue == value
        } ?: Effective
    }
}

/**
 * 口径名进资源（ADR-ARCH-240）。`label` 暂时留着给还没迁的调用点用：这一族散在挂件、摆件、趋势与
 * 拆分卡里，逐个迁完再删，免得一次性改 15 处却分不清是哪一处渲染错了。
 */
internal fun TokenDisplayMode.renderLabel(res: android.content.res.Resources): String = res.getString(
    when (this) {
        TokenDisplayMode.Effective -> R.string.token_mode_effective
        TokenDisplayMode.All -> R.string.token_mode_all
    }
)

/** 「有效 Token」「含缓存 Token」：口径名连着单位说。英文两种说法语序不同，所以各有一句整的，不在代码里接。 */
internal fun TokenDisplayMode.renderTokensLabel(res: android.content.res.Resources): String = res.getString(
    when (this) {
        TokenDisplayMode.Effective -> R.string.token_label_effective
        TokenDisplayMode.All -> R.string.token_label_all
    }
)

/** 名字放进句子中间：英文首字母小写（「Switch to effective tokens」），USD 这类缩写原样；中文没有这回事。 */
internal fun String.inSentence(): String =
    if (length > 1 && this[0].isUpperCase() && this[1].isLowerCase()) replaceFirstChar { it.lowercaseChar() } else this

/** 词单独起头时首字母大写；跟在「·」后面或句子里照资源里的小写。 */
internal fun String.atLineStart(): String = replaceFirstChar { it.uppercaseChar() }


internal enum class DashboardLayoutMode { Compact, Standard }

internal fun dashboardLayoutMode(widthDp: Int, fontScale: Float): DashboardLayoutMode =
    if (widthDp < 360 || fontScale >= 1.5f) DashboardLayoutMode.Compact
    else DashboardLayoutMode.Standard

/** Narrow screens and large text move cost onto a separate row. */
internal fun shouldStackDashboardHeroValues(fontScale: Float, widthDp: Int = Int.MAX_VALUE): Boolean =
    widthDp < 360 || fontScale >= 1.5f

/**
 * The share sheet has one extra-long "里程碑" option. Wrap it before large text turns the final
 * option into an undiscoverable clipped scroll target, while keeping the normal 390dp row compact.
 */
internal fun shouldWrapSharePeriodSelector(widthDp: Int, fontScale: Float): Boolean =
    widthDp < 350 || fontScale >= 1.5f

/** Large system text needs a taller bottom rail so labels do not compete with the icon row. */
internal fun dashboardNavigationBarHeightDp(fontScale: Float): Int =
    if (fontScale >= 1.5f) 112 else 96

/**
 * The bottom navigation is a real overlay at large font scales on some OEM
 * Compose surfaces. Keep enough scroll tail for the last card to clear it;
 * this is intentionally a content inset, not a visual font compensation.
 */
internal fun dashboardContentBottomPaddingDp(widthDp: Int, fontScale: Float): Int = when {
    fontScale >= 1.5f -> dashboardNavigationBarHeightDp(fontScale) + 16
    widthDp < 600 -> 88
    else -> 24
}

internal enum class DashboardNavigationPlacement { Hidden, BottomBar, Rail }

internal fun dashboardNavigationPlacement(
    widthDp: Int,
    section: DashboardSection
): DashboardNavigationPlacement = when {
    section == DashboardSection.Entity -> DashboardNavigationPlacement.Hidden
    widthDp >= 600 -> DashboardNavigationPlacement.Rail
    else -> DashboardNavigationPlacement.BottomBar
}

/** Orientation locks are disabled in multi-window so the real window remains the layout oracle. */
internal fun shouldLockSensorLandscape(forceLandscape: Boolean, isInMultiWindowMode: Boolean): Boolean =
    forceLandscape && !isInMultiWindowMode

internal fun shouldConsumeDashboardBack(state: DashboardUiState): Boolean =
    state.section == DashboardSection.Entity && state.navigationStack.isNotEmpty()
