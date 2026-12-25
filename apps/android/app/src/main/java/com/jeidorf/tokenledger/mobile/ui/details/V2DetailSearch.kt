package com.jeidorf.tokenledger.mobile.ui.details

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.LedgerType
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSize
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerSpace
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2StableChoiceText
import com.jeidorf.tokenledger.mobile.ui.foundation.V2TextButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_INLINE

internal enum class DetailSearchHintKind { Aggregate, Session }

/** 云端小时聚合没有单次会话，搜索提示不能承诺会话。JVM 单测只断种类，措辞在资源里。 */
internal fun detailSearchHintKind(granularity: String): DetailSearchHintKind =
    if (v2DetailIsCloudAggregate(granularity)) DetailSearchHintKind.Aggregate
    else DetailSearchHintKind.Session

internal fun detailSearchHintRes(granularity: String): Int = when (detailSearchHintKind(granularity)) {
    DetailSearchHintKind.Aggregate -> R.string.detail_search_hint_aggregate
    DetailSearchHintKind.Session -> R.string.detail_search_hint
}

/** 已应用的条件可一键清除。编辑成新词时按钮重新变为搜索。 */
internal fun detailSearchCanClear(current: String?, draft: String): Boolean =
    !current.isNullOrBlank() && (draft.isBlank() || draft.trim() == current.trim())

@Composable
internal fun V2DetailSearch(
    palette: MobileV2Palette,
    current: String?,
    granularity: String,
    onSearchChange: (String?) -> Unit
) {
    // 打了一半的词连同它对着的条件一起存着：滚出去再回来、转屏之后还在；条件在别处换了或清了，就按新的来。
    var typed by rememberSaveable { mutableStateOf(current.orEmpty() to current) }
    val draft = if (typed.second == current) typed.first else current.orEmpty()
    val focus = LocalFocusManager.current
    val res = LocalContext.current.resources
    val hint = res.getString(detailSearchHintRes(granularity))
    val clear = detailSearchCanClear(current, draft)
    val enabled = clear || draft.isNotBlank()
    fun submit(query: String?) {
        focus.clearFocus()
        typed = query.orEmpty() to current
        onSearchChange(query)
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 50.dp)
            .clip(RoundedCornerShape(LedgerRadius.md))
            .background(palette.surface)
            .padding(start = LedgerSpace.md, end = LedgerSpace.xs),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Icon(Icons.Default.Search, contentDescription = null, tint = palette.faint, modifier = Modifier.size(V2_ICON_INLINE))
        Spacer(Modifier.width(LedgerSpace.sm))
        BasicTextField(
            value = draft,
            onValueChange = { typed = it to current },
            modifier = Modifier.weight(1f).semantics {
                contentDescription = res.getString(R.string.detail_search_a11y)
            },
            singleLine = true,
            textStyle = LedgerType.body.copy(color = palette.text),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(
                // 键盘上的搜索始终提交当前输入，不能因为和当前筛选相同就清空。
                onSearch = { submit(draft.trim().ifEmpty { null }) }
            ),
            decorationBox = { input ->
                Box(
                    Modifier.fillMaxWidth().heightIn(min = LedgerSize.touchTarget),
                    contentAlignment = Alignment.CenterStart
                ) {
                    if (draft.isEmpty()) {
                        Text(hint, Modifier.clearAndSetSemantics { }, color = palette.muted, style = LedgerType.meta)
                    }
                    input()
                }
            }
        )
        V2TextButton(
            enabled = enabled,
            onClick = { submit(if (clear) null else draft.trim()) },
            modifier = Modifier.heightIn(min = LedgerSize.touchTarget)
        ) {
            // 「搜索」与「清除」占同一个槽：打字时右边的按钮不变宽，输入框也不跟着缩。
            V2StableChoiceText(
                options = listOf(res.getString(R.string.detail_search_action), res.getString(R.string.detail_search_clear)),
                value = res.getString(if (clear) R.string.detail_search_clear else R.string.detail_search_action),
                style = LedgerType.label,
                color = if (enabled) palette.blue else palette.faint
            )
        }
    }
}
