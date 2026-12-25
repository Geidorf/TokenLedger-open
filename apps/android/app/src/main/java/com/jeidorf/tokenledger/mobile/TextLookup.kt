package com.jeidorf.tokenledger.mobile

import android.content.res.Resources
import androidx.annotation.PluralsRes
import androidx.annotation.StringRes

/**
 * 纯逻辑层的取文本通道（ADR-ARCH-302）。
 *
 * 有些函数既要保持「无 Compose、可在 JVM 单测里穷举」的性质，又要吐出**可翻译**的句子
 * （`dashboardRangeLabel`、widget 的几个读屏构造器）。直接传 `Resources` 会让这层依赖 Android 运行时，
 * 而 JVM 单测里的 `Resources` 来自 `android.jar` 桩，**每个方法都 `throw Stub!`**，
 * 于是这些「断言整句」的测试就再也写不出来（ADR-ARCH-301 记录的正是这个死结）。
 *
 * 所以这一层只认一个自己的窄接口：生产环境用 [ResourceTextLookup] 包住真的 `Resources`，
 * 测试用一张「资源 id → 文案」的表。两种实现都不含 Compose 依赖。
 */
internal interface TextLookup {
    fun text(@StringRes id: Int): String

    fun text(@StringRes id: Int, vararg args: Any): String

    /** 名词跟着数目变的句子（英文「1 day / 2 days」）：[quantity] 只用来挑句式，要写出来的数照常放进 [args]。 */
    fun count(@PluralsRes id: Int, quantity: Int, vararg args: Any): String
}

/** 账本里的数是 [Long]，挑句式只要分得清是不是一个。 */
internal fun pluralQuantity(value: Long): Int = value.coerceIn(0L, Int.MAX_VALUE.toLong()).toInt()

/** 生产实现：直接转发到 [Resources]。 */
internal class ResourceTextLookup(private val res: Resources) : TextLookup {
    override fun text(id: Int): String = res.getString(id)

    override fun text(id: Int, vararg args: Any): String = res.getString(id, *args)

    override fun count(id: Int, quantity: Int, vararg args: Any): String = res.getQuantityString(id, quantity, *args)
}

/**
 * 测试实现：id → 模板。占位符按 `%1$s` / `%2$d` 的序号代入，够这些函数用。
 * 带数目的句子中文只有一种，和普通句子放在一起；英文的单数写法另放在 [singular]。
 */
internal class MapTextLookup(
    private val entries: Map<Int, String>,
    private val singular: Map<Int, String> = emptyMap()
) : TextLookup {
    override fun text(id: Int): String = collapsePercent(requireNotNull(entries[id]) { "missing fixture text for resource id=$id" })

    override fun text(id: Int, vararg args: Any): String =
        collapsePercent(fill(requireNotNull(entries[id]) { "missing fixture text for resource id=$id" }, args))

    override fun count(id: Int, quantity: Int, vararg args: Any): String =
        singular[id]?.takeIf { quantity == 1 }?.let { collapsePercent(fill(it, args)) } ?: text(id, *args)

    /** `getString` 会把 `%%` 还原成一个百分号（ADR-ARCH-290），替身必须一致。 */
    private fun collapsePercent(value: String): String = value.replace("%%", "%")

    private fun fill(template: String, args: Array<out Any>): String {
        var out = template
        args.forEachIndexed { index, value ->
            val slot = "%${index + 1}\$"
            val marker = Regex(Regex.escape(slot) + "[sd]")
            out = marker.replace(out, Regex.escapeReplacement(value.toString()))
        }
        return out
    }
}
