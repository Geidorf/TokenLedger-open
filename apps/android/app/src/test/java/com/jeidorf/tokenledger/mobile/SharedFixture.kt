package com.jeidorf.tokenledger.mobile

import java.io.File

/**
 * 读仓库根目录下与桌面共用的样例，例如 `sharedFixture("fixtures/token-format-v1/cases.json")`。
 * 从当前目录逐级向上找，Gradle 与离线检查都能找到。
 */
internal fun sharedFixture(path: String): String =
    generateSequence(File("").absoluteFile) { it.parentFile }
        .take(8)
        .map { File(it, path) }
        .firstOrNull { it.isFile }
        ?.readText(Charsets.UTF_8)
        ?: error("找不到 $path（当前目录 ${File("").absolutePath}）")
