package com.jeidorf.tokenledger.mobile.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.DataUsage
import androidx.compose.material.icons.filled.Speed
import androidx.compose.material.icons.filled.Widgets
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import com.jeidorf.tokenledger.mobile.AppearanceStore
import com.jeidorf.tokenledger.mobile.R
import com.jeidorf.tokenledger.mobile.QuotaCache
import com.jeidorf.tokenledger.mobile.QuotaCacheKey
import com.jeidorf.tokenledger.mobile.SessionStore
import com.jeidorf.tokenledger.mobile.orderedQuotaProvidersForDisplay
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerMaterialTheme
import com.jeidorf.tokenledger.mobile.ui.foundation.LedgerRadius
import com.jeidorf.tokenledger.mobile.ui.foundation.MobileV2Palette
import com.jeidorf.tokenledger.mobile.ui.foundation.SystemBarsForAppearance
import com.jeidorf.tokenledger.mobile.ui.foundation.V2Disclosure
import com.jeidorf.tokenledger.mobile.ui.foundation.V2PrimaryButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2SecondaryButton
import com.jeidorf.tokenledger.mobile.ui.foundation.V2_PRESS_SHAPE
import com.jeidorf.tokenledger.mobile.ui.foundation.rememberV2Lit
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Blend
import com.jeidorf.tokenledger.mobile.ui.foundation.v2Palette
import com.jeidorf.tokenledger.mobile.renderDisplayName

/**
 * 小组件配置 Activity（T8.5a）。桌面添加实例时由系统 AppWidgetHost 拉起：用户选初始模式、
 * 额度 provider、统计范围 → 写 [WidgetConfigStore] → setResult(RESULT_OK) 并首次渲染。
 * 实时路由实例只提供逐实例主题选择，并在保存后主动刷新当前 Glance 实例。
 * 视觉沿用应用 [LedgerMaterialTheme]，深浅色跟随应用外观设置。中途退出（返回键）保持初始
 * setResult(RESULT_CANCELED)，系统不落地实例。
 */
internal class WidgetConfigureActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val appWidgetId = intent?.extras?.getInt(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID

        // 默认取消：只有用户点「保存卡片」才改写为 RESULT_OK。
        setResult(Activity.RESULT_CANCELED, resultIntent(appWidgetId))
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }

        enableEdgeToEdge()
        val appearance = AppearanceStore.load(applicationContext)
        val provider = AppWidgetManager.getInstance(applicationContext)
            .getAppWidgetInfo(appWidgetId)
            ?.provider
        val routingWidget =
            provider == ComponentName(applicationContext, RoutingLiveWidgetReceiver::class.java)
        val lockedMode = providerLockedWidgetMode(provider?.className)
        val initialConfig = WidgetConfigStore
            .load(applicationContext, appWidgetId, defaultMode = lockedMode ?: WidgetMode.BarUsage)
            .let { stored -> lockedMode?.let { stored.copy(mode = it) } ?: stored }

        setContent {
            val palette = remember(appearance) { v2Palette(appearance) }
            SystemBarsForAppearance(window, appearance)
            LedgerMaterialTheme(appearance) {
                Scaffold(
                    modifier = Modifier.fillMaxSize(),
                    containerColor = MaterialTheme.colorScheme.background,
                    contentWindowInsets = WindowInsets.safeDrawing
                ) { insets ->
                    Surface(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(insets)
                            .consumeWindowInsets(insets),
                        color = MaterialTheme.colorScheme.background
                    ) {
                        if (routingWidget) {
                            RoutingWidgetConfigureScreen(
                                palette = palette,
                                initialTheme = initialConfig.theme,
                                onConfirm = { theme ->
                                    confirm(
                                        appWidgetId = appWidgetId,
                                        config = initialConfig.copy(theme = theme),
                                        routingWidget = true
                                    )
                                },
                                onCancel = { finish() }
                            )
                        } else {
                            WidgetConfigureScreen(
                                palette = palette,
                                initialConfig = initialConfig,
                                lockedMode = lockedMode,
                                onConfirm = { config -> confirm(appWidgetId, config) },
                                onCancel = { finish() }
                            )
                        }
                    }
                }
            }
        }
    }

    private fun confirm(appWidgetId: Int, config: WidgetConfig, routingWidget: Boolean = false) {
        if (routingWidget && AppWidgetManager.getInstance(applicationContext)
                .getAppWidgetInfo(appWidgetId)?.provider !=
            ComponentName(applicationContext, RoutingLiveWidgetReceiver::class.java)
        ) {
            finish()
            return
        }
        WidgetConfigStore.save(applicationContext, appWidgetId, config)
        runCatching { WidgetScheduler.ensurePeriodicRefresh(applicationContext) }
        if (routingWidget) {
            // 刷新交给当前实例的广播，保存结果不等待可被 Activity 销毁取消的协程。
            requestRoutingWidgetUpdate(appWidgetId)
            return
        }
        runCatching { WidgetScheduler.enqueueOneTimeRefresh(applicationContext) }
        finishConfirmed(appWidgetId)
    }

    private fun requestRoutingWidgetUpdate(appWidgetId: Int) {
        sendBroadcast(
            Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
                .setComponent(ComponentName(applicationContext, RoutingLiveWidgetReceiver::class.java))
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, intArrayOf(appWidgetId))
        )
        finishConfirmed(appWidgetId)
    }

    private fun finishConfirmed(appWidgetId: Int) {
        setResult(Activity.RESULT_OK, resultIntent(appWidgetId))
        finish()
    }

    private fun resultIntent(appWidgetId: Int): Intent =
        Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
}

@Composable
internal fun RoutingWidgetConfigureScreen(
    palette: MobileV2Palette,
    initialTheme: WidgetThemeMode,
    onConfirm: (WidgetThemeMode) -> Unit,
    onCancel: () -> Unit
) {
    var themeValue by rememberSaveable { mutableStateOf(initialTheme.storageValue) }
    val theme = WidgetThemeMode.fromStorage(themeValue)

    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 20.dp)
        ) {
            Text(
                stringResource(R.string.routing_widget_config_title),
                style = MaterialTheme.typography.headlineLarge,
                color = MaterialTheme.colorScheme.onBackground
            )
            Spacer(Modifier.height(4.dp))
            Text(
                stringResource(R.string.routing_widget_config_subtitle),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            SectionLabel(stringResource(R.string.routing_widget_config_theme_section))
            Column(modifier = Modifier.selectableGroup()) {
                WidgetThemeMode.entries.forEach { option ->
                    val label = stringResource(
                        when (option) {
                            WidgetThemeMode.System -> R.string.routing_widget_config_theme_system
                            WidgetThemeMode.Light -> R.string.routing_widget_config_theme_light
                            WidgetThemeMode.Dark -> R.string.routing_widget_config_theme_dark
                        }
                    )
                    val description = stringResource(
                        when (option) {
                            WidgetThemeMode.System -> R.string.routing_widget_config_theme_system_description
                            WidgetThemeMode.Light -> R.string.routing_widget_config_theme_light_description
                            WidgetThemeMode.Dark -> R.string.routing_widget_config_theme_dark_description
                        }
                    )
                    OptionRow(
                        label = label,
                        description = description,
                        selected = theme == option,
                        onClick = { themeValue = option.storageValue }
                    )
                }
            }
        }

        WidgetConfigureFooter(
            palette = palette,
            cancelLabel = stringResource(R.string.routing_widget_config_cancel),
            saveLabel = stringResource(R.string.routing_widget_config_save),
            onCancel = onCancel,
            onSave = { onConfirm(theme) }
        )
    }
}

private data class ProviderOption(val id: String?, val name: String)

/** 从加密 last-known-good 缓存枚举可选 provider；无会话/无缓存则空表（仅剩「跟随首个」）。 */
private suspend fun loadProviderOptions(context: Context): List<ProviderOption> =
    withContext(Dispatchers.IO) {
        val session = runCatching { SessionStore(context).load() }.getOrNull()
            ?: return@withContext emptyList()
        val decoded = runCatching {
            QuotaCache(context).load(QuotaCacheKey(session.userId), System.currentTimeMillis())
        }.getOrNull() ?: return@withContext emptyList()
        decoded.snapshot.snapshot.providers
            .orderedQuotaProvidersForDisplay()
            .map { ProviderOption(it.providerId, it.renderDisplayName(context.resources)) }
    }

@Composable
private fun WidgetConfigureScreen(
    palette: MobileV2Palette,
    initialConfig: WidgetConfig,
    lockedMode: WidgetMode?,
    onConfirm: (WidgetConfig) -> Unit,
    onCancel: () -> Unit
) {
    val context = LocalContext.current
    var mode by rememberSaveable { mutableStateOf(initialConfig.mode) }
    var range by rememberSaveable { mutableStateOf(initialConfig.range) }
    var providerId by rememberSaveable { mutableStateOf(initialConfig.providerId) }
    var theme by rememberSaveable { mutableStateOf(initialConfig.theme) }
    var showRouting by rememberSaveable { mutableStateOf(initialConfig.showRouting) }

    val providers by produceState(initialValue = emptyList<ProviderOption>()) {
        value = loadProviderOptions(context.applicationContext)
    }

    Column(
        modifier = Modifier.fillMaxSize()
    ) {
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 20.dp)
        ) {
            Text(
                stringResource(R.string.widget_config_title),
                style = MaterialTheme.typography.headlineLarge,
                color = MaterialTheme.colorScheme.onBackground
            )
            Spacer(Modifier.height(4.dp))
            Text(
                if (lockedMode == null) {
                    stringResource(R.string.widget_config_legacy_notice)
                } else {
                    stringResource(R.string.widget_locked_mode, stringResource(lockedMode.labelRes))
                },
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            if (lockedMode == null) {
                SectionLabel(stringResource(R.string.widget_config_section_style))
                Column(modifier = Modifier.selectableGroup()) {
                    configurableWidgetModes(initialConfig.mode).forEach { option ->
                        ModeOptionRow(
                            palette = palette,
                            option = option,
                            selected = mode == option,
                            onClick = { mode = option }
                        )
                        Spacer(Modifier.height(8.dp))
                    }
                }
            }

            SectionLabel(
                    stringResource(R.string.widget_config_section_source),
                    stringResource(R.string.widget_config_section_source_hint)
                )
            Column(modifier = Modifier.selectableGroup()) {
                OptionRow(
                    label = stringResource(R.string.widget_config_all_sources),
                    selected = providerId == null,
                    onClick = { providerId = null }
                )
                providers.forEach { option ->
                    OptionRow(
                        label = option.name,
                        selected = providerId == option.id,
                        onClick = { providerId = option.id }
                    )
                }
            }

            SectionLabel(
                    stringResource(R.string.widget_config_section_range),
                    stringResource(R.string.widget_config_section_range_hint)
                )
            Column(modifier = Modifier.selectableGroup()) {
                WidgetRange.entries.forEach { option ->
                    OptionRow(
                        label = stringResource(option.labelRes),
                        selected = range == option,
                        onClick = { range = option }
                    )
                }
            }

            V2Disclosure(palette, (lockedMode ?: mode) == WidgetMode.QuotaBars) {
                SectionLabel(
                    stringResource(R.string.widget_config_section_routing),
                    stringResource(R.string.widget_config_section_routing_hint)
                )
                ToggleRow(
                    label = stringResource(R.string.widget_config_show_routing),
                    description = stringResource(R.string.widget_config_show_routing_hint),
                    checked = showRouting,
                    onCheckedChange = { showRouting = it }
                )
            }

            SectionLabel(stringResource(R.string.widget_config_section_theme))
            Column(modifier = Modifier.selectableGroup()) {
                WidgetThemeMode.entries.forEach { option ->
                    OptionRow(
                        label = stringResource(option.labelRes),
                        description = stringResource(option.descriptionRes),
                        selected = theme == option,
                        onClick = { theme = option }
                    )
                }
            }
        }

        WidgetConfigureFooter(
            palette = palette,
            cancelLabel = stringResource(R.string.widget_config_cancel),
            saveLabel = stringResource(R.string.widget_config_save),
            onCancel = onCancel,
            onSave = {
                onConfirm(
                    WidgetConfig(
                        mode = lockedMode ?: mode,
                        providerId = providerId,
                        range = range,
                        theme = theme,
                        showRouting = showRouting
                    )
                )
            }
        )
    }
}

/** 底部固定的取消与保存；两种配置页的文案各自传入。 */
@Composable
private fun WidgetConfigureFooter(
    palette: MobileV2Palette,
    cancelLabel: String,
    saveLabel: String,
    onCancel: () -> Unit,
    onSave: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 12.dp)
            .imePadding(),
        horizontalArrangement = Arrangement.End,
        verticalAlignment = Alignment.CenterVertically
    ) {
        V2SecondaryButton(palette, cancelLabel, onCancel)
        Spacer(Modifier.width(12.dp))
        V2PrimaryButton(palette, saveLabel, onSave)
    }
}

@Composable
private fun ModeOptionRow(
    palette: MobileV2Palette,
    option: WidgetMode,
    selected: Boolean,
    onClick: () -> Unit
) {
    val icon: ImageVector = when (option) {
        WidgetMode.MultiRing -> Icons.Default.DataUsage
        WidgetMode.SingleUsage, WidgetMode.MultiBar -> Icons.Default.BarChart
        WidgetMode.BarUsage -> Icons.Default.Widgets
        WidgetMode.QuotaBars -> Icons.Default.Speed
    }
    val colors = MaterialTheme.colorScheme
    // 底、边、图标按同一份选中程度一起变，不各跳各的；右边的单选钮由 M3 自己过渡。
    val lit by rememberV2Lit(palette, selected)
    val shape = RoundedCornerShape(16.dp)
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick),
        shape = shape,
        color = v2Blend(colors.surfaceVariant.copy(alpha = 0.28f), colors.primaryContainer.copy(alpha = 0.32f), lit),
        border = BorderStroke(1.dp, v2Blend(colors.outlineVariant, colors.primary, lit))
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 13.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Surface(
                shape = RoundedCornerShape(LedgerRadius.md),
                color = v2Blend(colors.surfaceVariant, colors.primary.copy(alpha = 0.14f), lit)
            ) {
                Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                    Icon(icon, contentDescription = null, tint = v2Blend(colors.onSurfaceVariant, colors.primary, lit))
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    stringResource(option.labelRes),
                    style = MaterialTheme.typography.titleMedium,
                    color = colors.onSurface,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    stringResource(option.descriptionRes),
                    style = MaterialTheme.typography.bodySmall,
                    color = colors.onSurfaceVariant
                )
            }
            Spacer(Modifier.width(8.dp))
            RadioButton(selected = selected, onClick = null)
        }
    }
}

@Composable
private fun SectionLabel(text: String, description: String? = null) {
    Spacer(Modifier.height(20.dp))
    Text(
        text,
        style = MaterialTheme.typography.titleLarge,
        color = MaterialTheme.colorScheme.onBackground,
        fontWeight = FontWeight.SemiBold
    )
    if (description != null) {
        Spacer(Modifier.height(2.dp))
        Text(
            description,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
    Spacer(Modifier.height(4.dp))
}

@Composable
private fun OptionRow(
    label: String,
    description: String? = null,
    selected: Boolean,
    onClick: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(V2_PRESS_SHAPE)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(vertical = 12.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        // onClick=null：由整行 selectable 处理点击并合并无障碍语义。
        RadioButton(selected = selected, onClick = null)
        Spacer(Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                label,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurface
            )
            if (description != null) {
                Text(
                    description,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

@Composable
private fun ToggleRow(
    label: String,
    description: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(V2_PRESS_SHAPE)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onCheckedChange)
            .padding(vertical = 12.dp, horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                label,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurface
            )
            Text(
                description,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Spacer(Modifier.width(12.dp))
        // onCheckedChange=null：由整行 toggleable 处理点击并合并无障碍语义。
        Switch(checked = checked, onCheckedChange = null)
    }
}
