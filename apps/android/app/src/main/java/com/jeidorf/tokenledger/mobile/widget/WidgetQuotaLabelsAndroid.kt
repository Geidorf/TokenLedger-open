package com.jeidorf.tokenledger.mobile.widget

import android.content.res.Resources
import com.jeidorf.tokenledger.mobile.renderCompactName
import com.jeidorf.tokenledger.mobile.renderCompactWindowLabel
import com.jeidorf.tokenledger.mobile.renderDisplayName

// 挂件行的标签渲染（ADR-ARCH-235）：`WidgetQuotaBars` 保持纯逻辑、不 import Android，
// 由这里把 `Resources` 接上。资源解析成文本发生在写盘之前的这一次映射，与之前的实现一致。

internal fun widgetQuotaLabels(res: Resources): WidgetQuotaLabels = WidgetQuotaLabels(
    providerName = { provider -> provider.renderDisplayName(res) },
    compactProviderName = { provider -> provider.renderCompactName(res) },
    compactWindowLabel = { window, providerName -> window.renderCompactWindowLabel(res, providerName) }
)
