package com.jeidorf.tokenledger.mobile.wallpaper

import java.text.BreakIterator

/**
 * 一句话排成最多两行，每行不超过 [maxWidth]：放不下就在能断的地方折，还放不下才省略句子的尾巴。
 * [ago] 永远写全：「N 秒前」说的是这不是此刻，不能被省略号吃掉。[measure] 量一段字有多宽。
 */
internal fun twoLines(sentence: String, ago: String?, maxWidth: Float, measure: (String) -> Float): List<String> {
    val tail = if (ago == null) "" else " · $ago"
    if (measure(sentence + tail) <= maxWidth) return listOf(sentence + tail)
    val cut = lineBreak(sentence, maxWidth, measure)
    val first = sentence.take(cut).trimEnd()
    val rest = sentence.drop(cut).trimStart()
    if (rest.isEmpty()) return listOfNotNull(first, ago)
    if (measure(rest + tail) <= maxWidth) return listOf(first, rest + tail)
    var keep = rest.length - 1
    while (keep > 0 && measure(rest.take(keep) + "…" + tail) > maxWidth) keep--
    return listOf(first, rest.take(keep).trimEnd() + "…" + tail)
}

/** 第一行在哪断：中文逐字、英文按词；一个词就比一行长时只好从中间断。 */
private fun lineBreak(text: String, maxWidth: Float, measure: (String) -> Float): Int {
    var fits = text.length
    while (fits > 1 && measure(text.take(fits)) > maxWidth) fits--
    if (fits == text.length) return fits
    val words = BreakIterator.getLineInstance().apply { setText(text) }
    val at = if (words.isBoundary(fits)) fits else words.preceding(fits)
    return if (at > 0) at else fits
}
