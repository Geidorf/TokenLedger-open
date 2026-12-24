package com.jeidorf.tokenledger.mobile.ui.controls

import androidx.compose.ui.platform.LocalContext
import com.jeidorf.tokenledger.mobile.toolDisplayName
import com.jeidorf.tokenledger.mobile.TextLookup
import com.jeidorf.tokenledger.mobile.ResourceTextLookup
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.TextButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.jeidorf.tokenledger.mobile.DashboardQuery
import com.jeidorf.tokenledger.mobile.DashboardUiState
import com.jeidorf.tokenledger.mobile.FilterOption
import com.jeidorf.tokenledger.mobile.LedgerAppearance
import com.jeidorf.tokenledger.mobile.LedgerFont
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.StatsData
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Disclosure
import com.jeidorf.tokenledger.mobile.ui.foundation.V2StableChoiceText
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_CONTROL_HEIGHT
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_ICON_TEXT
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Held
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Palette

internal enum class V2FilterSheet { All }

@Composable
internal fun V2FilterSheetContent(
    palette: MobileV2Palette,
    state: DashboardUiState,
    displayedStats: StatsData?,
    onMachineChange: (String) -> Unit,
    onToolChange: (String?) -> Unit,
    onModelChange: (String?) -> Unit,
    onClearFilters: () -> Unit,
    onDone: () -> Unit
) {
    val allMachines = stringResource(R.string.nav_all_devices)
    val res = LocalContext.current.resources
    val resolved = remember(displayedStats, state.query, allMachines, res) {
        v2FilterOptions(displayedStats, state.query, allMachines, ResourceTextLookup(res))
    }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text(
            stringResource(R.string.filter_title),
            color = palette.text,
            fontSize = LedgerFont.title,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() }
        )
        // 只滚动条件区。窄屏、大字或软键盘出现时，清除和完成仍在手边。
        Column(
            modifier = Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                stringResource(
                    if (state.query.search.isNullOrBlank()) R.string.filter_scope_hint
                    else R.string.filter_scope_hint_search
                ),
                color = palette.muted,
                fontSize = LedgerFont.caption
            )
            V2ChoiceSection(
                palette,
                stringResource(R.string.split_dimension_device),
                resolved.machines,
                state.query.machines.toSet(),
                onSelect = { value -> onMachineChange(value) },
                allValue = DashboardQuery.ALL_MACHINES
            )
            V2ChoiceSection(
                palette,
                stringResource(R.string.filter_tools),
                resolved.tools,
                state.query.tools.toSet(),
                onSelect = { onToolChange(it) }
            )
            V2ChoiceSection(
                palette,
                stringResource(R.string.split_dimension_model),
                resolved.models,
                state.query.models.toSet(),
                onSelect = { onModelChange(it) }
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            OutlinedButton(
                onClick = onClearFilters,
                modifier = Modifier.weight(1f).heightIn(min = V2_CONTROL_HEIGHT),
                border = BorderStroke(1.dp, palette.outline)
            ) { Text(stringResource(R.string.filter_clear), color = palette.text) }
            Button(
                onClick = onDone,
                modifier = Modifier.weight(1f).heightIn(min = V2_CONTROL_HEIGHT),
                colors = ButtonDefaults.buttonColors(containerColor = palette.blue, contentColor = palette.onBlue)
            ) { Text(stringResource(R.string.guide_done_action)) }
        }
    }
}

@Composable
internal fun V2FilterSheetPreviewContent(
    appearance: LedgerAppearance,
    state: DashboardUiState,
    displayedStats: StatsData? = state.visibleData
) {
    val palette = remember(appearance) { v2Palette(appearance) }
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(palette.background.copy(alpha = 0.55f)),
        contentAlignment = Alignment.BottomCenter
    ) {
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
            color = palette.raised,
            contentColor = palette.text
        ) {
            V2FilterSheetContent(
                palette = palette,
                state = state,
                displayedStats = displayedStats,
                onMachineChange = {},
                onToolChange = {},
                onModelChange = {},
                onClearFilters = {},
                onDone = {}
            )
        }
    }
}

internal data class V2FilterOptions(
    val machines: List<Pair<String, String>>,
    val tools: List<Pair<String, String>>,
    val models: List<Pair<String, String>>
)

internal fun v2FilterOptions(
    stats: StatsData?,
    query: DashboardQuery = DashboardQuery(),
    allMachinesLabel: String,
    look: TextLookup
): V2FilterOptions {
    val facets = stats?.detailsPage?.availableFilters
    fun options(facet: List<FilterOption>?, fallback: Collection<String>, selected: List<String>) =
        (facet.orEmpty().map { it.value } + fallback + selected).distinct().sorted().map { it to it }
    return V2FilterOptions(
        machines = listOf(DashboardQuery.ALL_MACHINES to allMachinesLabel) +
            options(facets?.machines, stats?.machines.orEmpty(), query.machines)
                .filterNot { it.first == DashboardQuery.ALL_MACHINES },
        tools = options(facets?.tools, stats?.tools?.keys.orEmpty(), query.tools)
            .map { (id, _) -> id to toolDisplayName(id, look) },
        models = options(facets?.models, stats?.models?.keys.orEmpty(), query.models)
    )
}

// 只筛选已返回的候选，不把这里输入的文字当成账本搜索词发送到云端。
internal fun filterChoiceOptions(options: List<Pair<String, String>>, search: String): List<Pair<String, String>> {
    val needle = search.trim()
    if (needle.isEmpty()) return options
    return options.filter { (_, label) -> label.contains(needle, ignoreCase = true) }
}

private const val SHORT_CHOICE_COUNT = 8

@Composable
internal fun V2ChoiceSection(
    palette: MobileV2Palette,
    title: String,
    options: List<Pair<String, String>>,
    selected: Set<String>,
    onSelect: (String) -> Unit,
    allValue: String? = null
) {
    var finding by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf("") }
    val choices = remember(options, search) { filterChoiceOptions(options, search) }
    // 标题与查找框算一格：查找框的上间距写在自己身上，展开和收起时下面的选项平滑让位，不跳一个间距。
    Column {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                title,
                color = palette.text,
                fontWeight = FontWeight.SemiBold,
                fontSize = LedgerFont.label,
                modifier = Modifier.weight(1f).semantics { heading() }
            )
            if (selected.isNotEmpty()) {
                Text(
                    stringResource(R.string.filter_selected_count, selected.size),
                    color = palette.muted,
                    fontSize = LedgerFont.caption
                )
            }
            if (options.size > SHORT_CHOICE_COUNT || finding) {
                TextButton(
                    onClick = {
                        finding = !finding
                        search = ""
                    },
                    modifier = Modifier.heightIn(min = V2_CONTROL_HEIGHT)
                ) {
                    V2StableChoiceText(
                        options = listOf(stringResource(R.string.filter_find, title), stringResource(R.string.filter_find_close)),
                        value = if (finding) stringResource(R.string.filter_find_close) else stringResource(R.string.filter_find, title),
                        style = LocalTextStyle.current.copy(fontSize = LedgerFont.label),
                        color = palette.blue,
                        alignment = Alignment.CenterEnd
                    )
                }
            } else if (options.size > 2 && selected.isEmpty()) {
                Text(stringResource(R.string.filter_more), color = palette.muted, fontSize = LedgerFont.caption)
                Icon(
                    Icons.Default.ChevronRight,
                    contentDescription = null,
                    tint = palette.muted,
                    modifier = Modifier.size(V2_ICON_TEXT)
                )
            }
        }
        // 收起时查找词立刻作废（选项马上回来），框里的字留到框收完再走。
        val shownSearch = rememberV2Held(search, keep = !finding)
        V2Disclosure(palette, finding) {
            val focus = remember { FocusRequester() }
            OutlinedTextField(
                value = shownSearch,
                onValueChange = { if (finding) search = it },
                label = { Text(stringResource(R.string.filter_find_in, title)) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth().padding(top = 12.dp).focusRequester(focus)
            )
            // 点「查找」就是要打字，不用再点一次输入框。
            LaunchedEffect(focus) { focus.requestFocus() }
        }
    }
    val chip: @Composable (Pair<String, String>) -> Unit = { (value, label) ->
        val active = if (value == allValue) selected.isEmpty() else value in selected
        FilterChip(
            selected = active,
            onClick = { onSelect(value) },
            label = {
                Text(
                    label,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            },
            modifier = Modifier.heightIn(min = 48.dp).widthIn(max = 180.dp)
        )
    }
    // 不截掉第 33 项之后的工具或模型。长列表仅组合可见项；更改查找词时回到第一项。
    key(search) {
        when {
            choices.isEmpty() -> Text(
                if (search.isBlank()) stringResource(R.string.filter_none, title)
                else stringResource(R.string.filter_no_match, title),
                color = palette.muted,
                fontSize = LedgerFont.caption
            )
            choices.size > SHORT_CHOICE_COUNT -> LazyRow(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                items(choices, key = { it.first }) { chip(it) }
            }
            else -> Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                choices.forEach { chip(it) }
            }
        }
    }
}
