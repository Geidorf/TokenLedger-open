package com.jeidorf.tokenledger.mobile.ui.foundation

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import com.jeidorf.tokenledger.mobile.ledgerMotionEnabled
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * 底部面板，全应用只此一处。一次打开到位，不停在半屏：面板底下那排按钮不用再往上拖才看得见。
 *
 * 下滑、点外面、按返回，面板自己先收下去才说关了；里面的按钮要关它，用 [content] 拿到的 `close`，
 * 走的是同一条路：收下去，收完才移走，再做接着要做的事（打开选中的那一天），两件事不抢着动。
 * 收到一半被手指拖回来就算没关。
 */
@Composable
@OptIn(ExperimentalMaterial3Api::class)
internal fun V2BottomSheet(
    palette: MobileV2Palette,
    onClosed: () -> Unit,
    container: Color = palette.tokens.popover,
    content: @Composable ColumnScope.(close: (then: () -> Unit) -> Unit) -> Unit
) {
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    val motion = ledgerMotionEnabled(palette.isEInk)
    val closed by rememberUpdatedState(onClosed)
    var closing by remember { mutableStateOf<Job?>(null) }
    ModalBottomSheet(
        onDismissRequest = onClosed,
        sheetState = sheet,
        containerColor = container,
        contentColor = palette.text
    ) {
        SystemBarsForSheet(palette)
        content { then ->
            if (closing?.isActive != true) {
                closing = scope.launch {
                    if (motion) sheet.hide()
                    closed()
                    then()
                }
            }
        }
    }
}
