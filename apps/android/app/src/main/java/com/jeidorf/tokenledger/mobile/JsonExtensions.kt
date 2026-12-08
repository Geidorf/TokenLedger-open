package com.jeidorf.tokenledger.mobile

import org.json.JSONObject

/**
 * JSON 读写的共用辅助。
 *
 * `putNullable` 此前在 `DashboardCache` / `Models` / `QueryContract` / `SupabaseGateway`
 * 各定义一份**逐字相同**的两行（共 43 处调用）。它只有一行逻辑——
 * `put(key, value ?: JSONObject.NULL)`——但四份拷贝意味着：
 * 哪天有人给其中一处加上「空串也写成 NULL」或改成 `remove(key)`，
 * 另外三处不会跟着改，而那类差异只在「某个可选字段恰好为空」时才暴露。
 */
internal fun JSONObject.putNullable(key: String, value: String?): JSONObject =
    put(key, value ?: JSONObject.NULL)
