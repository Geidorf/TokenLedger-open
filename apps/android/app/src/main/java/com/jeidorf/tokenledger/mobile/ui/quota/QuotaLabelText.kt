package com.jeidorf.tokenledger.mobile.ui.quota

import android.content.res.Resources
import com.jeidorf.tokenledger.mobile.QuotaHistoryMetadata
import com.jeidorf.tokenledger.mobile.QuotaProviderHeadline
import com.jeidorf.tokenledger.mobile.QuotaProviderStatus
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.renderLabel

// 额度卡的「标题」与「历史元数据」两句：语义在 `LedgerQuotaCardLogic`（纯逻辑、可 JVM 单测），
// 文本在这里由资源渲染（ADR-ARCH-235）。两者分开是为了让逻辑层不 import Android，
// 也让「UI 英文界面下这句话是什么」只由 `values-en/` 决定。

internal fun QuotaProviderHeadline.renderLabel(res: Resources): String = when (this) {
    is QuotaProviderHeadline.ProviderStatus -> status.renderLabel(res)
    QuotaProviderHeadline.CachedSnapshot -> res.getString(R.string.quota_headline_cached_snapshot)
    // 「历史数据」与来源状态的措辞故意同源：同一屏上出现两次时不能一个说「历史」一个说「陈旧」。
    QuotaProviderHeadline.Historical -> QuotaProviderStatus.Stale.renderLabel(res)
    QuotaProviderHeadline.PartialHistory -> res.getString(R.string.quota_headline_partial_history)
    QuotaProviderHeadline.NoData -> res.getString(R.string.quota_headline_no_data)
    QuotaProviderHeadline.Updated -> res.getString(R.string.quota_headline_updated)
}

internal fun QuotaHistoryMetadata.renderLabel(res: Resources): String =
    res.getString(R.string.quota_history_meta, status.renderLabel(res), observedLabel)
