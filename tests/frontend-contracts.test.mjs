import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { invoke } from '@tauri-apps/api/core';
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import { evaluateChartBundle } from '../scripts/bundle-budget.mjs';
import { validateCommitSubject } from '../scripts/check-commit-message.mjs';
import { isFullGitSha } from '../scripts/check-docs.mjs';
import { createVisibleStatsReconciler, subscribeThenReconcile } from '../src/utils/statsRefreshSubscription.ts';
import { nextThemeMode, resolveEffectiveTheme } from '../src/hooks/useTheme.ts';
import { isCloudComparisonBaselineUnverified } from '../src/utils/comparisonBaseline.ts';
import {
  cloudSyncDisabledReason,
  cloudSyncRecoveryCopy,
  shouldShowDeviceDistribution,
  statsErrorRecoveryCopy,
} from '../src/components/DashboardTab.tsx';
import { rangeControlLabel } from '../src/utils/rangeDisplay.ts';
import { heldRangeNoticeCopy } from '../src/utils/heldRangeNotice.ts';
import { detailActionCopy } from '../src/components/LogsTable.tsx';
import { findSettingsDestinations, SETTINGS_DESTINATIONS } from '../src/utils/settingsNavigation.ts';
import {
  DEFAULT_TRAY_HOVER_DELAY_MS,
  TRAY_HOVER_DELAY_CHOICES,
  TRAY_HOVER_DELAY_MAX_MS,
  WIDGET_LAYOUTS,
  WIDGET_RANGES,
  WIDGET_THEMES,
  parseTrayHoverDelay,
  selectWidgetQuota,
  widgetConfigFromSettings,
} from '../src/utils/widgetConfig.ts';
import { cloudSidebarStatusCopy } from '../src/components/Sidebar.tsx';
import { assignToolChartSlots, colorsForToolsInView, toolChartSlot } from '../src/types.ts';
import { getChartThemeTokens } from '../src/utils/chartTheme.ts';
import { MetricsGridView } from '../src/components/MetricsGrid.tsx';
import { YearHeatmap } from '../src/components/YearHeatmap.tsx';
import {
  FALLBACK_CLI_NAME,
  companyQuotaWindowLabel,
  providerEmptyStateLabel,
  quotaProviderHasRenderableWindows,
  quotaWindowDisplayLabel,
  quotaWindowState,
  selectCompanyQuotaWindows,
} from '../src/utils/quotaDisplay.ts';
import { isCompanyQuotaProvider } from '../src/utils/quotaProviders.ts';
import { providerDisplayName } from '../src/utils/quotaOverview.ts';
import { orphanedCustomQuotaProviders } from '../src/utils/quotaSourceView.ts';
import {
  capabilityActionLabel,
  firstSyncActionHint,
  firstSyncActionLabel,
} from '../src/components/settings/CloudAccountSection.tsx';
import { settingsNavigationStatus } from '../src/utils/settingsNavigation.ts';
import { installDevMockTauri } from '../src/devMockTauri.ts';
import { DEFAULT_SETTINGS } from '../src/types.ts';
import { downloadVisualDigest, generateVisualDigestHtml } from '../src/utils/reportExport.ts';
import { rangeDisplayName } from '../src/utils/rangeDisplay.ts';
import { modelCostDistribution, splitModelCacheRead } from '../src/utils/modelDistribution.ts';
import { SHARE_CARD_HEIGHT, SHARE_CARD_WIDTH, SHARE_LAYOUTS, shareLayoutText } from '../src/utils/shareCardRenderer.ts';
import { cacheDetailMetrics, provenCacheReuse, resolveCacheBreakdown } from '../src/utils/cacheDisplay.ts';
import {
  handleWindowDragDoubleClick,
  handleWindowDragMouseDown,
  isWindowGesture,
} from '../src/components/AppHeader.tsx';
import {
  beginRequest,
  classifyCloudFailure,
  clearCloudStatsSnapshots,
  cloudStatsIdentity,
  deriveTrendComparison,
  describeTrendPeakShift,
  escapeHtml,
  focusWrapTarget,
  hasCloudCapability,
  invalidateRequest,
  isCurrentRequest,
  isMacPlatform,
  isStatsV2Capable,
  isSuccessfulCloudSyncResult,
  isUnavailableEnvelope,
  matchesLiteralQuerySearch,
  mergeUsageDetails,
  normalizeEntitySelector,
  normalizeStatsQuery,
  parseQuotaProviderEnvelopes,
  parseQuotaSyncStatus,
  quotaClearErrorFeedback,
  quotaClearFeedback,
  quotaSyncNowFeedback,
  parseStatsDataContract,
  queryEchoMatches,
  filtersForEntityDrilldown,
  scopeMachineSelection,
  quotaStatusAllowsValues,
  sameStatsSnapshot,
  statsSnapshotKey,
  shouldRefreshVisibleQuotas,
  showsMacDynamicBackgroundControls,
  showsWindowsLockscreenControls,
  validateQuotaAction,
  validateQuotaProviderEnvelopeStructure,
  validateQuotaWindowTimeline,
  validateQuotaWindowValues,
  validateCloudConnectionConfig,
  validateCloudCredentials,
  normalizeCloudOrigin,
  resolveWallpaperConsentSettings,
} from '../src/utils/frontendContracts.ts';

// 仓库在 Windows 上以 CRLF 检出（core.autocrlf=true，且没有 .gitattributes 归一化），
// 而下面的源码契约大量使用硬编码换行符字面量。不归一化的话，同一份提交在 Linux CI
// 上是绿的、在 Windows 开发机上必红——门禁会因此在半数机器上失信（2026-08-23 实测
// 本机 5 条失败里有 2 条纯属换行符差异）。断言只表达「源码写成什么样」，不表达
// 「检出用了哪种换行符」。
/**
 * 模型费用分布面板的样式表。`.model-cost-*` / `.model-cache-*` 的规则已从 `index.css`
 * 迁进这个文件，由组件自己 import（面板出现时样式随之加载）。断点内的规则也在这里，
 * 因此下面的断言要在这份文本里切片，而不是在全局样式表里找。
 */
function readModelCostStyles() {
  return readSource(path.join(process.cwd(), 'src', 'styles', 'modelCostDistribution.css'));
}

function readSource(target) {
  return fs.readFileSync(target, 'utf8').replaceAll('\r\n', '\n');
}

/**
 * 取 `startMarker` 与 `endMarker` 之间的文本。
 *
 * 为什么不用「先 indexOf 再 slice」的写法：任一锚点缺失时 `indexOf` 返回 -1，
 * `slice` 会把它当成「从倒数第一个字符开始」或「切到倒数第一个字符」——切片悄悄变成空串或整段，
 * 后面的 `includes` 断言照样能过。这里把两个锚点都变成硬前提。
 */
function between(text, startMarker, endMarker) {
  const start = anchorIndex(text, startMarker);
  const end = anchorIndex(text.slice(start), endMarker) + start;
  return text.slice(start, end);
}

/** 同上，但从 `marker` 一直取到文本末尾。 */
function tailFrom(text, marker) {
  return text.slice(anchorIndex(text, marker));
}

/**
 * 取锚点下标，锚点不存在时直接失败。
 *
 * `indexOf` 找不到返回 -1，而「A 在 B 之前」（`a < b`）在 a 或 b 为 -1 时**可能恒真**——
 * 锚点一改名，断言就静默变成永远通过：ADR-ARCH-028 里那处 `dashboard-grid` 就是这样失效的。
 * 任何用 `indexOf` 结果做先后比较的地方都应先经过这个助手。
 */
function anchorIndex(haystack, marker, label = marker) {
  const index = haystack.indexOf(marker);
  assert.ok(index >= 0, `定位锚点不存在：${label}`);
  return index;
}

// 订阅额度设置页的文案在 zh.ts 里；只查文字是否还在时，把两份源码拼在一起读。
/**
 * 额度面板的「一个校验路径」现在跨两个文件：纯语义在 `src/utils/quotaDisplay.ts`，
 * 渲染在 `src/components/QuotaPanel.tsx`。断言要跨两者读取，才既能守住语义不回流组件，
 * 也不会因为拆分而误报「实现消失」。
 */
function readQuotaPanelWithDisplay() {
  return [
    readSource(path.join(process.cwd(), 'src', 'components', 'QuotaPanel.tsx')),
    readSource(path.join(process.cwd(), 'src', 'utils', 'quotaDisplay.ts')),
  ].join('\n');
}

/**
 * 额度设置界面的全部源码：页面主体、来源状态卡、余额卡、实验套餐卡与中文文案。
 *
 * 这些守卫断言的是「设置页里存在这条行为」，不是「它在哪个文件里」。页面按来源拆成多个
 * 组件之后，只读 `QuotaSection.tsx` 会让守卫静默失效（读到的是搬空后的文件）。
 */
function readQuotaSectionWithCopy() {
  const settingsDir = path.join(process.cwd(), 'src', 'components', 'settings');
  const hooksDir = path.join(process.cwd(), 'src', 'hooks');
  return [
    ...['QuotaSection.tsx', 'QuotaLocalSourceCard.tsx', 'QuotaSourceStatus.tsx', 'QuotaBalanceCard.tsx', 'QuotaExperimentalPlansCard.tsx']
      .map((name) => readSource(path.join(settingsDir, name))),
    // 额度设置的状态已按资源拆进 hooks（ADR-ARCH-099）。这里断言的是「界面会怎样」，
    // 而实现可能落在组件里也可能落在 hook 里，所以读整个语义集合而不是一份清单。
    ...fs.readdirSync(hooksDir)
      .filter((name) => /^useQuota.*\.ts$/.test(name) && !name.endsWith('.test.ts'))
      .sort()
      .map((name) => readSource(path.join(hooksDir, name))),
    readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')),
  ].join('\n');
}


test('task log SHA validation rejects annotations, abbreviations, and placeholders', () => {
  assert.equal(isFullGitSha('fee429c7624c7c2bc2fdcacd1e5841e5f62bbef8'), true);
  assert.equal(isFullGitSha('fee429c'), false);
  assert.equal(isFullGitSha('fee429c7624c7c2bc2fdcacd1e5841e5f62bbef8（第二轮）'), false);
  assert.equal(isFullGitSha('pending'), false);
});

test('首个云端同步的禁用态解释下一步，而不是留下无原因的主按钮', () => {
  assert.equal(firstSyncActionHint({ authenticated: false, capabilityVerified: false }, false), '请先登录云端账户');
  assert.equal(firstSyncActionHint({ authenticated: true, capabilityVerified: false }, false), '请先验证 Stats v2');
  assert.equal(firstSyncActionHint({ authenticated: true, capabilityVerified: true }, true), '正在同步，请稍候');
  assert.equal(firstSyncActionHint({ authenticated: true, capabilityVerified: true }, false), null);
  assert.equal(firstSyncActionLabel({ firstSyncCompleted: false }, false), '执行首次同步');
  assert.equal(firstSyncActionLabel({ firstSyncCompleted: true }, false), '同步最新数据');
  assert.equal(firstSyncActionLabel({ firstSyncCompleted: true }, true), '同步中');
  assert.equal(capabilityActionLabel({ capabilityVerified: false, validating: false }), '验证 Stats v2');
  assert.equal(capabilityActionLabel({ capabilityVerified: true, validating: false }), '重新验证 Stats v2');
  assert.equal(capabilityActionLabel({ capabilityVerified: true, validating: true }), '验证中');
});

test('云端看板恢复文案区分未登录与已登录待验证', () => {
  assert.deepEqual(
    cloudSyncRecoveryCopy({ authenticated: false, capabilityVerified: false }),
    { title: '先登录云端账户，再同步本机数据', description: '当前设备尚未建立云端会话，请先在设置中登录。' },
  );
  assert.deepEqual(
    cloudSyncRecoveryCopy({ authenticated: true, capabilityVerified: false }),
    { title: '先验证 Stats v2，再同步本机数据', description: '云端能力尚未确认，请先完成设置中的验证步骤。' },
  );
  assert.equal(cloudSyncRecoveryCopy({ authenticated: true, capabilityVerified: true }), null);
});

test('云端同步禁用原因按登录、能力验证和进行中状态收敛', () => {
  assert.equal(
    cloudSyncDisabledReason({ authenticated: false, capabilityVerified: false, busy: false }),
    '请先在设置与云端登录云端账户',
  );
  assert.equal(
    cloudSyncDisabledReason({ authenticated: true, capabilityVerified: false, busy: false }),
    '请先在设置与云端完成 Stats v2 验证',
  );
  assert.equal(
    cloudSyncDisabledReason({ authenticated: true, capabilityVerified: true, busy: true }),
    null,
  );
  assert.equal(
    cloudSyncDisabledReason({ authenticated: true, capabilityVerified: true, busy: false }),
    null,
  );
});

test('明细加载、搜索和分页入口暴露准确的进行中文案', () => {
  assert.deepEqual(detailActionCopy('retry', false), {
    busy: false,
    label: '重新加载',
    ariaLabel: '重新加载消耗明细',
  });
  assert.deepEqual(detailActionCopy('retry', true), {
    busy: true,
    label: '加载中…',
    ariaLabel: '正在加载消耗明细',
  });
  assert.deepEqual(detailActionCopy('search', true), {
    busy: true,
    label: '应用中…',
    ariaLabel: '正在应用明细搜索',
  });
  assert.deepEqual(detailActionCopy('loadMore', false), {
    busy: false,
    label: '加载更多',
    ariaLabel: '加载更多消耗明细',
  });
  assert.deepEqual(detailActionCopy('loadMore', true), {
    busy: true,
    label: '正在加载…',
    ariaLabel: '正在加载下一页消耗明细',
  });
});

test('本地与云端统计失败都保留可信快照并提供就地恢复语义', () => {
  assert.deepEqual(
    statsErrorRecoveryCopy('local', '加载本地数据失败: 读取超时', 'load'),
    { title: '本地刷新失败，仍在显示最近一次可信数据', description: '加载本地数据失败: 读取超时' },
  );
  assert.deepEqual(
    statsErrorRecoveryCopy('cloud', '网络暂时不可用'),
    { title: '云端刷新失败，仍在显示当前范围最后一次可信数据', description: '网络暂时不可用' },
  );
  assert.equal(statsErrorRecoveryCopy('local', '   '), null);
});

test('额度失败在长趋势内容前提供可执行恢复入口', () => {
  const dashboard = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(dashboard, /function QuotaRecoveryCue\([\s\S]*className="quota-recovery-cue cloud-recovery-banner"/);
  assert.match(dashboard, /className="quota-recovery-cue cloud-recovery-banner"[\s\S]*role="region"[\s\S]*aria-label=\{t\('dashboard\.quota\.recoveryAria'\)\}/);
  assert.match(dashboard, /<Disclosure open=\{[^>]*Boolean\(quotaError\)\}>\s*<QuotaRecoveryCue[\s\S]*onRefresh=\{onRefreshQuotas\}[\s\S]*onOpenSettings=\{onOpenQuotaSettings\}/);
  assert.match(dashboard, /dashboard\.quota\.unavailableHint/);
  assert.match(css, /\.quota-recovery-cue \{[\s\S]*display: flex;[\s\S]*var\(--color-danger-soft-bg\)/);
  assert.match(css, /@media \(max-width: 600px\)[\s\S]*?\.quota-recovery-cue \{[\s\S]*display: flex;/);
});

// App 整壳没有渲染测试台，这两处接线只能按源码核；useStats 自己的行为由 useStats.test.ts 守。
test('App 把看板重试接到带提示的 loadStats，登出后重新取数', () => {
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  assert.match(app, /onRetryStats=\{\(\) => void statsHook\.loadStats\(\)\}/);
  const lifecycle = readSource(path.join(process.cwd(), 'src', 'hooks', 'useCloudLifecycle.ts'));
  assert.match(lifecycle, /resetCloudViews\(\);[\s\S]*void loadStats\(\);/);
});

test('窄屏额度连续列表把指标移到来源身份下方，并在最窄宽度改为单列', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /@container quota-panel \(max-width: 640px\) \{[\s\S]*?\.quota-card-header \{ grid-column: 1; \}[\s\S]*?\.quota-window-list \{ grid-column: 1 \/ -1;/);
  assert.match(css, /@container quota-panel \(max-width: 300px\) \{[\s\S]*?\.quota-window-list \{ grid-template-columns: 1fr;/);
});

test('额度刷新失败保留上次来源快照并给出重试语义', () => {
  const quota = readSource(path.join(process.cwd(), 'src', 'components', 'QuotaPanel.tsx'));
  const dashboard = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  const quotaHook = readSource(path.join(process.cwd(), 'src', 'hooks', 'useQuota.ts'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(quota, /const hasProviderSnapshot = providers\.length > 0;/);
  assert.match(quota, /\{\(!error \|\| showRecoveryActions\) && \([\s\S]*aria-label=\{quotaRefreshAriaLabel\}[\s\S]*\{error && \([\s\S]*className="quota-panel-error" role="alert"[\s\S]*<span>\{error\}<\/span>[\s\S]*hasProviderSnapshot[\s\S]*t\('quota\.error\.snapshot'\)[\s\S]*t\('quota\.error\.check'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'quota\.error\.snapshot': '仍显示上次读取到的来源结果。'[\s\S]*'quota\.error\.check': '检查额度来源'/);
  assert.doesNotMatch(quota, /className="quota-panel-error-actions"[\s\S]*quota\.refresh'/);
  assert.match(quotaHook, /setQuotaError\(formatQuotaLoadError\(err\)\);/);
  assert.equal((dashboard.match(/showRecoveryActions=\{false\}/g) || []).length, 2);
  assert.match(quota, /\{providers\.length === 0 && loading \?/);
  assert.doesNotMatch(quota, /\{error \? \([\s\S]*quota-panel-loading/);
  assert.match(css, /\.quota-panel-error \{[\s\S]*overflow-wrap: anywhere;[\s\S]*white-space: normal;/);
  assert.match(css, /\.quota-panel-error-detail \{[\s\S]*color: var\(--color-text-secondary\)/);
  assert.match(css, /\.quota-panel-error-actions \{[\s\S]*flex-wrap: wrap;/);
});

test('数据库信息失败保留上次快照并明确刷新恢复路径', () => {
  const settings = readSource(path.join(process.cwd(), 'src', 'hooks', 'useDataMaintenance.ts'));
  const dataHelp = readSource(path.join(process.cwd(), 'src', 'components', 'settings', 'DataHelpSection.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(settings, /const \[dbInfoError, setDbInfoError\] = useState\(''\);/);
  assert.match(settings, /setDbInfoError\(''\);[\s\S]*setDbInfo\(await invoke<DbInfo>\('get_db_info'\)\)/);
  // 文案归 i18n（ADR-ARCH-115）：断言用的是哪条键。
  assert.match(settings, /const errorMessage = t\('settingsHook\.read\.dbFailed', \{ error: causeText\(err\) \}\);[\s\S]*setDbInfoError\(errorMessage\);/);
  assert.match(dataHelp, /dbInfoError: string;/);
  assert.match(dataHelp, /const hasDbInfoSnapshot = dbInfo !== null;/);
  assert.match(dataHelp, /className="settings-data-error" role="alert"[\s\S]*dataHelp\.dbCard\.staleHint/);
  assert.match(css, /\.settings-data-error \{[\s\S]*overflow-wrap: anywhere;/);
  assert.match(css, /\.settings-data-error-detail \{[\s\S]*color: var\(--color-text-secondary\)/);
});

test('统计恢复错误详情在窄屏可收缩并对长路径任意断行', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.cloud-recovery-banner > div:first-child\s*\{[\s\S]*min-inline-size:\s*0;/);
  assert.match(css, /\.cloud-recovery-banner span\s*\{[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;/);
  assert.match(css, /\.empty-panel\.details-state-error > div:nth-child\(2\)\s*\{[\s\S]*min-inline-size:\s*0;[\s\S]*max-inline-size:\s*min\(100%,\s*56rem\);/);
  assert.match(css, /\.empty-panel\.details-state-error p\s*\{[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;/);
});

test('统计恢复动作在重试期间暴露忙碌语义并更新可见动作文案', () => {
  const dashboard = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  assert.match(dashboard, /const statsRecoveryBusy = statsErrorAction === 'scan' \? scanBusy : statsLoading;/);
  assert.match(dashboard, /const statsRecoveryBusyLabel = [^;]*dashboard\.action\.scanning[^;]*dashboard\.action\.cloudLoading/);
  assert.match(dashboard, /now=\{statsRecoveryBusy && \{ text: statsRecoveryBusyLabel \}\}>\{statsRecoveryLabel\}<\/ActionLabel>/);
  assert.match(dashboard, /role="alert" aria-busy=\{statsRecoveryBusy\}/);
  assert.match(dashboard, /disabled=\{statsRecoveryBusy\}/);
});

test('侧栏云端状态区分待验证与待首次同步', () => {
  assert.deepEqual(
    cloudSidebarStatusCopy({ authenticated: true, capabilityVerified: true, ready: true, pendingUploads: 12, statusKnown: false }),
    { label: '本地就绪 · 云端状态待检查', compactLabel: '待检查' },
  );
  assert.deepEqual(
    cloudSidebarStatusCopy({ authenticated: false, capabilityVerified: false, ready: false, pendingUploads: 12 }),
    { label: '本地就绪 · 云端未登录', compactLabel: '未登录' },
  );
  assert.deepEqual(
    cloudSidebarStatusCopy({ authenticated: true, capabilityVerified: false, ready: false, pendingUploads: 12 }),
    { label: '云端账户已登录 · 待完成验证', compactLabel: '待验证' },
  );
  assert.deepEqual(
    cloudSidebarStatusCopy({ authenticated: true, capabilityVerified: true, ready: false, pendingUploads: 12 }),
    { label: '云端账户已登录 · 待首次同步', compactLabel: '待同步' },
  );
  assert.deepEqual(
    cloudSidebarStatusCopy({ authenticated: true, capabilityVerified: true, ready: true, pendingUploads: 12 }),
    { label: '云端可用 · 12 条待上传', compactLabel: '待上传' },
  );
  assert.deepEqual(
    cloudSidebarStatusCopy({ authenticated: true, capabilityVerified: true, ready: true, pendingUploads: 0 }),
    { label: '本地就绪 · 云端可用', compactLabel: '云端可用' },
  );
});

test('设置目录只从真实状态生成可执行的分区徽标', () => {
  const base = {
    cloud: { configured: true, authenticated: true, capabilityVerified: false, firstSyncCompleted: false },
    quotaSyncStatus: { enabled: false, state: 'disabled' },
    quotaProviders: [],
    appSettings: {
      quota_codex_local_enabled: false,
      quota_claude_enabled: false,
      quota_antigravity_local_enabled: false,
      wallpaper_consent_version: 1,
      wallpaper_desktop_enabled: false,
      wallpaper_lockscreen_enabled: false,
      autostart_enabled: false,
      start_minimized: false,
    },
    pricing: { error: '', dirty: false },
    dbInfo: { unsyncedRecords: 12 },
    dbInfoError: '',
  };
  assert.deepEqual(settingsNavigationStatus('settings-cloud', base), { label: '待验证', tone: 'attention' });
  assert.deepEqual(settingsNavigationStatus('settings-data', base), { label: '先验证 · 12条', tone: 'attention' });
  assert.deepEqual(settingsNavigationStatus('settings-data', {
    ...base,
    cloud: { configured: false, authenticated: false, capabilityVerified: false, firstSyncCompleted: false },
  }), { label: '先配置 · 12条', tone: 'attention' });
  assert.deepEqual(settingsNavigationStatus('settings-data', {
    ...base,
    cloud: { configured: true, authenticated: false, capabilityVerified: false, firstSyncCompleted: false },
  }), { label: '先登录 · 12条', tone: 'attention' });
  assert.deepEqual(settingsNavigationStatus('settings-data', {
    ...base,
    cloud: { configured: true, authenticated: true, capabilityVerified: true, firstSyncCompleted: false },
  }), { label: '首次同步 · 12条', tone: 'attention' });
  assert.deepEqual(settingsNavigationStatus('settings-data', {
    ...base,
    cloud: { configured: true, authenticated: true, capabilityVerified: true, firstSyncCompleted: true },
  }), { label: '12 条待同步', tone: 'attention' });
  assert.deepEqual(settingsNavigationStatus('settings-quota', {
    ...base,
    appSettings: { ...base.appSettings, quota_codex_local_enabled: true },
  }), { label: '1 个启用', tone: 'ready' });
  assert.deepEqual(settingsNavigationStatus('settings-quota', {
    ...base,
    quotaProviders: [
      { providerId: 'company-openapi-rnd', status: 'ok' },
      { providerId: 'company-openapi-prod', status: 'stale' },
    ],
  }), { label: '2 个来源', tone: 'ready' });
  assert.deepEqual(settingsNavigationStatus('settings-pricing', {
    ...base,
    pricing: { error: '', dirty: true },
  }), { label: '未保存', tone: 'attention' });
  // 读取失败必须与「正在读」区分：`dbInfo` 为 null 这一个状态原本同时表示两者，
  // 面板里已经显示了错误，目录徽章却会永远停在「读取中」。
  assert.deepEqual(settingsNavigationStatus('settings-data', {
    ...base,
    dbInfo: null,
    dbInfoError: '读取数据库信息失败: database is locked',
  }), { label: '读取失败', tone: 'attention' });
  assert.deepEqual(settingsNavigationStatus('settings-data', {
    ...base,
    dbInfo: null,
  }), { label: '读取中', tone: 'neutral' });
});

class FakeElement {
  constructor({ tagName = 'div', parent = null, dragBlock = false } = {}) {
    this.tagName = tagName.toLowerCase();
    this.parentElement = parent;
    this.dragBlock = dragBlock;
  }

  contains(target) {
    for (let element = target; element; element = element.parentElement) {
      if (element === this) return true;
    }
    return false;
  }

  closest(selector) {
    const selectors = selector.split(',');
    for (let element = this; element; element = element.parentElement) {
      if (
        selectors.includes(element.tagName)
        || (element.dragBlock && selectors.includes('[data-window-drag-block]'))
      ) {
        return element;
      }
    }
    return null;
  }
}

function withFakeElement(run) {
  const originalElement = globalThis.Element;
  globalThis.Element = FakeElement;
  try {
    run();
  } finally {
    if (originalElement === undefined) {
      delete globalThis.Element;
    } else {
      globalThis.Element = originalElement;
    }
  }
}

function windowGestureEvent(currentTarget, target, overrides = {}) {
  return {
    button: 0,
    currentTarget,
    defaultPrevented: false,
    detail: 1,
    target,
    ...overrides,
  };
}

function eligibleWindowActions(event) {
  return {
    drag: isWindowGesture(event, 1),
    maximize: isWindowGesture(event, 2),
  };
}

async function withMockedWindow(run) {
  const originalElement = globalThis.Element;
  const originalWindow = globalThis.window;
  globalThis.Element = FakeElement;
  globalThis.window = globalThis;
  try {
    const commands = [];
    mockWindows('main');
    mockIPC((command) => {
      commands.push(command);
    });
    await run(commands);
  } finally {
    clearMocks();
    if (originalElement === undefined) delete globalThis.Element;
    else globalThis.Element = originalElement;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
}

function handledWindowGestureEvent(currentTarget, target, overrides = {}) {
  let preventDefaultCalls = 0;
  return {
    ...windowGestureEvent(currentTarget, target, overrides),
    preventDefault() {
      preventDefaultCalls += 1;
    },
    get preventDefaultCalls() {
      return preventDefaultCalls;
    },
  };
}

const summary = {
  totalTokens: 1, inputTokens: 1, outputTokens: 0, cachedTokens: 0,
  totalCost: 0, totalRequests: 1, avgTokensPerReq: 1,
};

function dashboardFixture(name) {
  return parseStatsDataContract(JSON.parse(readSource(
    path.join(process.cwd(), 'fixtures', 'dashboard-stats-v2', name))));
}

function queryFixture(name) {
  return JSON.parse(readSource(
    path.join(process.cwd(), 'fixtures', 'dashboard-stats-v2', name)));
}

function quotaFixture(name) {
  return JSON.parse(readSource(
    path.join(process.cwd(), 'fixtures', 'quota-provider-v1', name)));
}

function populatedDashboardSource() {
  const source = readSource(
    path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  return source.slice(source.lastIndexOf('\n  return ('));
}

function page(items, nextCursor = null) {
  return {
    items,
    nextCursor,
    hasMore: nextCursor !== null,
    totalCount: items.length,
    filteredSummary: summary,
    availableFilters: { tools: [], models: [], machines: [] },
    granularity: 'request',
  };
}

function comparisonSeries(tokens, bucket = 'hour', period = 'current') {
  return tokens.map((value, index) => ({
    bucket: bucket === 'hour'
      ? `${String(index).padStart(2, '0')}:00`
      : `2026-${period === 'current' ? '07' : '06'}-${String(index + 1).padStart(2, '0')}`,
    tokens: value,
    requests: value > 0 ? 1 : 0,
    cost: 0,
  }));
}

function comparisonFixture(current, previous, bucket = 'hour') {
  return {
    window: { bucket },
    current: { series: comparisonSeries(current, bucket, 'current') },
    previous: { series: comparisonSeries(previous, bucket, 'previous') },
  };
}

test('stats subscription reconciles after registration and receives later events', async () => {
  let registeredHandler = null;
  let finishRegistration = null;
  let reconciliations = 0;
  let events = 0;
  let unlistens = 0;
  const pending = subscribeThenReconcile(
    (handler) => new Promise((resolve) => {
      registeredHandler = handler;
      finishRegistration = () => resolve(() => { unlistens += 1; });
    }),
    () => { events += 1; },
    () => { reconciliations += 1; },
  );

  // A backend event emitted before Tauri resolves listen() cannot be replayed.
  // The post-registration reconciliation must still fetch the current state.
  assert.equal(reconciliations, 0);
  finishRegistration();
  const unlisten = await pending;
  assert.equal(reconciliations, 1);
  assert.equal(events, 0);

  registeredHandler();
  assert.equal(events, 1);
  unlisten();
  assert.equal(unlistens, 1);
});

test('stats subscription cleans up a late registration without stale reconciliation', async () => {
  let finishRegistration = null;
  let disposed = false;
  let reconciliations = 0;
  let unlistens = 0;
  const pending = subscribeThenReconcile(
    () => new Promise((resolve) => {
      finishRegistration = () => resolve(() => { unlistens += 1; });
    }),
    () => {},
    () => { reconciliations += 1; },
    () => disposed,
  );

  disposed = true;
  finishRegistration();
  assert.equal(await pending, null);
  assert.equal(reconciliations, 0);
  assert.equal(unlistens, 1);
});

test('focus and visibility recovery coalesces a visible burst', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let reconciliations = 0;
  let visibility = 'hidden';
  const reconciler = createVisibleStatsReconciler(
    () => visibility,
    () => { reconciliations += 1; },
    5,
  );
  assert.equal(reconciler.request(), false);
  visibility = 'visible';
  assert.equal(reconciler.request(), true);
  assert.equal(reconciler.request(), true);
  t.mock.timers.tick(5);
  assert.equal(reconciliations, 1);
});

test('focus recovery cancellation prevents a post-unmount read', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let reconciliations = 0;
  const reconciler = createVisibleStatsReconciler(
    () => 'visible',
    () => { reconciliations += 1; },
    5,
  );
  reconciler.request();
  reconciler.cancel();
  t.mock.timers.tick(5);
  assert.equal(reconciliations, 0);
});

test('stats views wire subscribe-first and visible recovery into production effects', () => {
  const app = [
    readSource(path.join(process.cwd(), 'src', 'App.tsx')),
    readSource(path.join(process.cwd(), 'src', 'hooks', 'useStats.ts')),
  ].join('\n');
  const liveWallpaper = readSource(
    path.join(process.cwd(), 'src', 'components', 'LiveWallpaperView.tsx'));
  for (const source of [app]) {
    assert.match(source, /subscribeThenReconcile\(/);
    assert.match(source, /createVisibleStatsReconciler\(/);
    assert.match(source, /document\.addEventListener\('visibilitychange', reconcileVisibleStats\)/);
    assert.match(source, /document\.removeEventListener\('visibilitychange', reconcileVisibleStats\)/);
    assert.match(source, /visibleReconciler\.cancel\(\)/);
  }
  assert.match(liveWallpaper, /createVisibleStatsReconciler\(/);
  assert.match(liveWallpaper, /document\.addEventListener\('visibilitychange', visibleReconciler\.request\)/);
  assert.match(liveWallpaper, /document\.removeEventListener\('visibilitychange', visibleReconciler\.request\)/);
  assert.match(liveWallpaper, /visibleReconciler\.cancel\(\)/);
  assert.match(app, /window\.addEventListener\('focus', reconcileVisibleStats\)/);
  assert.match(app, /window\.removeEventListener\('focus', reconcileVisibleStats\)/);
});

test('request generations reject stale completions and explicit invalidation', () => {
  const generation = { current: 0 };
  const first = beginRequest(generation);
  const second = beginRequest(generation);
  assert.equal(isCurrentRequest(generation, first), false);
  assert.equal(isCurrentRequest(generation, second), true);
  invalidateRequest(generation);
  assert.equal(isCurrentRequest(generation, second), false);
});

test('detail append preserves prior order and takes next-page metadata', () => {
  const merged = mergeUsageDetails(page([{ id: 1 }], 'cursor-1'), page([{ id: 2 }]), true);
  assert.deepEqual(merged.items.map((item) => item.id), [1, 2]);
  assert.equal(merged.hasMore, false);
});

test('legacy unavailable envelopes are detected before nullable fields are read', () => {
  const unavailable = {
    status: 'unavailable', items: [], nextCursor: null, hasMore: null,
    totalCount: null, filteredSummary: null, availableFilters: null, granularity: null,
  };
  assert.equal(isUnavailableEnvelope(unavailable), true);
  assert.equal(isUnavailableEnvelope(page([])), false);
});

test('cloud v2 entry points fail closed when version or capability is absent', () => {
  assert.equal(hasCloudCapability(null, 'detailPagination'), false);
  assert.equal(hasCloudCapability({ meta: { contractVersion: 1 } }, 'detailPagination'), false);
  assert.equal(hasCloudCapability({ meta: { contractVersion: 2, capabilities: {} } }, 'entityDashboard'), false);
  assert.equal(hasCloudCapability({ meta: { contractVersion: 2, capabilities: { entityDashboard: true } } }, 'entityDashboard'), true);
});

// One tool per primary slot 1..8, none colliding — resolves straight to the
// 8 raw slot colours in slot order. Shared by the FI-5 mirror-guard test
// below and the T10.187 review P2-1 fixture-equality tests.
const SLOT_PROBE = ['antigravity', 'codex', 'pi', 'opencode', 'reasonix', 'claude', 'kilo', 'minimax'];

function extractChartHexTokens(section) {
  const found = {};
  for (const match of section.matchAll(/--chart-([1-8]):\s*(#[0-9a-fA-F]{6})/g)) {
    found[Number(match[1])] = match[2].toLowerCase();
  }
  return [1, 2, 3, 4, 5, 6, 7, 8].map((n) => found[n]);
}

function readPaletteBFixture() {
  return JSON.parse(readSource(path.join(process.cwd(), 'fixtures', 'tool-chart-slots-v1', 'palette-b.json')));
}

test('T10.178 review FI-5: types.ts\'s CHART_SLOT_COLORS mirror of src/styles/tokens.css --chart-1..8 has not silently drifted, in either scope', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'styles', 'tokens.css'));
  const lightScopeStart = css.indexOf(':root[data-theme="light"] {');
  const forcedColorsStart = css.indexOf('@media (forced-colors: active)');
  assert.ok(lightScopeStart > 0, 'tokens.css light scope marker moved or was removed');
  assert.ok(forcedColorsStart > lightScopeStart, 'tokens.css forced-colors marker moved or was removed');
  const cssDark = extractChartHexTokens(css.slice(0, lightScopeStart));
  const cssLight = extractChartHexTokens(css.slice(lightScopeStart, forcedColorsStart));
  assert.deepEqual(cssDark, colorsForToolsInView(SLOT_PROBE, 'dark').map((c) => c.toLowerCase()));
  assert.deepEqual(cssLight, colorsForToolsInView(SLOT_PROBE, 'light').map((c) => c.toLowerCase()));
});

test('T10.187 shared fixture: fixtures/tool-chart-slots-v1/slots.json matches toolChartSlot/assignToolChartSlots (also read by src-tauri/src/wallpaper.rs via include_str!; moved from tests/fixtures/ in the T10.187 review P3-3 fix round)', () => {
  const fixture = JSON.parse(readSource(path.join(process.cwd(), 'fixtures', 'tool-chart-slots-v1', 'slots.json')));

  const registered = Object.entries(fixture.registered);
  assert.ok(registered.length > 0, 'fixture.registered must not be empty');
  for (const [name, slot] of registered) {
    assert.equal(toolChartSlot(name), slot, `registered ${name}`);
  }

  const aliases = Object.entries(fixture.aliases);
  assert.ok(aliases.length > 0, 'fixture.aliases must not be empty');
  for (const [name, slot] of aliases) {
    assert.equal(toolChartSlot(name), slot, `alias ${name}`);
  }

  const hashed = Object.entries(fixture.hashedUnregistered);
  assert.ok(hashed.length > 0, 'fixture.hashedUnregistered must not be empty');
  for (const [name, slot] of hashed) {
    assert.equal(toolChartSlot(name), slot, `hashed ${JSON.stringify(name)}`);
  }

  const { namesInRankOrder: collisionNames, slots: collisionSlots } = fixture.collisionAndWrap;
  assert.deepEqual(assignToolChartSlots(collisionNames), collisionSlots, 'collisionAndWrap');

  const { namesInRankOrder: nineNames, assignment: nineAssignment } = fixture.nineToolView;
  assert.deepEqual(assignToolChartSlots(nineNames), nineAssignment, 'nineToolView');
});

test('T10.187 review P3-1: ECMAScript-trim edge cases from the shared fixture resolve to the same slot as toolChartSlot (desktop TS)', () => {
  // Desktop JS trim() is already ECMAScript by definition, so this test is a
  // regression lock, not a fix: the fix this round is in wallpaper.rs, which
  // reads the same 12 vectors via its own Rust test.
  const fixture = JSON.parse(readSource(path.join(process.cwd(), 'fixtures', 'tool-chart-slots-v1', 'slots.json')));
  const cases = fixture.trimProbes?.cases;
  assert.ok(Array.isArray(cases) && cases.length > 0, 'fixture.trimProbes.cases must be a non-empty array');
  for (const { name, slot } of cases) {
    assert.equal(toolChartSlot(name), slot, `toolChartSlot(${JSON.stringify(name)})`);
  }
});

test('T10.187 review P2-1: src/styles/tokens.css --chart-1..8 (dark and light) matches the shared palette-b fixture', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'styles', 'tokens.css'));
  const lightScopeStart = css.indexOf(':root[data-theme="light"] {');
  const forcedColorsStart = css.indexOf('@media (forced-colors: active)');
  assert.ok(lightScopeStart > 0, 'tokens.css light scope marker moved or was removed');
  assert.ok(forcedColorsStart > lightScopeStart, 'tokens.css forced-colors marker moved or was removed');
  const fixture = readPaletteBFixture();
  const cssDark = extractChartHexTokens(css.slice(0, lightScopeStart));
  const cssLight = extractChartHexTokens(css.slice(lightScopeStart, forcedColorsStart));
  assert.deepEqual(cssDark, fixture.dark.slots.map((c) => c.toLowerCase()), 'tokens.css dark --chart-1..8 vs fixture.dark.slots');
  assert.deepEqual(cssLight, fixture.light.slots.map((c) => c.toLowerCase()), 'tokens.css light --chart-1..8 vs fixture.light.slots');
});

test('T10.187 review P2-1: src/types.ts CHART_SLOT_COLORS_DARK/LIGHT and TOOL_COLOR_OTHER_DARK/LIGHT match the shared palette-b fixture', () => {
  // CHART_SLOT_COLORS_DARK/LIGHT and TOOL_COLOR_OTHER_DARK/LIGHT are
  // module-private; read them indirectly through the exported
  // colorsForToolsInView, the same technique the FI-5 test above uses, so
  // this test does not have to widen types.ts's public surface.
  const fixture = readPaletteBFixture();
  const NINE_TOOL_VIEW = [...SLOT_PROBE, 'gemini']; // gemini primary-hashes to slot 1, already taken -> 'other'
  assert.deepEqual(
    colorsForToolsInView(SLOT_PROBE, 'dark').map((c) => c.toLowerCase()),
    fixture.dark.slots.map((c) => c.toLowerCase()),
    'types.ts CHART_SLOT_COLORS_DARK vs fixture.dark.slots',
  );
  assert.deepEqual(
    colorsForToolsInView(SLOT_PROBE, 'light').map((c) => c.toLowerCase()),
    fixture.light.slots.map((c) => c.toLowerCase()),
    'types.ts CHART_SLOT_COLORS_LIGHT vs fixture.light.slots',
  );
  assert.equal(
    colorsForToolsInView(NINE_TOOL_VIEW, 'dark')[8].toLowerCase(),
    fixture.dark.other.toLowerCase(),
    'types.ts TOOL_COLOR_OTHER_DARK vs fixture.dark.other',
  );
  assert.equal(
    colorsForToolsInView(NINE_TOOL_VIEW, 'light')[8].toLowerCase(),
    fixture.light.other.toLowerCase(),
    'types.ts TOOL_COLOR_OTHER_LIGHT vs fixture.light.other',
  );
});

test('T10.187 review P2-1: src/utils/chartTheme.ts CHART_SERIES_FALLBACK matches the shared palette-b fixture (dark)', () => {
  // This file runs under plain Node (no document/window global), so
  // getChartThemeTokens() takes its own no-DOM branch and getCssToken()
  // returns CHART_SERIES_FALLBACK directly and deterministically -- the only
  // way to observe this module-private constant's value without widening
  // chartTheme.ts's exports.
  const fixture = readPaletteBFixture();
  const tokens = getChartThemeTokens('dark');
  assert.deepEqual(
    tokens.seriesPalette.map((c) => c.toLowerCase()),
    fixture.dark.slots.map((c) => c.toLowerCase()),
    'chartTheme.ts CHART_SERIES_FALLBACK vs fixture.dark.slots',
  );
});

test('T10.178 review P1-1 fix round: every tool-coloured panel resolves colours through same-view collision-shift, not a lone colorForTool(name, index) call', () => {
  // DashboardTab computes one screen-wide assignment from activeToolsList (the
  // same list ToolStrip/TrendPanel already use) and hands it to
  // CostEfficiencyQuadrantPanel, so a tool reads the same colour in every
  // panel on the tab instead of each panel resolving its own same-slot
  // collisions from a differently-ordered model/point list.
  const dashboardTab = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  assert.match(dashboardTab, /const toolColors = toolColorMap\(activeToolsList\.map\(\(tool\) => tool\.name\), effective\);/);
  assert.match(dashboardTab, /<CostEfficiencyQuadrantPanel models=\{allModelsList\}[^>]*toolColors=\{toolColors\}/);

  const quadrantPanel = readSource(path.join(process.cwd(), 'src', 'components', 'CostEfficiencyQuadrantPanel.tsx'));
  assert.match(quadrantPanel, /toolColors\?: Map<string, string>/);
  assert.match(quadrantPanel, /colors\.get\(\(item\.model\.tool \|\| item\.model\.name\)\.toLowerCase\(\)\)/);
  assert.match(quadrantPanel, /pointOpacity = effectiveTheme === 'light' \? 1 : 0\.88/);

  const logsTable = readSource(path.join(process.cwd(), 'src', 'components', 'LogsTable.tsx'));
  assert.match(logsTable, /toolColorMap\(ranked, effective\)/);
  assert.match(logsTable, /toolColors\.get\(log\.tool\.toLowerCase\(\)\) \?\? colorForTool\(log\.tool, 0, effective\)/);

  const behaviorView = readSource(path.join(process.cwd(), 'src', 'components', 'BehaviorAnalysisView.tsx'));
  // Review P1-1: tool-ranking and session-ranking share one assignment computed
  // from data.tools, instead of the session list calling colorForTool alone.
  assert.match(behaviorView, /const toolColorAssignment = useMemo\(\s*\(\) => toolColorMap\(\(data\?\.tools \|\| \[\]\)\.map\(\(item\) => item\.id\), effective\),\s*\[data, effective\],\s*\);/);
  assert.match(behaviorView, /toolColorAssignment\.get\(item\.id\.toLowerCase\(\)\)/);
  assert.match(behaviorView, /toolColorAssignment\.get\(session\.tool\.toLowerCase\(\)\)/);

  const trendPanel = readSource(path.join(process.cwd(), 'src', 'components', 'TrendPanel.tsx'));
  // Review P2-5: without itemStyle.color, ECharts falls back to the default
  // palette for the legend swatch and tooltip marker, silently undoing the
  // same-view collision-shift for the one visible place it mattered most.
  assert.match(trendPanel, /lineStyle: \{ width: 2\.25, color \},[\s\S]*?itemStyle: \{ color \},/);
  assert.doesNotMatch(trendPanel, /color: getPalette\(effective\)/);
  // Review B1: colour is not the only cue — the line's own name sits at its
  // end, nudged apart from an overlapping neighbour instead of stacking on it.
  assert.match(trendPanel, /endLabel: \{[\s\S]*?formatter: \(\) => seriesLabel\(tool\),/);
  assert.match(trendPanel, /labelLayout: \{ moveOverlap: 'shiftY' \}/);
});

test('Android dashboard action rows merge visible content into explicit TalkBack actions', () => {
  // 守「筛选入口是按钮角色 + 带动作名」，断言锚在 `V2TopBar` 的 `openFilters` 上。动作名从资源取：
  // 英文手机上的 TalkBack 不念中文（ADR-ARCH-592 收掉了 ADR-ARCH-354 留下的字面量）。
  const topBar = androidUiDeclaration('V2TopBar');
  assert.match(topBar, /val openFiltersLabel = stringResource\(R\.string\.nav_open_filter\)/);
  assert.match(topBar, /Modifier\.clickable\(role = Role\.Button, onClickLabel = openFiltersLabel, onClick = \{ onOpenFilters\?\.invoke\(\) \}\)/);
  const sourceRow = androidUiDeclaration('V2SourceRow');
  assert.match(sourceRow, /clickable\(role = Role\.Button, onClickLabel = actionLabel, onClick = onClick\)/);
  assert.match(sourceRow, /semantics\(mergeDescendants = true\)[\s\S]*?contentDescription/);
  // 文案已入资源（ADR-ARCH-379）：分三条守，而不是一条跨越整段代码的正则——
  // 跨函数/跨文件拼接时 `[\s\S]{0,400}` 很容易因为中间多一行就失配（这一条改过三次）。
  const heatmapCard = androidUiDeclaration('V2HeatmapCard');
  assert.match(heatmapCard, /val actionLabel = calendarRes\.getString\(/);
  assert.match(heatmapCard, /onClickLabel = actionLabel/);
  assert.match(heatmapCard, /semantics\(mergeDescendants = true\)/);
});

test('Android dashboard top actions and navigation expose explicit TalkBack actions', () => {
  const androidUi = readAndroidDashboardUi();
  // T10.72 把圆形底色移进 40dp 内层 Box，外层 IconButton 只留 48dp 命中区。
  // 契约要断言的是「命中区 + 显式 TalkBack 动作名」，不是当时那条 Modifier 链的
  // 书写顺序——所以这里按 V2RoundIconButton 的语义边界断言，不再钉死背景色调用。
  // 旧切片止于 V2NavigationBar，顺带覆盖了紧随其后的 V2IconAction，这里照原样一并取。
  const roundIconButton = androidUiDeclaration('V2RoundIconButton', 'V2IconAction');
  assert.match(roundIconButton, /\.size\(48\.dp\)\s*\.semantics\s*\{\s*onClick\(label, null\)\s*\}/);
  // T10.130 给按压加了缩放与底色补间，底色从字面量变成 animateColorAsState 的产物。
  // 契约仍然是「40dp 圆形实底 + 48dp 命中区」，所以只钉形状与实底，不钉那一次取色。
  assert.match(roundIconButton, /\.clip\(CircleShape\)\s*\.background\(\w+\)/);
  assert.match(roundIconButton, /animateColorAsState\([\s\S]{0,200}?Color\.Transparent/);
  // ADR-ARCH-274：动作名由资源渲染，`semantics { }` 里用提前算好的 `switchLabel`。
  assert.match(androidUi, /modifier = Modifier\.semantics\s*\{\s*onClick\(switchLabel, null\)\s*\}/);
});

test('Android dashboard secondary actions keep explicit TalkBack labels', () => {
  const androidUi = readAndroidDashboardUi();
  assert.match(androidUi, /onClickLabel = "打开额度详情"/);
  assert.match(androidUi, /val actionLabel = actionLabelOverride \?\: if \(isExpanded != null\)[\s\S]*?\.clickable\(role = Role\.Button, onClickLabel = actionLabel, onClick = onClick\)/);
  // ADR-ARCH-335 起切换标签进资源，断言改成断「仍然显式给出 onClickLabel」。
  assert.match(
    androidUi,
    /\.clickable\([\s\S]{0,160}?role = Role\.Button,[\s\S]{0,160}?onClickLabel = res\.getString\(R\.string\.quota_wall_switch_to/u
  );
  // 工具与模型的下钻行都走 V2SourceRow：默认动作名「打开 $label 专属看板」、48dp 命中区与按钮角色锁在这里。
  // 旧断言守的是零调用方的 V2ModelCostDistribution，T10.170 删除它后改守现行实现（T10.166 评审 §5.3）；
  // 旧的可见文字「查看「…」专属看板 →」在现行实现里没有对应物，不再断言。
  const drillRow = androidUiDeclaration('V2SourceRow');
  assert.match(drillRow, /sources_open_tool_dashboard, label/);
  assert.match(drillRow, /\.heightIn\(min = 48\.dp\)[\s\S]*?\.clickable\(role = Role\.Button, onClickLabel = actionLabel, onClick = onClick\)/);
  assert.match(androidUi, /NavigationRailItem\([\s\S]*?modifier = Modifier\.semantics\s*\{\s*onClick\(switchLabel, null\)/);
});

test('Android day review connects local navigation, system Back and complete query callbacks', () => {
  // 下面的锚点都在看板屏幕这一个组合函数里；只取它，免得 BackHandler 之类的通用锚点落到别的文件。
  const ui = androidUiDeclaration('LedgerDashboardV2Screen');
  const block = (start, end) => {
    const from = ui.indexOf(start);
    const to = ui.indexOf(end, from + start.length);
    assert.ok(from >= 0 && to > from, `missing navigation block: ${start}`);
    return ui.slice(from, to);
  };
  const open = block('val openDayReview:', 'BackHandler(enabled');
  assert.match(open, /val origin = insightPane[\s\S]*?if \(onOpenDay\(date\)\) \{[\s\S]*?if \(!dayReviewOpen\) dayReviewOriginPane = origin[\s\S]*?dayReviewOpen = true[\s\S]*?dayBackCallback\.isEnabled = true[\s\S]*?openInsight\(InsightPane\.Details\)/);
  const returning = block('val returnFromDayReview =', 'val openDayReview:');
  assert.match(returning, /dayReviewOpen = false[\s\S]*?onReturnFromDay\(\)[\s\S]*?openInsight\(dayReviewOriginPane\)/);
  assert.match(returning, /OnBackPressedCallback\(false\)[\s\S]*?isEnabled = false[\s\S]*?currentDayReturn\(\)/);
  assert.match(returning, /SideEffect \{[\s\S]*?dayBackCallback\.isEnabled = !showSettings && \(dayReviewOpen \|\| state\.dayReviewReturn != null\)/);
  const back = block('BackHandler(enabled', 'fun selectDestination(');
  assert.match(back, /showSettings \|\| entityMode/);
  assert.doesNotMatch(back, /dayReviewReturn|returnFromDayReview/);
  const destination = block('fun selectDestination(', 'fun selectInsight(');
  assert.match(destination, /if \(dayReviewOpen \|\| state\.dayReviewReturn != null\) \{\s*dayReviewOpen = false\s*onReturnFromDay\(\)\s*insightPane = dayReviewOriginPane\s*\}[\s\S]*?destination = next/);
  // 路由、额度与我的不写回旧 DashboardSection（重构方案 v2 四分区）。T10.143c 把原先内联的
  // `MobileDestination.Quota, MobileDestination.Widget -> Unit` 分支收进
  // MobileDestination.dashboardSection(insightPane)，改为映射成 null 后由 `?.let` 跳过
  // （T10.143c 交付日志：「额度与展示不写回旧 section」）；两处一起守，语义不变。
  assert.match(destination, /next\.dashboardSection\(insightPane\)\?\.let\(onSectionChange\)/);
  assert.match(androidUiDeclaration('MobileDestination.dashboardSection'), /MobileDestination\.Routing, MobileDestination\.Quota, MobileDestination\.Me -> null/);
  const insight = block('fun selectInsight(', 'CompositionLocalProvider(');
  assert.match(insight, /if \(\(dayReviewOpen \|\| state\.dayReviewReturn != null\) && next != InsightPane\.Details\) \{\s*dayReviewOpen = false\s*onReturnFromDay\(\)\s*\}/);
  assert.match(ui, /onOpenDay = openDayReview/);
  assert.match(ui, /onReturnFromDay = returnFromDayReview/);
});

test('Android filter sheet exposes its title as a TalkBack heading', () => {
  // 旧写法从 V2FilterSheetContent 一直切到巨石文件末尾；拆分后只取这张筛选面板本身。
  const filterSheet = androidUiDeclaration('V2FilterSheetContent');
  // 标题文案已入资源（ADR-ARCH-344），锚点跟着改到 stringResource。
  assert.match(filterSheet, /Text\(\s*stringResource\(R\.string\.filter_title\)[\s\S]{0,260}?modifier = Modifier\.semantics\s*\{\s*heading\(\)\s*\}/);
});

test('Android dashboard range and insight selectors expose one selected radio option', () => {
  // 各段覆盖的声明与拆分前的旧切片逐一对应（例如 V2RangeOption 那段原本一直切到 V2HeroCard，
  // 顺带跨过 V2QueryContext 与 V2FilterButton）。那两个已随 ADR-ARCH-408 删除，
  // 切片不再需要跨过它们——锚点收窄到声明本身。
  const block = (...names) => androidUiDeclaration(...names);
  const rangeSelector = block('V2GlobalRangeControl');
  assert.match(rangeSelector, /\.semantics \{ selectableGroup\(\) \}/);
  assert.match(rangeSelector, /V2RangeOption\(palette, range, query\.range == range, onSelect/);
  assert.match(rangeSelector, /selected = query\.range == RangeKey\.Custom[\s\S]*?role = Role\.RadioButton[\s\S]*?stateDescription = if \(query\.range == RangeKey\.Custom\) selectedWord else unselectedWord/);
  const rangeOption = block('V2RangeOption');
  assert.match(rangeOption, /this\.selected = active[\s\S]*?role = Role\.RadioButton[\s\S]*?stateDescription = if \(active\) selectedWord else unselectedWord/);
  // 重构 R2 把用量子页签换成下划线页签：不再走分段控件，单选语义在它自己身上查。
  const insightStrip = block('V2InsightStrip');
  assert.match(insightStrip, /\.semantics \{ selectableGroup\(\) \}/);
  assert.match(insightStrip, /val active = pane == selected/);
  assert.match(insightStrip, /\.clickable\(enabled = enabled, role = Role\.Tab\)[\s\S]*?this\.selected = active[\s\S]*?stateDescription = if \(active\) selectedWord else unselectedWord/);
  const segmented = block('V2SegmentedToggle');
  assert.match(segmented, /\.semantics \{ selectableGroup\(\) \}/);
  assert.match(segmented, /val active = option\.value == selected/);
  assert.match(segmented, /this\.selected = active[\s\S]*?stateDescription = if \(active\) selectedWord else unselectedWord/);
});

// T10.130：第 7 条「有双态的数据图表有些用切页有些用按钮，不统一」。
// 收敛前同一件事有四种长相与三种读屏角色；这条钉住"只有一个实现，所有切换都走它"。
test('Android 导航复用分段控件，内容指标直接点击切换', () => {
  const androidUi = readAndroidDashboardUi();

  assert.equal((androidUi.match(/(?:private|internal) fun <T> V2SegmentedToggle\(/gu) ?? []).length, 1);
  // 用量子页签（V2InsightStrip）自重构 R2 起是下划线页签，不在此列。
  for (const caller of ['V2MetricModeToggle', 'V2CurrencyToggle']) {
    assert.match(androidUiDeclaration(caller), /V2SegmentedToggle\(/u, `${caller} 没走共享分段控件`);
  }
  // Token 口径不走分段控件：REQ-ANDROID-01 要求它「向 TalkBack 暴露 Switch 状态，不额外侵占一整行
  // 分段按钮」，DESIGN §6.2 同样写明「以整卡 Switch 语义切换……不单列分段控制」。T10.130 曾把
  // V2TokenModeToggle 改成分段控件，T10.137 按评审 R4「维持直接点击的轻量方式」（用户批准）改回
  // 走 tokenModeToggle 的直接点击。它仍是内容指标的直接点击切换，正是本条标题说的那一类。
  const tokenToggle = androidUiDeclaration('V2TokenModeToggle');
  assert.doesNotMatch(tokenToggle, /V2SegmentedToggle\(/u, 'Token 口径又长出了一整行分段按钮');
  // ADR-ARCH-269：多了两个标签参数（currentLabel / nextLabel）。
  // ADR-ARCH-446：11 处调用收成 composable 包装版 `tokenModeToggle(current, onChange, resources, displayedValue)`，
  // 标签与 TextLookup 由包装版内部读资源后算出。锚点跟着移到包装版——它守的是
  // 「仍然走 Switch 语义的直接点击」，而 doesNotMatch(V2SegmentedToggle) 那条行为约束没有变。
  assert.match(
    tokenToggle,
    /\.heightIn\(min = 48\.dp\)\.tokenModeToggle\(\s*current,\s*onChange,\s*LocalContext\.current\.resources/u,
    'Token 口径没走 Switch 语义的直接点击',
  );
  // 模型分布此前是两个全宽 TextButton，语义还是 RadioButton，与趋势卡的 Tab 对不上。
  const modelCard = androidUiDeclaration('V2ModelDistributionCard');
  assert.match(modelCard, /clickable\(\s*role = Role\.Button, onClickLabel =/u);
  assert.match(modelCard, /heightIn\(min = 48\.dp\)/u);
  assert.doesNotMatch(modelCard, /V2SegmentedToggle\(/u);
  assert.doesNotMatch(modelCard, /ModelMetricMode\.entries\.forEach[\s\S]{0,400}?TextButton\(/u);

  // 布局高度（touchHeight）与可见高度（visibleHeight）仍分开计算，触达区不低于 48dp。
  // T10.130 曾把可见高度收回 40dp；T10.138（A2「触控目标 40dp→48dp 并全库扫描」，GLB-03，用户授权）
  // 把 V2_CONTROL_HEIGHT 改成直接取 V2_TOUCH_TARGET——它同时是几处按钮唯一的最小高度，40dp 时那几处
  // 触达区不足 48dp。所以这里钉的是「控件高度就取触达下限」，不再钉 40dp。
  // T10.208（A1 导航壳，root 决定 R-40）：320dp × 200% 下引入的五段范围控件会让某一段的文字
  // 真的走到两行兜底，钉死的 `.height(...)` 会把两行文字连同滑动胶囊一起裁掉一半（评审 R2-P3-1）。
  // 轨道与可点区改成 `heightIn(min = ...)`，随两行文字一起长高，不再钉死成单行的可见高度。
  const segmented = androidUiDeclaration('V2SegmentedToggle');
  assert.match(segmented, /\.heightIn\(min = touchHeight\)/u);
  assert.match(segmented, /\.heightIn\(min = visibleHeight\)/u);
  assert.match(androidUi, /(?:private|internal) val V2_CONTROL_HEIGHT = V2_TOUCH_TARGET\b/u);
  assert.match(androidUi, /(?:private|internal) val V2_TOUCH_TARGET = 48\.dp/u);
  // 分段控件与按钮都不得再写死超过触达下限的可见高度。
  assert.doesNotMatch(androidUi, /heightIn\(min = 49\.dp\)/u);
});

test('Android token and cost switches expose action-specific TalkBack labels', () => {
  const androidUi = readAndroidDashboardUi();
  // 概览卡的主数字本身就是切换入口（Modifier.tokenModeToggle），它仍然是 Switch；
  // T10.130 只把"卡片外的那个双态控件"换成了分段控件。
  // ADR-ARCH-269：两个标签由调用方渲染后传进 Modifier（`tokenModeToggle` 拿不到 `Resources`）。
  // ADR-ARCH-371：四句也进了资源，锚点改成 `look.text(...)` 的形式。
  assert.match(
    androidUi,
    /look\.text\(R\.string\.token_toggle_hint, currentLabel, nextLabel\)[\s\S]*?onClick\(look\.text\(R\.string\.token_toggle_action, nextLabel\), null\)/
  );
  // ADR-ARCH-305 起三句经 `TextLookup` 取，调用点多了通道参数、句子在 strings.xml。
  assert.match(
    androidUi,
    /contentDescription = costMaskAccessibilityDescription\(isCostMasked, costMaskLook\)[\s\S]*?onClick\(costMaskActionLabel\(isCostMasked, costMaskLook\), null\)/
  );
  const logic = readAndroidLogicSources();
  assert.match(
    logic,
    /internal fun costMaskActionLabel\(masked: Boolean, look: TextLookup\): String = look\.text\(\s*if \(masked\) R\.string\.cost_mask_show_action else R\.string\.cost_mask_hide_action/
  );
  assert.match(
    logic,
    /internal fun costMaskAccessibilityDescription\(masked: Boolean, look: TextLookup\): String = look\.text\(\s*if \(masked\) R\.string\.cost_mask_hidden_hint else R\.string\.cost_mask_shown_hint/
  );
  assert.doesNotMatch(androidUi, /"(?:显示|隐身|隐藏)预估成本"/u, '隐藏费用开关又写回了旧叫法');
});

test('Android dashboard token mode exposes exactly one switch entry per surface', () => {
  const androidUi = readAndroidDashboardUi();
  // T10.130 曾把 V2TokenModeToggle 从"点一下轮转的开关 + 一行『切换口径』说明"改成两态并排的分段控件。
  // 这与 REQ-ANDROID-01（「向 TalkBack 暴露 Switch 状态，不额外侵占一整行分段按钮」）和 DESIGN §6.2
  // （「以整卡 Switch 语义切换，卡头显示当前口径与下一口径，不单列分段控制」）相反；T10.137 按评审
  // R4「维持直接点击的轻量方式」（用户批准）改回 tokenModeToggle 的 Switch。两个口径仍都要被读屏
  // 念到名字：不带数值时描述是「当前口径 Token，双击切换为下一口径 Token」。
  const tokenToggle = androidUiDeclaration('V2TokenModeToggle');
  assert.doesNotMatch(tokenToggle, /V2SegmentedToggle\(/u);
  // ADR-ARCH-446：调用点不再自己算 currentLabel，改走 composable 包装版。
  assert.match(
    tokenToggle,
    /\.heightIn\(min = 48\.dp\)\.tokenModeToggle\(\s*current,\s*onChange,\s*LocalContext\.current\.resources/u,
  );
  assert.match(
    androidUiDeclaration('Modifier.tokenModeToggle'),
    /role = Role\.Switch[\s\S]*?if \(displayedValue == null\) \{\s*look\.text\(R\.string\.token_toggle_hint, currentLabel, nextLabel\)/u,
  );
  assert.doesNotMatch(tokenToggle, /切换口径/u, '轮转开关的说明行应随控件一起删掉');

  // 下钻卡保留独立开关；概览卡与趋势卡（根据真机走查决策）以主数字作为唯一切换入口，
  // 消除重复按钮并保持 48dp 命中区与语义合并。
  const entityHero = androidUiDeclaration('V2EntityHeroCard');
  assert.doesNotMatch(entityHero, /Modifier\.tokenModeToggle/);
  assert.match(entityHero, /V2TokenModeToggle\(palette, tokenDisplayMode, onTokenDisplayModeChange\)/);

  const trendHero = androidUiDeclaration('V2TrendInsightCard');
  assert.doesNotMatch(trendHero, /V2TokenModeToggle\(/);
  // ADR-ARCH-446：调用点不再自己算标签，改走 composable 版（位置参数）；
  // 守的仍是「趋势卡以主数字为唯一切换入口」——上面 doesNotMatch 那条行为约束没变。
  assert.match(trendHero, /\.tokenModeToggle\(\s*tokenDisplayMode,\s*onTokenDisplayModeChange/);

  // 旧切片从 V2HeroCard 切到 V2MiniMetric，跨过了主卡的三个辅助声明，这里原样一并取。
  const overviewHero = androidUiDeclaration('V2HeroCard', 'V2HeroTokenValueRow', 'V2HeroCostToggle', 'V2HeroCostLabel');
  assert.doesNotMatch(overviewHero, /V2TokenModeToggle\(/);
  assert.match(
    overviewHero,
    // ADR-ARCH-446：调用点不再自己算标签，改走 composable 版；标签由包装版内部读资源后算出。
    /\.heightIn\(min = 48\.dp\)[\s\S]{0,160}?\.tokenModeToggle\(\s*tokenDisplayMode,\s*onTokenDisplayModeChange,[\s\S]{0,400}?displayedValue = formattedTokens/,
  );
  assert.match(
    androidUi,
    /fun Modifier\.tokenModeToggle\([\s\S]*?\.semantics\(mergeDescendants = displayedValue != null\)[\s\S]*?contentDescription = if \(displayedValue == null\)/,
  );
});

test('Android filter sheet exposes each filter group as a TalkBack heading', () => {
  const choiceSection = androidUiDeclaration('V2ChoiceSection');
  // 允许标题在 heading() 之前挂布局 Modifier（T10.72 加了 .weight(1f) 让「横向查看
  // 更多」提示不挤压标题）。契约管的是 heading 语义在不在，不管布局链多长。
  assert.match(choiceSection, /Text\(\s*title,[\s\S]{0,180}?modifier = Modifier[\w().\s,=]*?\.semantics\s*\{\s*heading\(\)\s*\}/);
});

test('Android share poster exposes period and layout groups as TalkBack headings', () => {
  const shareUi = readSource(
    path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile', 'share', 'SharePosterUi.kt'));
  // ADR-ARCH-297 起两句标题进资源，锚点跟着换成 `shareRes.getString(...)`。
  assert.match(shareUi, /Text\(\s*shareRes\.getString\(R\.string\.share_choose_layout\)[\s\S]{0,220}?modifier = Modifier\.semantics\s*\{\s*heading\(\)\s*\}/);
  const periodSelector = between(shareUi, 'private fun SharePeriodSelector', 'private fun SharePeriodOption');
  assert.match(periodSelector, /Text\(\s*shareRes\.getString\(R\.string\.share_period_title\)[\s\S]{0,220}?modifier = Modifier\.semantics\s*\{\s*heading\(\)\s*\}/);
});

test('Android share poster announces generation failures assertively', () => {
  const shareUi = readSource(
    path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile', 'share', 'SharePosterUi.kt'));
  // 错误收起途中仍显示最后一条，所以画的是留住的 shownError，不是已经清空的 generationError。
  assert.match(shareUi, /val shownError = rememberV2Held\(generationError, keep = generationError == null\)/u);
  const errorBlock = between(shareUi, 'shownError?.let', '\n                V2PrimaryButton(');
  // 这条断言原来用 `slice(indexOf(a), indexOf(b))`，而 b 的缩进写错了 4 个空格：`indexOf` 返回 -1，
  // 切片取到倒数第二个字符，等于「整份文件」，`assert.match` 永远能过。现在两端都是硬锚点，
  // 再加一条范围断言，避免以后又被放大成整文件。
  assert.ok(errorBlock.length < 1200, `错误提示块范围异常：${errorBlock.length}`);
  assert.match(errorBlock, /Text\(\s*error,[\s\S]{0,320}?semantics\s*\{\s*liveRegion = LiveRegionMode\.Assertive\s*\}/);
});

test('Android quota provider identities remain readable at regular and large text sizes', () => {
  const androidUi = readAndroidDashboardUi();
  // T10.118c 把「待处理」卡合并进 V2ProviderCard，标题行从两处变成一处；
  // 行数上限是这里要守的东西，卡片数量不是。
  // T10.217 把供应商标题迁到既有 LedgerType.titleM，字号、行高和字重作为一个层级复用。
  // T10.143f 把 Text(...) 改成括号内换行的写法，所以容许 `Text(` 后与收尾 `)` 前的空白。
  const providerNameHeaderBlocks = androidUi.match(/Text\(\s*providerName,[\s\S]{0,180}?style = LedgerType\.titleM,[\s\S]{0,180}?overflow = TextOverflow\.Ellipsis\s*\)/g) ?? [];
  assert.equal(providerNameHeaderBlocks.length, 1);
  providerNameHeaderBlocks.forEach((block) => assert.match(block, /maxLines = 2/));
  assert.doesNotMatch(androidUi, /Text\(\s*providerName,[\s\S]{0,180}?maxLines = if \(largeText\) 2 else 1/);
});

test('Android source analysis keeps long tool and model identities readable', () => {
  const sourceRow = androidUiDeclaration('V2SourceRow');
  assert.match(androidUiDeclaration('V2ToolDistributionCard'), /V2SourceRow\([\s\S]*?label = if \(opensEntity\) toolDisplayName\(item\.name, res\) else item\.name/);
  assert.match(sourceRow, /maxWidth < 280\.dp \|\| LocalDensity\.current\.fontScale > 1\.3f/);
  assert.match(sourceRow, /Text\(\s*label,[\s\S]{0,260}?maxLines = 3,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
  // T10.118c 把窄屏分支的 note 从与数值同行改成独占一行，挤压数值的风险随之消失；
  // 真正要守的是两个分支的 note 都不会无限换行，所以按分支各查一次。
  const noteBlocks = sourceRow.match(/Text\(\s*note,[\s\S]{0,300}?overflow = TextOverflow\.Ellipsis/g) ?? [];
  assert.equal(noteBlocks.length, 2);
  noteBlocks.forEach((block) => assert.match(block, /maxLines = 2/));
  assert.match(sourceRow, /heightIn\(min = 48\.dp\)/);
});

test('Android drill-down and ambient quota identities keep long labels readable', () => {
  const detailBlock = androidUiDeclaration('V2DetailRow');
  assert.match(detailBlock, /\$toolName · \$\{detail\.model\}[\s\S]{0,260}?maxLines = 2,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
  assert.match(detailBlock, /detail_time_and_device[\s\S]{0,400}?detail\.machineId[\s\S]{0,400}?maxLines = 3,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
  const ambientPill = androidUiDeclaration('V2WidgetQuotaPill');
  assert.match(ambientPill, /Text\(\s*providerName,[\s\S]{0,220}?maxLines = 2,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
  const ambientQuotaRow = androidUiDeclaration('V2AmbientQuotaRow');
  assert.match(ambientQuotaRow, /"\$providerName · \$windowLabel"[\s\S]{0,220}?maxLines = 2,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
});

test('Android quota windows and quota wall preserve long identities at every density', () => {
  // T10.143f 起额度页的窗口行由 V2ProviderCard.kt 里新写的 V2ProviderWindowRow 画，数值交给
  // V2QuotaHeadlineValue。先钉住这条调用链，免得换个名字又去守一段死代码。
  assert.match(androidUiDeclaration('V2ProviderCard'), /V2ProviderWindowRow\(palette, provider, window\)/);
  const quotaWindow = androidUiDeclaration('V2ProviderWindowRow');
  // T10.118c 把窗口标签和重置时间提成了 name / resetText 局部量，重置文案也升级为
  // 完整时间戳并区分「上次记录重置」。断言跟着结构走，行数上限一条都不放。
  // 熵治理 260（ADR-ARCH-235）：渲染 API 从 `localizedWindowLabel()` 换成 `renderWindowLabel(res, providerName)`，
  // 名字仍由 `name` 这个局部量承载，行数上限的断言不受影响。
  assert.match(quotaWindow, /val name = window\.renderWindowLabel\(androidRes, providerName\)/);
  // 重置时间整句说完（ADR-ARCH-592）：屏上与读屏是同一句，读屏不再念 UTC 时间戳；没有当前读数时说明是上次记录。
  // 完整时间戳仍在「查看诊断信息」里，「未知」由调用点从资源补（ADR-ARCH-258）。
  assert.match(quotaWindow, /val reset = v2RelativeReset\(window\.resetsAt,[\s\S]{0,120}?quota_reset_unknown\)[\s\S]{0,120}?val resetText = if \(value == null\) [^\n]*quota_reset_last_known, reset\) else reset/);
  assert.match(quotaWindow, /contentDescription = quotaWindowAccessibilityDescription\([\s\S]{0,460}?\bresetText,/);
  assert.match(androidDashboardUiFiles().map((file) => readSource(file)).join('\n'), /quota_resets_at, quotaFullTimestamp\(window\.resetsAt\)/);
  const narrowQuotaRow = between(quotaWindow, 'Column(verticalArrangement', '} else {');
  const regularQuotaRow = tailFrom(quotaWindow, '} else {');
  for (const row of [narrowQuotaRow, regularQuotaRow]) {
    // T10.143f 把 Text(...) 改成括号内换行的写法，容许 `Text(` 后与收尾 `)` 前的空白。
    assert.match(row, /Text\(\s*name,[\s\S]{0,220}?maxLines = 2, overflow = TextOverflow\.Ellipsis\s*\)/);
    assert.match(row, /V2QuotaHeadlineValue\(palette, value, presentation\.status, statusColor\)/);
  }
  // 数值在 T10.143f 升为大字 headline。此前这里要求数值也「两行 + 省略号」，但 T10.143b 方案 B 规格
  // §5.1 写明「文字放大时优先换行、单列、展开详情或显示 `+N`，不缩小字号、不截断数值、不把多列
  // 硬塞」——省略号截断正是它排除的做法。所以数值改守「不截断」：没有行数上限、没有 overflow。
  const headlineValue = androidUiDeclaration('V2QuotaHeadlineValue');
  // 状态文案改由渲染层传入（ADR-ARCH-235），纯函数不再自己渲染。
  assert.match(headlineValue, /val presentation = quotaHeadlinePresentation\(value, status, status\.renderLabel\(/);
  const headlineWithQualifier = androidUiDeclaration('V2QuotaHeadlineWithQualifier');
  assert.match(headlineWithQualifier, /color = palette\.text,[\s\S]{0,80}?style = numberStyle/,
    '额度数字必须使用主文字色');
  assert.match(headlineWithQualifier, /presentation\.qualifier\?\.let[\s\S]{0,180}?style = LedgerType\.caption/,
    '「可用」必须是小号次级标签');
  assert.doesNotMatch(headlineValue, /maxLines|TextOverflow/u, '额度数值又会被截断');
  assert.match(quotaWindow, /FlowRow\([\s\S]{0,240}?severity\?\.let[\s\S]{0,260}?it\.label[\s\S]{0,340}?resetText/,
    '额度档位词与重置时间必须同处元数据行');
  // T10.130：外层只留一句相对说法（「3 天后」），完整时间戳进 contentDescription 与
  // 详情抽屉——详情里本来就有一份逐字相同的，此前两处并存。行数上限照旧要守。
  // 「现在」必须是注入进来的：这行渲染的是相对时间（`重置 4 小时后`），
  // 直接读系统时钟就会让钉死绝对时间戳的截图夹具每过一小时自己变红一次。
  assert.match(quotaWindow,
    // 相对重置时间改为收文本通道（ADR-ARCH-351），锚点跟着改到三参数形式。
    /val reset = v2RelativeReset\(window\.resetsAt, LocalLedgerNow\.current\(\), \w+\)/u);
  assert.match(regularQuotaRow, /Text\(\s*if \(severity == null\) resetText\.atLineStart\(\) else resetText,[\s\S]{0,220}?maxLines = 1, overflow = TextOverflow\.Ellipsis\s*\)/);
  assert.match(quotaWindow, /contentDescription = quotaWindowAccessibilityDescription\([\s\S]{0,600}?resetText/);

  const quotaRing = androidUiDeclaration('V2AmbientQuotaRing');
  assert.match(quotaRing, /emphasized -> providerName/);
  assert.match(quotaRing, /"\$displayName · \$compactWindowLabel"[\s\S]{0,260}?maxLines = 2,[\s\S]{0,160}?overflow = TextOverflow\.Ellipsis/);
  assert.match(quotaRing, /TextAlign\.Center/);

  const quotaWall = androidUiDeclaration('V2AmbientQuotaWall');
  assert.match(quotaWall, /quotaReasonText\(provider\.reasonCode, provider\.scope\)\.render\(res\)[\s\S]{0,180}?maxLines = 2,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);

  // 旧写法从这里切到巨石文件末尾，它恰是文件里最后一个声明，范围就是它本身。
  const freshnessFooter = androidUiDeclaration('V2AmbientFreshnessFooter');
  // T10.130 给这行加了 tnum（此前是 FontFamily.Monospace，中文会掉到另一套字形），
  // 参数多了一行，跨度放宽。要守的仍然是行数上限。
  assert.match(freshnessFooter, /provider\.renderDisplayName\(res\)[\s\S]{0,340}?maxLines = 2,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
});

test('Android trend scrub never invents a cost and never reads another series', () => {
  const logic = readAndroidLogicSources();
  const androidUi = readAndroidDashboardUi();

  // 费用未知必须是 null。写 0.0 会让提示卡显示「费用: ¥0.00」这个从未观测到的数字。
  assert.match(logic, /internal data class ScrubReadout\([\s\S]{0,400}?val cost: Double\?,/);
  const scrubReadout = between(logic, 'internal fun scrubReadout(', 'internal val SCRUB_HOUR_REGEX');
  assert.match(scrubReadout, /if \(comparison != null\) return scrubReadoutForIndex\(comparison, index\)/);
  assert.match(scrubReadout, /cost = null,/);
  // comparison 存在时不得再落到 fallback：诚实空态下槽位数取两条序列的较大值，
  // 越界槽位一旦兜底到 stats.trends，读数就来自另一次查询的另一套时间桶。
  assert.doesNotMatch(scrubReadout, /scrubReadoutForIndex\(comparison, index\) \?:/);
  assert.doesNotMatch(androidUi, /scrubReadoutForIndex\(comparison, index\) \?:/);
  assert.match(androidUi, /scrubIndex\?\.let \{ index -> scrubReadout\(comparison, fallback, index, honestEmptyState, metricMode\) \}/);

  // 提示卡与读屏在费用缺失时都只能少一行，不能替来源编金额。
  // T10.207（T10.154 A08）：提示卡「费用: x」，读屏「预估费用 x」，读不到念「预估费用不可得」。
  // ADR-ARCH-331 起提示卡的两行也进资源，断言改成断「取哪个键 + 金额仍走共用出口」。
  // 汇率可由用户改（我的 › 货币）之后，提示卡必须把当前生效的汇率显式传给共用出口；
  // 只认「调了 v2FormatMoney」会放过拿构建常量换算的写法。
  const trendTooltip = androidUi.match(
    /val costLabel = readout\.cost\?\.let \{[\s\S]{0,160}?R\.string\.trend_cost_label,[\s\S]{0,120}?v2FormatMoney\(([^()]*)\)/u
  );
  assert.ok(trendTooltip, '趋势提示卡的费用行没走共用金额出口 v2FormatMoney');
  const trendTooltipArgs = trendTooltip[1].split(',').map((arg) => arg.trim());
  assert.deepEqual(trendTooltipArgs.slice(0, 4), ['context', 'it', 'isCostMasked', 'currency']);
  assert.ok(
    trendTooltipArgs.slice(4).includes('exchangeRate = exchangeRate'),
    '趋势提示卡没有把当前汇率传给 v2FormatMoney'
  );
  const trendChartFile = androidDashboardUiFiles().map((file) => readSource(file))
    .find((source) => source.includes('R.string.trend_cost_label,'));
  assert.ok(trendChartFile, '找不到趋势提示卡所在的文件');
  const trendChartCode = withoutComments(trendChartFile);
  assert.match(trendChartCode, /val exchangeRate = LocalCnyExchangeRate\.current\b/u, '趋势图的汇率不是当前生效的那一个');
  assert.equal(
    (trendChartCode.match(/\b(?:val|var) exchangeRate\b(?!\s*:)/gu) || []).length, 1,
    '趋势图里的汇率有了第二个来源'
  );
  assert.doesNotMatch(
    trendChartCode, /DEFAULT_CNY_EXCHANGE_RATE|TOKENLEDGER_CNY_EXCHANGE_RATE/u,
    '趋势图直接读了构建时的汇率常量'
  );
  assert.match(androidUi, /if \(primaryLabel != null\) \{[\s\S]{0,400}?if \(secondaryLabel != null\) \{/);
  // ADR-ARCH-328 起费用缺失念的那句也进资源（`common_unavailable` / `daily_amount_unavailable_accessibility`），
  // 断言改成断「取哪两个键」，不再钉常量。
  assert.match(
    logic,
    /ReportMetricMode\.Cost -> readout\.cost\?\.takeIf\(::isKnownCost\)[\s\S]{0,200}?trend_cost_value[\s\S]{0,200}?daily_amount_unavailable_accessibility/
  );

  // 额度数值按单位取整：remaining 常是 limit - used 的浮点差，
  // used = 99.9 曾经显示成「可用 0.09999999999999432%」。
  // 熵治理 260（ADR-ARCH-235）把「标题」从渲染函数改成语义类型，切片终点跟着改名。
  // ADR-ARCH-256：取整逻辑抽成了 `quotaAmountNumber`（`QuotaValueText` 之前的纯计算）。
  const quotaValue = between(logic, 'private fun quotaAmountNumber(', 'private val QUOTA_CURRENCY_SYMBOLS');
  assert.match(quotaValue, /private fun quotaAmountNumber\(amount: Double, unit: QuotaUnit\): String/);
  assert.match(quotaValue, /\.setScale\(scale, java\.math\.RoundingMode\.HALF_UP\)/);
  assert.doesNotMatch(quotaValue, /BigDecimal\.valueOf\(value\)\.stripTrailingZeros/);
});

test('Android low-power ledger keeps long quote sources readable in the fixed footer', () => {
  const landscapeLedger = androidUiDeclaration('V2AmbientLedgerLandscape');
  // ADR-ARCH-289 起出处行走资源模板 `ambient_quote_source_line`，锚点跟着换成 stringResource。
  assert.match(landscapeLedger, /stringResource\(R\.string\.ambient_quote_source_line, quote\.source\)[\s\S]{0,240}?lineHeight = 11\.sp,[\s\S]{0,120}?maxLines = 2,[\s\S]{0,120}?overflow = TextOverflow\.Ellipsis/);
});

test('Android quota summary keeps long provider identities readable on the overview', () => {
  // 旧切片止于 V2InsightStrip，顺带跨过了分段控件那几个声明，这里原样一并取。
  const summaryRow = androidUiDeclaration('V2QuotaSummaryRow', 'Modifier.observeChoiceBounds', 'V2SegmentedToggle');
  assert.match(summaryRow, /Text\(\s*providerName,[\s\S]{0,220}?maxLines = 2,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
  assert.match(summaryRow, /window\.renderCompactWindowLabel\(res, providerName\)[\s\S]{0,300}?maxLines = 2,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
});

test('Android ambient console keeps long daily quote sources readable', () => {
  const dailyQuote = androidUiDeclaration('V2LandscapeDailyQuote');
  assert.match(dailyQuote, /Text\(\s*"— \$\{quote\.source\}"[\s\S]{0,260}?lineHeight = 12\.sp,[\s\S]{0,160}?maxLines = 2,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
});

test('Android filter chips preserve long device, tool, and model identities', () => {
  const filterBlock = androidUiDeclaration('V2ChoiceSection');
  assert.match(filterBlock, /V2ChoiceChip\(\s*palette,\s*label,/);
  assert.match(filterBlock, /horizontalScroll\(rememberScrollState\(\)\)/);
  const chip = androidUiDeclaration('V2ChoiceChip');
  assert.match(chip, /label = \{[\s\S]{0,180}?Text\([\s\S]{0,120}?label,[\s\S]{0,120}?maxLines = 2,[\s\S]{0,100}?overflow = TextOverflow\.Ellipsis/);
  assert.match(chip, /heightIn\(min = V2_TOUCH_TARGET\)/);
});

test('Android heatmap cards do not expose dead click actions', () => {
  // 各段覆盖的声明与拆分前的旧切片逐一对应：实体页那段顺带跨过 V2PaginationErrorCard，
  // 日历卡那段连着月历网格一起切（点整月打开日期选择的断言就落在 V2CalendarMonthGrid 里）。
  const block = (...names) => androidUiDeclaration(...names);
  const entity = block('V2EntityContent', 'V2PaginationErrorCard');
  assert.match(entity, /V2HeatmapCard\(palette, buildInsightCalendarAxis\(stats\.copy\(heatmap = entity\.heatmap\), shown\.query\), compact = true, onClick = null\)/);
  const card = block('V2HeatmapCard');
  assert.match(card, /val cardModifier = onClick\?\.let \{ action ->[\s\S]*?\.clickable\(role = Role\.Button, onClickLabel = actionLabel, onClick = action\)[\s\S]*?\}\s*\?: Modifier/);
  assert.match(card, /if \(compact && onClick != null\) Icon\(\s*Icons\.Default\.ChevronRight/);
  const calendar = block('V2InsightCalendarCard', 'V2CalendarMonthGrid');
  assert.match(calendar, /buildInsightCalendarAxis\(stats, query, format\)/);
  assert.match(calendar, /buildInsightCalendarAxis\(calendarState, format\)/);
  // T10.209：点整月不再是"抓月内第一个非空格子直接开单日"的临时接线（那样点哪个格子都一样，
  // 是名副其实的死点击），改成打开真的月面板，点面板里的可信日期才到 onOpenDay。
  assert.match(calendar, /V2CalendarMonthGrid\(palette, axis, focusMonth, onFocusRestored\) \{ month -> openMonth = month\.toString\(\) \}/);
  assert.match(calendar, /V2CalendarMonthPanel\(palette, yearMonth, axis, onDismiss = \{ openMonth = null \}\)[\s\S]*?onOpenDay\(date\)/);
  assert.match(calendar, /val canPickDay = dateAxis\.isTrusted && dateAxis\.cells\.any\(InsightCalendarCell::selectable\)/);
  assert.match(calendar, /if \(showDayPicker && canPickDay\) \{\s*V2SingleDayDialog\(palette, dateAxis, pickerDate,[\s\S]*?onOpenDay\(date\)/);
  assert.doesNotMatch(calendar, /Modifier\.clickable[\s\S]{0,100}onOpenDay\(cell\.date/);
  const chart = block('V2HeatmapChart');
  assert.match(chart, /axisCell\?\.selectable == true/);
  assert.match(chart, /if \(onOpenDay != null\) \{\s*onOpenDay\(date\)/);

});

test('Android 日历五级色阶图例与三处格子共用同一张表，不能各画各的', () => {
  // T10.209 范围 1（回归 P2-9：图例是硬编码 4 档透明度，格子按峰值线性插值，两边对不上）。
  // 不掏一份"色值断言"去比对（色值本身可能因主题/E-ink 变化），而是断言四处渲染点用的是
  // 同一个分级函数 heatLevel(...) 与同一张表 palette.tokens.heat——只要四处都读同一张表、
  // 同一个函数，就没有第二份色阶可以走偏；哪一处改用了别的表或自己重新分档，这里就会先红。
  const legend = withoutComments(androidUiDeclaration('V2HeatmapScaleLegend'));
  assert.match(legend, /palette\.tokens\.heat\.forEach/, '图例不再直接遍历 palette.tokens.heat');
  // 旧图例（V2ChartLegends.kt 的 V2HeatmapLegend，P2-9 的成因）是 `val blocks = listOf(palette.raised,
  // ...blue.copy(alpha = 0.35f)...)` 手写四档透明度；只挡这个具体形状。
  assert.doesNotMatch(legend, /listOf\(\s*palette\.raised/, '图例又开始手写透明度色阶（P2-9 的成因）');
  // R-69 P2-2（方案 §7.4）：色阶后面要有覆盖外 / 当前查询 / 未来三个线索键，样本与格子同一段画法。
  // ADR-ARCH-275：线索键的文案已进资源，守「三个键都在、顺序不变」。
  assert.match(legend, /V2HeatmapCueKey\(palette, stringResource\(R\.string\.heatmap_outside_coverage\)\)[\s\S]*?V2HeatmapCueKey\(palette, stringResource\(R\.string\.heatmap_current_range\)\)[\s\S]*?V2HeatmapCueKey\(palette, stringResource\(R\.string\.heatmap_future\)\)/u,
    '图例缺了覆盖外 / 当前查询 / 未来的线索键');
  assert.match(withoutComments(androidUiDeclaration('V2HeatmapCueKey')), /drawHeatmapCell\(/u, '图例键没有用格子的画法 drawHeatmapCell');

  // 三处格子（年度小格、月面板日格、近 12 周热力）不要求写成同一行内联；只要求分级接的是共享分级函数、
  // 上色都从 palette.tokens.heat[] 取——两个都在，才不是自己另起了一份。
  const miniMonth = withoutComments(androidUiDeclaration('V2MiniMonthCanvas'));
  assert.match(miniMonth, /heatLevel\(/, '年度小格没有调用共享分级函数 heatLevel');
  assert.match(miniMonth, /palette\.tokens\.heat\[/, '年度小格没有从共享色阶 palette.tokens.heat 取色');

  // 月面板（R-69 FI-3）：级别只从 monthPanelDays 拿——阈值取整条 axis（与年度小格同一把尺子）再经 heatLevel，
  // 行为由 JVM 测试 InsightCalendarMonthsTest.monthPanelLevelsUseTheAxisWideScale 锁住；日格自己不再分级。
  assert.match(withoutComments(androidUiDeclaration('V2CalendarMonthPanelContent')), /monthPanelDays\(axis, yearMonth\)/u,
    '月面板不再从共享的 monthPanelDays 取级别');
  const dayCell = withoutComments(androidUiDeclaration('V2CalendarDayCell'));
  assert.match(dayCell, /palette\.tokens\.heat\[level\]/, '月面板日格没有从共享色阶 palette.tokens.heat 取色');
  assert.doesNotMatch(dayCell, /heatLevel(?:Thresholds)?\(/u, '月面板日格又自己分级，没用 monthPanelDays 给的级别');
  const monthsSource = withoutComments(readSource(path.join(ANDROID_MOBILE_DIR, 'InsightCalendarMonths.kt')));
  const monthPanelDays = monthsSource.match(/internal fun monthPanelDays\([\s\S]*?\n\}/u)?.[0] ?? '';
  assert.match(monthPanelDays, /heatLevelThresholds\(knownNonZeroTokens\(axis\.cells\)\)[\s\S]*?heatLevel\(tokens, thresholds\)/u,
    '月面板的级别不再取整条 axis 的分位阈值与共享分级函数');

  const heatmapChart = withoutComments(androidUiDeclaration('V2HeatmapChart'));
  assert.match(heatmapChart, /heatLevel\(/, '近 12 周热力没有调用共享分级函数 heatLevel');
  assert.match(heatmapChart, /palette\.tokens\.heat\[/, '近 12 周热力没有从共享色阶 palette.tokens.heat 取色');
  assert.match(heatmapChart, /drawHeatmapCell\(plan, ink\)/u, '近 12 周热力没有用与图例键共用的画法 drawHeatmapCell');
  assert.doesNotMatch(heatmapChart, /\blerp\(/, '近 12 周热力又改回了线性插值（P2-9 的成因）');
});

test('Android strings never double-escape percent signs', () => {
  // ADR-ARCH-391：无参字符串里的 `%%` 会原样显示成两个百分号；带参模板里 `%%%%` 会格式化成两个。
  // 中英双语都要守住：源文件里出现即报。
  for (const file of ['values', 'values-en']) {
    const text = readSource(
      path.join(process.cwd(), 'apps/android/app/src/main/res', file, 'strings.xml'));
    assert.doesNotMatch(text, /0%%/, `${file}: 无参文案里的 0%% 会显示成两个百分号`);
    assert.doesNotMatch(text, /%\d+\$d%%%%/, `${file}: 带参文案里的 %%%% 会格式化成两个百分号`);
  }
});

test('Android quota summary keeps one actionable accessibility node', () => {
  // 点击标签已入资源（ADR-ARCH-359），锚点跟着改成资源取法。
  assert.match(androidUiDeclaration('V2QuotaSummaryCard'), /\.clickable\(\s*role = Role\.Button,\s*onClickLabel = [\w.]+\.getString\(R\.string\.quota_summary_open_details\),\s*onClick = onClick\s*\)\s*\.semantics\(mergeDescendants = true\)/);
});

test('CI keeps Android screenshot goldens on the macOS source host', () => {
  const workflow = readSource(
    path.join(process.cwd(), '.github', 'workflows', 'ci.yml'));
  const androidTest = workflow.match(/\n  android-test:\n([\s\S]*?)(?=\n  [a-z0-9-]+:\n)/)?.[1] ?? '';
  const androidScreenshot = workflow.match(/\n  android-screenshot:\n([\s\S]*?)(?=\n  [a-z0-9-]+:\n)/)?.[1] ?? '';
  assert.match(androidTest, /runs-on: ubuntu-latest/);
  assert.doesNotMatch(androidTest, /validateDebugScreenshotTest/);
  assert.match(androidScreenshot, /runs-on: macos-15/);
  assert.match(androidScreenshot, /validateDebugScreenshotTest/);
});

test('CI runs every main commit to completion and reports main failures', () => {
  const workflows = path.join(process.cwd(), '.github', 'workflows');
  const ci = readSource(path.join(workflows, 'ci.yml'));
  // main 上按提交分组、互不取消；只有 PR 分支的新推送才取消旧 run。
  assert.match(ci, /group: ci-\$\{\{ github\.workflow \}\}-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.sha \}\}/);
  assert.match(ci, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  const alert = readSource(path.join(workflows, 'main-ci-alert.yml'));
  assert.match(alert, /workflows: \[ TokenLedger CI \]/);
  assert.match(alert, /branches: \[ main \]/);
  // 告警串行写 Issue，排队不能被后来的 run 顶掉。
  assert.match(alert, /group: main-ci-alert\n  cancel-in-progress: false\n  queue: max/);
  // 去重键是 run id + 第几次尝试：重复投递不重复记，重跑（新尝试）照常记。
  assert.match(alert, /MARKER="<!-- main-ci-alert run=\$RUN_ID attempt=\$RUN_ATTEMPT -->"/);
  assert.match(alert, /grep -qxF "\$MARKER"/);
  assert.equal((alert.match(/echo "\$MARKER"/g) || []).length, 2);
  assert.match(alert, /github\.event\.workflow_run\.event == 'push'/);
  // 提交消息只经文件交给 gh，不拼进 shell。
  assert.doesNotMatch(alert, /\$\{\{ github\.event\.workflow_run\.(head_commit|display_title)/);
});

test('cloud connection rejects secret credentials and non-local HTTP', () => {
  const url = 'https://example.supabase.co';
  const publishableKey = 'sb_publishable_1234567890';
  const serviceRoleJwt = [
    Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url'),
    Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url'),
    'signature',
  ].join('.');

  assert.match(
    validateCloudConnectionConfig({ supabase_url: url, supabase_key: 'sb_secret_12345678901234567890' }),
    /secret\/service role/,
  );
  assert.match(
    validateCloudConnectionConfig({ supabase_url: url, supabase_key: serviceRoleJwt }),
    /secret\/service role/,
  );
  assert.match(
    validateCloudConnectionConfig({
      supabase_url: 'http://example.supabase.co',
      supabase_key: publishableKey,
    }),
    /HTTPS/,
  );
  assert.equal(
    validateCloudConnectionConfig({
      supabase_url: 'http://localhost:54321',
      supabase_key: publishableKey,
    }),
    null,
  );
});

test('cloud credentials fail closed for malformed email and blank password', () => {
  assert.match(validateCloudCredentials('not-an-email', 'password'), /有效邮箱/);
  assert.match(validateCloudCredentials('user@example.com', ''), /密码/);
  assert.equal(validateCloudCredentials(' user@example.com ', 'password'), null);
});

test('cloud stats LKG keys bind the normalized project origin and authenticated user', () => {
  assert.equal(
    normalizeCloudOrigin(' HTTPS://Project.Example.COM:443/rest/v1/ '),
    'https://project.example.com',
  );
  assert.equal(normalizeCloudOrigin('https://user:secret@project.example.com'), null);
  assert.equal(normalizeCloudOrigin('not-a-url'), null);

  const first = statsSnapshotKey(
    'cloud',
    'today',
    'all_cloud',
    'https://project.example.com/rest/v1',
    'user-a',
  );
  const sameBinding = statsSnapshotKey(
    'cloud',
    'today',
    'all_cloud',
    'https://PROJECT.example.com:443/',
    ' user-a ',
  );
  const otherUser = statsSnapshotKey(
    'cloud',
    'today',
    'all_cloud',
    'https://project.example.com',
    'user-b',
  );
  const otherProject = statsSnapshotKey(
    'cloud',
    'today',
    'all_cloud',
    'https://other.example.com',
    'user-a',
  );
  assert.equal(first, sameBinding);
  assert.notEqual(first, otherUser);
  assert.notEqual(first, otherProject);
  assert.equal(cloudStatsIdentity('https://project.example.com', ''), null);
  assert.equal(
    statsSnapshotKey('cloud', 'today', 'all_cloud', 'https://project.example.com', ''),
    null,
    'unauthenticated failures cannot recover another user snapshot',
  );
  assert.equal(
    statsSnapshotKey('local', 'today', 'ignored', 'https://project.example.com', 'user-a'),
    'local\u001etoday\u001eall_cloud',
  );

  const snapshots = new Map([
    [first, { owner: 'user-a' }],
    [otherUser, { owner: 'user-b' }],
    ['local\u001etoday\u001eall_cloud', { owner: 'local' }],
  ]);
  clearCloudStatsSnapshots(snapshots);
  assert.deepEqual([...snapshots.keys()], ['local\u001etoday\u001eall_cloud']);
});

test('legacy cloud wallpaper consent stays paused until the cloud trust gates pass', () => {
  const legacy = {
    ...DEFAULT_SETTINGS,
    wallpaper_consent_version: 0,
    wallpaper_desktop_enabled: true,
    wallpaper_lockscreen_enabled: true,
    wallpaper_dynamic_bg_enabled: false,
    wallpaper_use_cloud: true,
  };
  const blocked = resolveWallpaperConsentSettings(legacy, true, false);
  assert.equal(blocked.kind, 'blocked');
  assert.match(blocked.message, /授权仍保持暂停/);

  const restored = resolveWallpaperConsentSettings(legacy, true, true);
  assert.equal(restored.kind, 'ready');
  assert.equal(restored.settings.wallpaper_consent_version, 1);
  assert.equal(restored.settings.wallpaper_desktop_enabled, true);
  assert.equal(restored.settings.wallpaper_lockscreen_enabled, true);
  assert.equal(restored.settings.wallpaper_use_cloud, true);

  const declined = resolveWallpaperConsentSettings(legacy, false, false);
  assert.equal(declined.kind, 'ready');
  assert.equal(declined.settings.wallpaper_consent_version, 1);
  assert.equal(declined.settings.wallpaper_desktop_enabled, false);
  assert.equal(declined.settings.wallpaper_lockscreen_enabled, false);
  assert.equal(declined.settings.wallpaper_dynamic_bg_enabled, false);
  assert.equal(declined.settings.wallpaper_use_cloud, false);
});

test('cloud recovery distinguishes expired sessions, missing RPC and offline failures', () => {
  // 不是 Rust 原文的来源（PostgREST 报错、浏览器 fetch、前端自检）走关键词兜底，归类不变。
  assert.equal(classifyCloudFailure(new Error('JWT expired')).kind, 'session-expired');
  assert.equal(
    classifyCloudFailure(new Error('function public.get_dashboard_stats_v2 does not exist')).kind,
    'capability-missing',
  );
  assert.equal(classifyCloudFailure(new TypeError('Failed to fetch')).kind, 'offline');
  assert.equal(classifyCloudFailure(new Error('Stats v2 RPC 尚未部署')).kind, 'capability-missing');
  assert.equal(classifyCloudFailure('permission denied for table usage_records').kind, 'permission');

  // T10.200（root R-60）：桌面端交给前端的云端错误原文，逐字从 Rust 源码里读出来再归类。Rust 改了
  // 措辞、加了新的失败种类而 classifyCloudFailure 没跟上时，这里变红，不会悄悄落进关键词兜底。
  const rust = readBackendSources();
  const rustLiteral = (literal) => {
    assert.ok(rust.includes(`"${literal}"`), `Rust 源码里已找不到这句错误原文，请同步 classifyCloudFailure：${literal}`);
    return literal;
  };
  const rustConst = (name) => {
    const match = new RegExp(`const ${name}: &str =\\s*"([^"]*)";`).exec(rust);
    assert.ok(match, `Rust 源码里找不到常量 ${name}`);
    return match[1];
  };
  // 中英两句的常量（`language::Text`）：界面可能收到任一种，归类必须相同。
  const rustTexts = (name) => {
    const match = new RegExp(`const ${name}: crate::language::Text =\\s*crate::language::Text::new\\(\\s*"([^"]*)",\\s*"([^"]*)",?\\s*\\);`).exec(rust);
    assert.ok(match, `Rust 源码里找不到双语常量 ${name}`);
    return [match[1], match[2]];
  };
  const format = (literal, ...values) => {
    let index = 0;
    return rustLiteral(literal).replace(/\{[a-z_]*\}/g, () => values[index++]);
  };
  const cases = [
    // CloudRpcFailure::safe_message
    [format("Cloud capability '{}' is unavailable.", 'get_dashboard_stats_v2'), 'capability-missing'],
    // 旧服务器诚实降级的统一措辞（含中文弯引号），原先写死中文原文的那条断言（T10.180 评审 P2-2、
    // T10.185 评审 FI-3a/FI-3b）改为直接读 Rust 常量，覆盖不变。
    ...rustTexts('CUSTOM_RANGE_CLOUD_UNSUPPORTED').map((text) => [text, 'range-unsupported']),
    [rustLiteral('Cloud session is not authorized. Please sign in again.'), 'session-expired'],
    [format('Cloud RPC request failed (HTTP {status}).', '500'), 'service'],
    [format('Cloud RPC request failed (HTTP {status}).', '502'), 'service'],
    [format('Cloud RPC request failed (HTTP {status}).', '503'), 'service'],
    [format('Cloud RPC request failed (HTTP {status}).', '429'), 'service'],
    [format('Cloud RPC request failed (HTTP {status}).', '408'), 'offline'],
    [format('Cloud RPC request failed (HTTP {status}).', '403'), 'permission'],
    [format('Cloud RPC request failed (HTTP {status}).', '401'), 'session-expired'],
    [format('Cloud RPC request failed (HTTP {status}).', '400'), 'capability-missing'],
    [format('Cloud RPC request failed (HTTP {status}).', '404'), 'capability-missing'],
    [rustLiteral('Cloud RPC request could not be completed.'), 'offline'],
    [rustLiteral('Cloud RPC request was superseded by a newer session state.'), 'service'],
    [rustLiteral('Cloud RPC returned an invalid response.'), 'service'],
    // 看板取数的外层包装与响应校验
    [format('Cloud dashboard does not support the requested multi-filter/search query: {}', "Cloud capability 'get_dashboard_stats_v2' is unavailable."), 'capability-missing'],
    [rustLiteral('Cloud Stats v2 response is missing its query echo.'), 'capability-missing'],
    [rustLiteral('Cloud Stats v2 response has a malformed query echo.'), 'capability-missing'],
    [rustLiteral('Cloud Stats v2 response query echo does not match the request.'), 'capability-missing'],
    [rustLiteral('Cloud Stats v2 response is missing its entity echo.'), 'capability-missing'],
    [rustLiteral('Cloud Stats v2 response has a malformed entity echo.'), 'capability-missing'],
    [rustLiteral('Cloud Stats v2 response entity echo does not match the request.'), 'capability-missing'],
    [rustLiteral('Cloud Stats v2 response unexpectedly contains an entity echo.'), 'capability-missing'],
    [rustLiteral('cloud RPC returned a non-object response'), 'capability-missing'],
    [rustLiteral('cloud dashboard response is invalid'), 'capability-missing'],
    [format('Cloud client unavailable: {error}', 'builder error'), 'service'],
    // 会话刷新与会话闸门
    [rustLiteral('Please sign in to Supabase first.'), 'session-expired'],
    [rustLiteral('Please configure Supabase URL and publishable key first.'), 'session-expired'],
    [rustLiteral('Supabase session expired. Please sign in again.'), 'session-expired'],
    [format('Supabase API request failed (HTTP {}).', '502'), 'service'],
    [format('Supabase API request failed (HTTP {}).', '500'), 'service'],
    [format('Supabase API request failed (HTTP {}).', '404'), 'service'],
    [format('Supabase API request failed (HTTP {}).', '403'), 'permission'],
    [format('Supabase API request failed (HTTP {}).', '401'), 'session-expired'],
    [format('Supabase session refresh client unavailable: {error}', 'builder error'), 'service'],
    [rustLiteral('Invalid Supabase refresh response.'), 'service'],
    [rustConst('SESSION_OPERATION_SUPERSEDED'), 'service'],
    [rustConst('REFRESH_FLIGHT_INTERRUPTED'), 'service'],
    [rustLiteral('Supabase session use is blocked until sign-out cleanup completes.'), 'session-expired'],
    // 本机安全存储
    [rustLiteral('stored Supabase session is invalid: required session fields are empty.'), 'session-expired'],
    [rustLiteral('stored Supabase session is invalid: credential encoding or JSON shape is unsupported.'), 'session-expired'],
    [format('system keyring unavailable: {e}', 'Platform secure storage failure'), 'session-expired'],
    [format('failed to read Supabase session from keyring: {e}', 'Platform secure storage failure'), 'session-expired'],
    [format('failed to migrate legacy Supabase session in keyring: {e}', 'Platform secure storage failure'), 'session-expired'],
    [format('failed to store Supabase session in keyring: {e}', 'Platform secure storage failure'), 'session-expired'],
    [format('failed to clear Supabase session from keyring: {e}', 'Platform secure storage failure'), 'session-expired'],
    [rustConst('CACHED_KEYRING_READ_FAILURE'), 'session-expired'],
    [rustLiteral('Unable to read cloud session safety state.'), 'session-expired'],
    [rustLiteral('Unable to save cloud session safety state.'), 'session-expired'],
    [rustLiteral('Unable to read cloud session keyring safety state.'), 'session-expired'],
    [rustLiteral('Unable to save cloud session keyring safety state.'), 'session-expired'],
    [rustLiteral('Unable to acquire cloud session safety lock.'), 'session-expired'],
    [rustLiteral('Unable to release cloud session safety lock.'), 'session-expired'],
    [rustLiteral('Cloud session safety epoch is exhausted.'), 'session-expired'],
  ];
  // send_cloud_request_with_retry 的原文是「{context} failed [{种类}]: {reqwest 错误}」；会话刷新里
  // connect/timeout/network 是网络问题，不是登录过期（旧关键词兜底会因为 session 一词判成登录过期）。
  assert.ok(rust.includes('send_cloud_request_with_retry("Supabase session refresh"'));
  assert.ok(rust.includes('return Err(format!("{context} failed [{}]: {error}", kind.label()));'));
  for (const [label, kind] of [['connect', 'offline'], ['timeout', 'offline'], ['network', 'offline'], ['other', 'service']]) {
    assert.ok(rust.includes(`=> "${label}",`), `CloudSendErrorKind 不再有 ${label}`);
    cases.push([
      `Supabase session refresh failed [${label}]: error sending request`,
      kind,
    ]);
  }
  for (const [message, kind] of cases) {
    const described = classifyCloudFailure(new Error(message));
    assert.equal(described.kind, kind, message);
    assert.equal(described.message, message);
    assert.equal(classifyCloudFailure(message).kind, kind, message);
    // useStats 写进看板的是「标签：原文」；看板拿这段文字再归类，必须得到同一类（恢复动作按它选）。
    assert.deepEqual(classifyCloudFailure(`${described.label}：${described.message}`), described, message);
  }
  // root R-60 点名的几条：Superseded 不能说成「登录状态已过期」。
  assert.notEqual(classifyCloudFailure(rustConst('SESSION_OPERATION_SUPERSEDED')).label, '登录状态已过期');
  assert.notEqual(classifyCloudFailure('Cloud RPC request was superseded by a newer session state.').label, '登录状态已过期');

  // safe_message 的每一个分支都必须在上表里：CloudRpcFailureKind 新增一种、或改了某一支的原文，这里变红。
  const safeMessageStart = rust.indexOf('fn safe_message(self) -> String {');
  assert.ok(safeMessageStart > 0, 'Rust 源码里找不到 CloudRpcFailure::safe_message');
  const safeMessageBody = rust
    .slice(safeMessageStart, rust.indexOf('\n    }\n}', safeMessageStart))
    .replace(/\/\/[^\n]*/g, '');
  const coveredSources = new Set([
    "Cloud capability '{}' is unavailable.",
    'Cloud session is not authorized. Please sign in again.',
    'Cloud RPC request failed (HTTP {status}).',
    'Cloud RPC request could not be completed.',
    'Cloud RPC request was superseded by a newer session state.',
    'Cloud RPC returned an invalid response.',
  ]);
  const safeMessageLiterals = [...safeMessageBody.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(safeMessageLiterals)].sort(), [...coveredSources].sort());
  assert.match(safeMessageBody, /CloudRpcFailureKind::RangeUnsupported => CUSTOM_RANGE_CLOUD_UNSUPPORTED\.to_string\(\)/);
  const enumStart = rust.indexOf('enum CloudRpcFailureKind {');
  const enumBody = rust.slice(enumStart, rust.indexOf('\n}', enumStart)).replace(/\/\/[^\n]*/g, '');
  assert.deepEqual(
    [...enumBody.matchAll(/^\s{4}(\w+)/gm)].map((match) => match[1]).sort(),
    ['AuthRequired', 'Http', 'InvalidResponse', 'MissingSignature', 'RangeUnsupported', 'Superseded', 'Transport'],
  );
  assert.match(rust, /else if matches!\(status\.as_u16\(\), 401 \| 403\) \{\n\s*CloudRpcFailureKind::AuthRequired/);
});

test('Stats v2 and sync completion checks fail closed', () => {
  assert.equal(isStatsV2Capable(null), false);
  assert.equal(isStatsV2Capable({ meta: { contractVersion: 1 } }), false);
  assert.equal(isStatsV2Capable({ meta: { contractVersion: 2 } }), true);

  assert.equal(isSuccessfulCloudSyncResult(null), false);
  assert.equal(isSuccessfulCloudSyncResult({ success: false, message: '上传失败' }), false);
  assert.equal(isSuccessfulCloudSyncResult({ success: true }), false);
  assert.equal(isSuccessfulCloudSyncResult({ success: true, message: '上传完成' }), true);
  assert.equal(isSuccessfulCloudSyncResult({ success: true, message: '上传完成', warning: null }), true);
  assert.equal(isSuccessfulCloudSyncResult({ success: true, message: '上传完成', warning: '' }), true);
  assert.equal(isSuccessfulCloudSyncResult({
    success: true,
    message: '上传完成',
    warning: '汇总刷新待确认',
  }), false);
});

test('shared dashboard fixtures preserve v1, v2, missing and additive field semantics', () => {
  const legacy = dashboardFixture('legacy-v1.json');
  const complete = dashboardFixture('complete-v2.json');
  const missingOptionals = dashboardFixture('missing-optionals-v2.json');
  const unknownFields = dashboardFixture('unknown-fields-v2.json');
  const unknownCostAndCache = dashboardFixture('unknown-cost-cache-provenance-v2.json');

  assert.equal(legacy.meta?.contractVersion, undefined);
  assert.equal(hasCloudCapability(legacy, 'detailPagination'), false);

  assert.equal(complete.summary.inputTokens + complete.summary.outputTokens, 1200);
  assert.equal(complete.historyPage.totalCount, 3);
  assert.equal(hasCloudCapability(complete, 'detailPagination'), true);
  assert.equal(hasCloudCapability(complete, 'entityDashboard'), true);
  assert.equal(hasCloudCapability(complete, 'multiFilterSearch'), true);
  assert.equal(complete.comparison.current.series.length, 11);
  assert.equal(complete.machineDistribution[0].tokens, 1200);
  const completeTrend = deriveTrendComparison(complete.comparison);
  assert.ok(Math.abs(completeTrend.average.current - (1200 / 11)) < 1e-9);
  assert.ok(Math.abs(completeTrend.average.previous - (800 / 11)) < 1e-9);
  assert.ok(Math.abs(completeTrend.average.absolute - (400 / 11)) < 1e-9);
  assert.ok(Math.abs(completeTrend.average.percent - 50) < 1e-9);

  assert.equal(missingOptionals.comparison, undefined);
  assert.equal(missingOptionals.historyPage, undefined);
  assert.equal(missingOptionals.machineDistribution, undefined);
  assert.equal(hasCloudCapability(missingOptionals, 'detailPagination'), false);

  assert.equal(unknownFields.summary.inputTokens + unknownFields.summary.outputTokens, 3);
  assert.equal(hasCloudCapability(unknownFields, 'detailPagination'), true);
  assert.deepEqual(unknownFields.futureTopLevelEnvelope, { schema: 3 });

  assert.equal(unknownCostAndCache.models['known-free'].cost, 0);
  assert.equal(unknownCostAndCache.models['unknown-cost-combined-cache'].cost, undefined);
  const costRows = modelCostDistribution(
    Object.values(unknownCostAndCache.models),
    unknownCostAndCache.summary.totalCost,
  );
  assert.equal(costRows.find((row) => row.model.name === 'known-free')?.cost, 0);
  assert.equal(costRows.find((row) => row.model.name === 'unknown-cost-combined-cache')?.cost, null);
  assert.deepEqual(splitModelCacheRead(unknownCostAndCache.models['explicit-split']), {
    cacheRead: 80,
    cacheWrite: 20,
  });
  assert.deepEqual(splitModelCacheRead(unknownCostAndCache.models['unknown-cost-combined-cache']), {
    cacheRead: null,
    cacheWrite: null,
  });
  assert.deepEqual(splitModelCacheRead(unknownCostAndCache.models['inconsistent-cache-split']), {
    cacheRead: null,
    cacheWrite: null,
  });
});

test('device distribution is shown only for a supported all-device cloud query', () => {
  const complete = dashboardFixture('complete-v2.json');
  const allDevices = {
    ...complete,
    machineDistribution: [
      complete.machineDistribution[0],
      { ...complete.machineDistribution[0], value: 'studio-pc', tokens: 400 },
    ],
    meta: {
      ...complete.meta,
      query: { ...complete.meta.query, machines: [], machine: null },
    },
  };

  assert.equal(shouldShowDeviceDistribution('cloud', allDevices), true);
  assert.equal(shouldShowDeviceDistribution('local', allDevices), false);
  assert.equal(shouldShowDeviceDistribution('cloud', complete), false);
  assert.equal(
    shouldShowDeviceDistribution('cloud', dashboardFixture('missing-optionals-v2.json')),
    false,
  );
  assert.throws(
    () => parseStatsDataContract({
      ...complete,
      machineDistribution: [{ value: 'studio-pc', tokens: Number.NaN, requests: 1, cost: 0 }],
    }),
    /machineDistribution/,
  );
});

test('shared multi-filter fixtures freeze canonical arrays, aliases and literal search', () => {
  const multi = queryFixture('multi-filter-search-query-v2.json');
  const legacy = queryFixture('legacy-single-query-v2.json');

  assert.deepEqual(normalizeStatsQuery(multi.input), multi.normalized);
  assert.deepEqual(normalizeStatsQuery(multi.preservedWhitespaceCase.input), multi.preservedWhitespaceCase.normalized);
  for (const invalid of multi.invalidCases) {
    assert.throws(
      () => normalizeStatsQuery(invalid.input),
      (error) => error?.code === invalid.expectedError,
      invalid.name,
    );
  }

  assert.deepEqual(normalizeStatsQuery(legacy.oldV2ResponseMetaQuery), legacy.oldV2ResponseNormalized);
  for (const fixtureCase of legacy.cases) {
    if (fixtureCase.outcome === 'reject') {
      assert.throws(() => normalizeStatsQuery(fixtureCase.input), (error) => error?.code === 'singular-plural-conflict');
    } else {
      assert.deepEqual(normalizeStatsQuery(fixtureCase.input), fixtureCase.normalized);
    }
  }

  for (const searchCase of multi.searchCases) {
    const actual = searchCase.candidates
      .filter((candidate) => matchesLiteralQuerySearch(searchCase.query, [
        candidate.tool,
        candidate.model,
        candidate.machineId,
        candidate.sessionId,
      ]))
      .map((candidate) => candidate.id);
    assert.deepEqual(actual, searchCase.matchingIds, searchCase.query);
  }

  const entity = normalizeEntitySelector(multi.entityRequest.entity);
  const entityQuery = normalizeStatsQuery(multi.entityRequest.query);
  assert.equal(queryEchoMatches(entityQuery, entityQuery, entity, entity), true);
  assert.equal(queryEchoMatches(entityQuery, entityQuery, { ...entity, id: 'other' }, entity), false);
  assert.equal(queryEchoMatches(entityQuery, entityQuery, entity), false);
});

test('entity drill-down binds explicit tool identity and local scope drops cloud device state', () => {
  const inherited = {
    tools: ['claude', 'codex'],
    models: ['gpt-5-codex'],
    machines: ['Studio-PC'],
    search: 'SESSION-001',
  };
  assert.deepEqual(filtersForEntityDrilldown(inherited, 'model', 'codex'), {
    tools: ['codex'],
    models: [],
    machines: ['Studio-PC'],
    search: 'SESSION-001',
  });
  assert.deepEqual(filtersForEntityDrilldown(inherited, 'tool'), {
    tools: [],
    models: ['gpt-5-codex'],
    machines: ['Studio-PC'],
    search: 'SESSION-001',
  });
  assert.deepEqual(scopeMachineSelection('cloud', 'Studio-PC'), {
    deviceFilter: 'Studio-PC',
    machines: ['Studio-PC'],
  });
  assert.deepEqual(scopeMachineSelection('local', 'Studio-PC'), {
    deviceFilter: 'all_cloud',
    machines: [],
  });
  const entityHook = readSource(path.join(process.cwd(), 'src', 'hooks', 'useEntityDashboard.ts'));
  const logsTable = readSource(path.join(process.cwd(), 'src', 'components', 'LogsTable.tsx'));
  assert.match(entityHook, /focusWhenMounted\('details-page-title'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'utils', 'focusWhenMounted.ts')), /element\.focus\(\{ preventScroll: true \}\)/);
  assert.match(logsTable, /<h1 id="details-page-title" className="page-title" tabIndex=\{-1\}>\{t\('logs\.title'\)\}<\/h1>/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'logs\.title': '消耗明细'/);
});

test('multi-filter capability fails closed when query echo is absent or conflicting', () => {
  const complete = queryFixture('complete-v2.json');
  assert.throws(
    () => parseStatsDataContract({ ...complete, meta: { ...complete.meta, query: undefined } }),
    /缺少 query echo/,
  );
  assert.throws(
    () => parseStatsDataContract({
      ...complete,
      meta: { ...complete.meta, query: { ...complete.meta.query, model: 'other' } },
    }),
    (error) => error?.code === 'singular-plural-conflict',
  );
});

test('metrics skeleton stays static and never staggers per card', () => {
  const skeleton = readSource(path.join(process.cwd(), 'src', 'components', 'LoadingSkeleton.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  // DESIGN §4.4: ordinary content stacks must not replay per-card entrance
  // animations; the skeleton placeholder must not look interactive either.
  assert.doesNotMatch(skeleton, /animationDelay/);
  assert.match(css, /\.metric-card\.is-skeleton,[\s\S]*?\.metric-card\.is-skeleton:hover \{[\s\S]*?transform:\s*none;[\s\S]*?pointer-events:\s*none;/);
  assert.match(css, /\.metric-card\.is-skeleton::before \{\s*display:\s*none;/);
});

test('dashboard defaults keep KPI then comparison trend while allowing stored module order', () => {
  const source = populatedDashboardSource();
  assert.match(
    source,
    /<MetricsGrid[^>]*\/>[\s\S]*?<TrendPanel[\s\S]*?<QuotaPanel/,
  );

  const trend = source.indexOf('<TrendPanel');
  const contributorGrid = source.indexOf('<UsageSplitPanel');
  assert.ok(trend !== -1 && contributorGrid !== -1 && trend < contributorGrid);
  // 卡片顺序由当前布局决定（dashboardLayout.ts）；默认布局沿用改版前的顺序：统计条、额度要点、趋势、额度详情、拆分。
  const layout = readSource(path.join(process.cwd(), 'src', 'utils', 'dashboardLayout.ts'));
  assert.match(layout, /DASHBOARD_CARD_IDS = \[\s*'metrics',\s*'quotaHighlights',\s*'trend',\s*'quota',\s*'split',/);
  assert.match(source, /<DashboardLayoutGrid[\s\S]*?cards=\{layoutCards\}/);
});

test('overview day drill opens a single-day review and model cost reports use every model (T10.158)', () => {
  // Audit P0-1: search only covers tool/model/machine/session, so writing the
  // date into it always returned zero rows. The drill goes through the
  // single-day hook.
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  const dashboardProps = between(app, '<DashboardTab', '<BehaviorAnalysisView');
  assert.doesNotMatch(app, /search: date/);
  assert.match(dashboardProps, /onSelectDate=\{dayDrill\.drillIntoDay\}/);
  assert.match(app, /onReturnFromDayDrill=\{dayDrill\.returnFromDayDrill\}/);
  const drill = readSource(path.join(process.cwd(), 'src', 'hooks', 'useDayDrill.ts'));
  // 整体日历清空筛选；只看某个 Agent / 模型的日历只带上这一项（用量拆分焦点）。
  assert.match(drill, /byDayStart \? \{ start: date, end: date, byDayStart: true \} : \{ start: date, end: date \};[\s\S]*?changeRange\('custom', bounds\);\s*setFilters\(entity\s*\? \{ \.\.\.EMPTY_DETAIL_FILTERS, tools: entity\.tools, models: entity\.models, \.\.\.\(entity\.providers\?\.length \? \{ providers: entity\.providers \} : \{\}\) \}\s*: EMPTY_DETAIL_FILTERS\);/);
  assert.match(drill, /setFilters\(originFiltersFor\(/);
  // Audit P0-2: only the token ranking chart keeps a top 8.
  assert.match(dashboardProps, /allModels=\{statsHook\.allModels\}/);
  const stats = readSource(path.join(process.cwd(), 'src', 'hooks', 'useStats.ts'));
  // T10.200：排行算法抽成 project* 供旧画面换 Token 口径时共用；只有 Token 排行限前 8。
  // 这些投影是纯函数，归属 `src/utils/statsProjections.ts`；hook 只调用它们。
  const projections = readSource(path.join(process.cwd(), 'src', 'utils', 'statsProjections.ts'));
  assert.match(projections, /export function projectTopModels\(allModels: ModelStat\[\]\): ModelStat\[\] \{\n\s*return allModels\.filter\(\(m\) => \(m\.displayTotal \?\? 0\) > 0\)\.slice\(0, 8\);/);
  assert.match(stats, /const topModels = useMemo\(\(\) => projectTopModels\(allModels\), \[allModels\]\);/);
  assert.match(stats, /const allModels = useMemo\(\(\) => projectAllModels\(stats, showTotalTokens\), \[stats, showTotalTokens\]\);/);
  const source = populatedDashboardSource();
  assert.match(source, /<ModelCostDistributionPanel models=\{allModelsList\}/);
  assert.match(source, /<CostEfficiencyQuadrantPanel models=\{allModelsList\}/);
  // 模型排行并入用量拆分的模型维度（按维度拆分，Split by），同样看到全部模型。
  assert.match(source, /<UsageSplitPanel stats=\{stats\}/);
});

test('populated dashboard groups insight panels in a cache-economics then time-behavior narrative', () => {
  const source = populatedDashboardSource();
  // 贡献者网格之后才是「消费洞察」组，缓存流向先于模型金额，
  // 模型金额先于探索性象限，时段节奏先于异常侦测。
  //
  // 定位锚点必须断言存在：此前用 `className={`dashboard-grid`（该类早随卡片布局消失）取下标，
  // `indexOf` 返回 -1，于是下面所有「A 在 B 之前」的比较因为 -1 最小而恒真，守卫等于没度量
  // （ADR-ARCH-028）。现在用仍然生效的卡片栅栏做锚点，并显式检查每个下标。
  const grid = anchorIndex(source, '<DashboardLayoutGrid');
  const cacheFlow = anchorIndex(source, '<CacheFlowPanel');
  const modelCost = anchorIndex(source, '<ModelCostDistributionPanel');
  const quadrant = anchorIndex(source, '<CostEfficiencyQuadrantPanel');
  const temporal = anchorIndex(source, '<TemporalInsightsSection');
  assert.ok(grid < cacheFlow, 'cache flow moves below the contributor grid');
  assert.ok(cacheFlow < modelCost && modelCost < quadrant, 'cache economics precedes model cost then the exploratory quadrant');
  assert.ok(quadrant < temporal, 'the combined time-behavior section follows cache economics');
  const temporalSource = readSource(path.join(process.cwd(), 'src', 'components', 'TemporalInsightsSection.tsx'));
  assert.match(temporalSource, /if \(!rhythm && !detection\) return null/);
  assert.ok(anchorIndex(temporalSource, '<UsageRhythmPanel') < anchorIndex(temporalSource, '<AnomalySpikePanel'));
  // T10.111：分时段节奏的详情卡与相对色阶。成本/请求/同期只来自小时桶的同期序列，
  // 格子颜色按“与本期峰值的比值”单色相渐进，不再按 K/M/B 数量级跳色相。
  assert.match(temporalSource, /buildRhythm\(trends, context, comparison, lang\)/);
  assert.match(source, /<TemporalInsightsSection[^>]*comparison=\{stats\.comparison \?\? null\}/);
  const rhythmSource = readSource(path.join(process.cwd(), 'src', 'components', 'UsageRhythmPanel.tsx'));
  assert.match(rhythmSource, /role="tooltip"/);
  assert.match(rhythmSource, /data-level=\{rhythmLevel\(/);
  assert.doesNotMatch(rhythmSource, /heatLevel\(/, 'rhythm cells no longer use the magnitude-class heat palette');
  assert.match(rhythmSource, /aria-describedby=\{active\?\.index === index \? tooltipId : undefined\}/);
  const rhythmCss = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(rhythmCss, /\.rhythm-cell\[data-level='5'\],\s*\.rhythm-legend i\[data-level='5'\] \{ background: var\(--color-primary\)/);
  assert.match(rhythmCss, /\.rhythm-tooltip-anchor \{[\s\S]*?pointer-events: none;/);
  const entitySource = readSource(path.join(process.cwd(), 'src', 'components', 'EntityDashboardModal.tsx'));
  assert.match(entitySource, /aria-label=\{t\('entity\.metricLabel'\)\}/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'entity\.metricLabel': '分布对比口径'/);
  assert.match(entitySource, /describeCompositionItem\(item, metric, total\)/);
  // 最近记录是单条记录，按记录精度显示（T10.154 §4.1、D41）。
  assert.match(entitySource, /describeCost\(item\.cost, 'record'\)\} · \{formatDateTime\(item\.timestamp\)\}/);
});

test('cache presentation keeps proven splits and falls back to one combined metric', () => {
  assert.deepEqual(
    resolveCacheBreakdown({ cachedTokens: 120, cacheReadTokens: 100, cacheWriteTokens: 20 }),
    { kind: 'split', total: 120, read: 100, write: 20 },
  );
  assert.deepEqual(
    cacheDetailMetrics({ cachedTokens: 120, cacheReadTokens: 100, cacheWriteTokens: 20 }),
    [
      { kind: 'read', tokens: 100 },
      { kind: 'write', tokens: 20 },
    ],
  );

  assert.deepEqual(
    resolveCacheBreakdown({ cachedTokens: 120 }),
    { kind: 'combined', total: 120 },
  );
  assert.deepEqual(
    cacheDetailMetrics({ cachedTokens: 120 }),
    [{ kind: 'total', tokens: 120 }],
  );

  // MetricsGrid 外层只订阅界面语言，卡片内容由 MetricsGridView 给出，可以直接当函数调用。
  const combinedMarkup = MetricsGridView({
    summary: {
      totalTokens: 30,
      inputTokens: 20,
      outputTokens: 10,
      cachedTokens: 120,
      totalCost: 0.12,
      totalRequests: 2,
      avgTokensPerReq: 15,
    },
    showTotalTokens: false,
  });
  const combinedText = JSON.stringify(combinedMarkup);
  assert.match(combinedText, /当前数据仅提供缓存合计/);
  assert.doesNotMatch(combinedText, /未拆分/);
});

test('dashboard visual hierarchy keeps contributor panels aligned and trend metrics semantic', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const trend = readSource(path.join(process.cwd(), 'src', 'components', 'TrendPanel.tsx'));
  const entity = readSource(path.join(process.cwd(), 'src', 'components', 'EntityDashboardModal.tsx'));
  // 概览栅栏已改为卡片布局（dashboard-layout-*）：断言现在生效的那份样式，而不是已删除的
  // .dashboard-grid / .chart-panel（它们的 DOM 早已不存在，旧断言等于在守死代码）。
  const layoutCss = readSource(path.join(process.cwd(), 'src', 'styles', 'dashboardLayout.css'));
  assert.match(layoutCss, /\.dashboard-layout-grid \{[^}]*grid-template-columns:\s*repeat\(6, minmax\(0, 1fr\)\)/);
  assert.match(layoutCss, /\.dashboard-layout-card \{[^}]*grid-column:\s*span 6;[^}]*min-width:\s*0;/);
  assert.doesNotMatch(css, /\.dashboard-grid|\.chart-panel/);
  assert.match(css, /\.comparison-kpis \{[\s\S]*border:[\s\S]*background:/);
  assert.match(css, /\.chart-fill \{[\s\S]*width:\s*100%;[\s\S]*min-width:\s*0;[\s\S]*overflow:\s*hidden;/);
  assert.match(css, /\.comparison-trend-panel \{\s*height:\s*auto;\s*grid-template-rows:\s*auto auto auto auto;/);
  assert.match(css, /\.comparison-trend-panel \.chart-fill \{\s*min-height:\s*220px;/);
  // T10.159（审计 Q3/Q4）：趋势卡不再重复 KPI 的总量行，小指标条只留按已完成桶计算的
  // 日均/小时均与单位费用，总量与总量变化只由 MetricsGrid 回答一次。
  assert.doesNotMatch(trend, /metricLabel="有效 Tokens"/);
  assert.match(trend, /completedBucketAverage\(comparison, 'tokens'\)/);
  // 单位费用的标签、计算与显示保护统一在 utils/unitCost（T10.159 决定 d，专属看板条带共用）。
  assert.match(trend, /label: unitCostLabel\(\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'utils', 'unitCost.ts')), /return t\('unitCost\.label'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'unitCost\.label': '单位费用'/);
  assert.match(trend, /className="comparison-kpi-main"/);
  assert.match(css, /\.comparison-kpi-main \{[\s\S]*gap:\s*4px;/);
  assert.match(css, /\.comparison-kpi-main > b \{[\s\S]*flex:\s*1 1 auto;[\s\S]*min-width:\s*0;/);
  assert.match(css, /\.modal-content \.metrics-grid \{[\s\S]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\);/);
  assert.match(css, /@media \(max-width: 860px\) \{\s*\.modal-content \.metrics-grid \{\s*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /\.entity-modal-header \{[\s\S]*position:\s*sticky;[\s\S]*top:\s*calc\(-1 \* var\(--space-6\)\);[\s\S]*z-index:\s*calc\(var\(--z-raised\) \+ 1\);[\s\S]*background:\s*var\(--color-bg-panel\);/);
  assert.match(css, /\.entity-dashboard-modal > \* \{[\s\S]*flex-shrink:\s*0;/);
  assert.match(css, /\.entity-modal-actions \{[\s\S]*gap:\s*6px;/);
  assert.match(css, /\.entity-modal-actions > \.ghost-inline,[\s\S]*\.entity-modal-actions > \.secondary-inline \{[\s\S]*white-space:\s*nowrap;/);
  assert.match(css, /\.entity-copy-fallback \{[\s\S]*border:\s*1px solid var\(--color-danger-soft-border\);[\s\S]*background:\s*var\(--color-danger-soft-bg\);/);
  assert.match(entity, /clipboard unavailable/);
  assert.match(entity, /t\('entity\.manualCopyAria'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'entity\.manualCopyAria': '模型 ID（手动复制）'/);
  assert.match(css, /Responsive KPI density[\s\S]*@media \(min-width: 341px\) and \(max-width: 860px\) \{\s*\.metrics-grid \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /Responsive KPI density[\s\S]*\.metric-card \{[\s\S]*grid-template-columns: 28px minmax\(0, 1fr\);[\s\S]*padding: 12px;/);
  assert.match(css, /Responsive KPI density[\s\S]*\.metric-value \{[\s\S]*font-size: 20px;[\s\S]*white-space: nowrap;/);
  assert.match(css, /Currency carries exact decision value[\s\S]*\.metric-card\.has-compact-value \.metric-value\.is-longest \{[\s\S]*font-size: 17px;[\s\S]*letter-spacing: -0\.03em;/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'components', 'MetricsGrid.tsx')), /compactValue: true[\s\S]*has-compact-value/);
  assert.match(css, /Responsive KPI density[\s\S]*@media \(max-width: 340px\) \{[\s\S]*?\.metrics-grid \{\s*grid-template-columns: 1fr;[\s\S]*\.metric-value \{[\s\S]*font-size: 26px;[\s\S]*white-space: nowrap;/);
});

// T10.204（T10.191 评审待定点 3）：全应用统一写「有效 Token」（单数），不再是「有效 Tokens」。
// 守卫防回退：改动这些文件时若又长出「有效 Tokens」，这里先红。
test('effective-token wording never regresses to the plural "有效 Tokens" (T10.204)', () => {
  const files = [
    ['src', 'components', 'CostEfficiencyQuadrantPanel.tsx'],
    ['src', 'components', 'LogsTable.tsx'],
    ['src', 'components', 'MetricsGrid.tsx'],
    ['src', 'components', 'TrendPanel.tsx'],
    ['src', 'components', 'UsageRhythmPanel.tsx'],
    ['src', 'utils', 'reportExport.ts'],
  ];
  for (const segments of files) {
    const source = readSource(path.join(process.cwd(), ...segments));
    assert.doesNotMatch(source, /有效 Tokens/, `${segments.join('/')} 不应再出现「有效 Tokens」`);
  }
});

test('metric accounting explanations remain readable instead of being clipped', () => {
  const source = readSource(path.join(process.cwd(), 'src', 'components', 'MetricsGrid.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const metricSub = between(css, '.metric-sub {', '.page-heading {');

  // U-102（T10.278）：副行只留一行短文本，补充说明（如 I/O 比）进 title，不靠省略号截断。
  assert.match(source, /className="metric-sub" title=\{card\.subTitle \? `\$\{card\.sub\} · \$\{card\.subTitle\}` : card\.sub\}/);
  assert.match(metricSub, /line-height:\s*1\.35/);
  assert.match(metricSub, /overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(metricSub, /white-space:\s*nowrap/);
  assert.doesNotMatch(metricSub, /text-overflow:\s*ellipsis/);
});

test('device table actions expose a quiet reversible filter instead of a tall input-like pill', () => {
  const source = readSource(path.join(process.cwd(), 'src', 'components', 'LogsTable.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(source, /aria-pressed=\{machineSelected\}/);
  assert.match(source, /t\('logs\.machine\.removeAria', \{ machine \}\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'logs\.machine\.removeAria': '从设备筛选中移除 \{machine\}'/);
  assert.match(source, /machines\.filter\(\(item\) => item !== machine\)/);
  assert.match(source, /<IconSwap icon=\{Monitor\} to=\{Check\} active=\{machineSelected\}/, 'the tick takes the place of the device icon, so the column keeps its width');
  assert.match(source, /className="machine-filter-surface"/);
  assert.match(css, /\.machine-filter-surface \{[\s\S]*min-height: 26px;[\s\S]*border-radius: var\(--radius-full\)/);
  assert.doesNotMatch(source, /className="machine-pill machine-filter-button"/);
});

test('development dashboards derive range, distribution and entity comparisons from one fact chain', async () => {
  const devMockSource = readSource(path.join(process.cwd(), 'src', 'devMockTauri.ts'));
  assert.doesNotMatch(devMockSource, /timestamp\.slice\(0,\s*10\)/, 'date buckets must use the local calendar');
  const originalWindow = globalThis.window;
  globalThis.window = globalThis;
  const assertSeriesMatchesSummary = (period) => {
    assert.equal(period.series.reduce((sum, point) => sum + point.tokens, 0), period.summary.totalTokens);
    assert.equal(period.series.reduce((sum, point) => sum + point.requests, 0), period.summary.totalRequests);
    assert.ok(Math.abs(period.series.reduce((sum, point) => sum + point.cost, 0) - period.summary.totalCost) < 0.0001);
  };
  const assertDashboardFactChain = (dashboard) => {
    const history = dashboard.history.reduce((summary, item) => ({
      input: summary.input + item.inputTokens,
      output: summary.output + item.outputTokens,
      cached: summary.cached + item.cachedTokens,
      requests: summary.requests + (item.requests || 1),
      cost: summary.cost + item.cost,
    }), { input: 0, output: 0, cached: 0, requests: 0, cost: 0 });
    assert.equal(dashboard.summary.totalTokens, history.input + history.output);
    assert.equal(dashboard.summary.inputTokens, history.input);
    assert.equal(dashboard.summary.outputTokens, history.output);
    assert.equal(dashboard.summary.cachedTokens, history.cached);
    assert.equal(dashboard.summary.totalRequests, history.requests);
    assert.ok(Math.abs(dashboard.summary.totalCost - history.cost) < 0.0001);

    for (const distribution of [Object.values(dashboard.tools), Object.values(dashboard.models)]) {
      assert.equal(distribution.reduce((sum, item) => sum + (item.input || 0) + (item.output || 0), 0), dashboard.summary.totalTokens);
      assert.equal(distribution.reduce((sum, item) => sum + (item.cached || 0), 0), dashboard.summary.cachedTokens);
      assert.equal(distribution.reduce((sum, item) => sum + item.requests, 0), dashboard.summary.totalRequests);
      assert.ok(Math.abs(distribution.reduce((sum, item) => sum + (item.cost || 0), 0) - dashboard.summary.totalCost) < 0.0001);
    }
    const trendTokens = dashboard.trends.reduce((total, point) => total + Object.entries(point)
      .reduce((sum, [key, value]) => key === 'date' ? sum : sum + Number(value), 0), 0);
    assert.equal(trendTokens, dashboard.summary.totalTokens);
    assert.equal(Object.values(dashboard.heatmap).reduce((sum, value) => sum + value, 0), dashboard.summary.totalTokens);
    if (dashboard.comparison) {
      assert.deepEqual(dashboard.comparison.current.summary, dashboard.summary);
      assertSeriesMatchesSummary(dashboard.comparison.current);
      assertSeriesMatchesSummary(dashboard.comparison.previous);
    }
  };
  const assertCompositionMatchesSummary = (entity) => {
    for (const distribution of Object.values(entity.composition)) {
      assert.equal(distribution.reduce((sum, item) => sum + item.tokens, 0), entity.summary.totalTokens);
      assert.equal(distribution.reduce((sum, item) => sum + item.requests, 0), entity.summary.totalRequests);
      assert.ok(Math.abs(distribution.reduce((sum, item) => sum + item.cost, 0) - entity.summary.totalCost) < 0.0001);
    }
  };
  try {
    clearMocks();
    installDevMockTauri();
    const globalToday = await invoke('get_cached_stats', { range: 'today' });
    const globalWeek = await invoke('get_cached_stats', { range: 'week' });
    const globalMonth = await invoke('get_cached_stats', { range: 'month' });
    assert.equal(globalToday.comparison.window.kind, 'dayOverDay');
    assert.equal(globalWeek.comparison.window.kind, 'weekOverWeek');
    assert.equal(globalMonth.comparison.window.kind, 'monthOverMonth');
    for (const dashboard of [globalToday, globalWeek, globalMonth]) {
      assert.equal(
        dashboard.comparison.current.series.length,
        dashboard.comparison.previous.series.length,
        'comparison periods must expose equal-progress bucket counts',
      );
    }
    assert.notEqual(globalWeek.comparison.window.currentStart, globalToday.comparison.window.currentStart);
    assert.notEqual(globalMonth.comparison.window.currentStart, globalWeek.comparison.window.currentStart);
    assert.notEqual(globalWeek.comparison.window.previousStart, globalToday.comparison.window.previousStart);
    assert.notEqual(globalMonth.comparison.window.previousStart, globalWeek.comparison.window.previousStart);
    assertDashboardFactChain(globalToday);
    assertDashboardFactChain(globalWeek);
    assertDashboardFactChain(globalMonth);
    assert.equal(globalToday.meta.generatedAt, globalToday.meta.lastRefreshedAt);
    assert.equal(globalToday.meta.generatedAt, globalToday.comparison.window.currentEnd);
    assert.equal(globalWeek.meta.generatedAt, globalToday.meta.generatedAt);
    assert.equal(globalMonth.meta.generatedAt, globalToday.meta.generatedAt);

    const all = await invoke('get_cached_stats', { range: 'all' });
    assert.ok(all.history.length >= 60 * 4);
    assert.ok(new Date(all.history[0].timestamp) - new Date(all.history.at(-1).timestamp) >= 59 * 86_400_000);
    assertDashboardFactChain(all);

    // T10.108: custom inclusive date ranges compare against the preceding equal-length span.
    const customFortnight = await invoke('get_cached_stats', { scope: 'local', range: 'custom', start: '2026-07-01', end: '2026-07-14' });
    assert.equal(customFortnight.comparison.window.kind, 'periodOverPeriod');
    assert.equal(customFortnight.comparison.window.bucket, 'day');
    assert.equal(customFortnight.comparison.current.series.length, 14);
    assert.equal(customFortnight.comparison.previous.series.length, 14);
    assert.equal(customFortnight.trends.length, 14);
    assert.equal(customFortnight.meta.range, 'custom');
    assert.equal(customFortnight.meta.query.start, '2026-07-01');
    assert.equal(customFortnight.meta.query.end, '2026-07-14');
    assertDashboardFactChain(customFortnight);
    const customDay = await invoke('get_cached_stats', { scope: 'local', range: 'custom', start: '2026-07-10', end: '2026-07-10' });
    assert.equal(customDay.comparison.window.bucket, 'hour');
    assert.equal(customDay.trends.length, 24);
    assertDashboardFactChain(customDay);
    // T10.185: cloud custom ranges are no longer rejected client-side (the
    // cloud Stats v2 RPC has accepted `custom` since T10.113); the mock now
    // exercises the same happy path as local custom, cloud scope included.
    const cloudCustomFortnight = await invoke('get_cached_stats', { scope: 'cloud', range: 'custom', start: '2026-07-01', end: '2026-07-14' });
    assert.equal(cloudCustomFortnight.comparison.window.kind, 'periodOverPeriod');
    assert.equal(cloudCustomFortnight.comparison.window.bucket, 'day');
    assert.equal(cloudCustomFortnight.comparison.current.series.length, 14);
    assert.equal(cloudCustomFortnight.comparison.previous.series.length, 14);
    assert.equal(cloudCustomFortnight.trends.length, 14);
    assert.equal(cloudCustomFortnight.meta.range, 'custom');
    assert.equal(cloudCustomFortnight.meta.query.start, '2026-07-01');
    assert.equal(cloudCustomFortnight.meta.query.end, '2026-07-14');
    assertDashboardFactChain(cloudCustomFortnight);
    const cloudCustomDay = await invoke('get_cached_stats', { scope: 'cloud', range: 'custom', start: '2026-07-10', end: '2026-07-10' });
    assert.equal(cloudCustomDay.comparison.window.bucket, 'hour');
    assert.equal(cloudCustomDay.trends.length, 24);
    assertDashboardFactChain(cloudCustomDay);
    await assert.rejects(
      () => invoke('get_cached_stats', { scope: 'local', range: 'custom', start: '2026-07-14', end: '2026-07-01' }),
      /自定义范围/,
    );

    const studioWeek = await invoke('get_cached_stats', { range: 'week', deviceFilter: 'Studio-PC' });
    assert.equal(studioWeek.meta.query.machine, 'Studio-PC');
    assert.ok(studioWeek.history.every((item) => item.machineId === 'Studio-PC'));
    assertDashboardFactChain(studioWeek);

    const today = await invoke('get_entity_dashboard', {
      query: { scope: 'local', range: 'today', model: 'gpt-5-codex' },
    });
    assert.ok(today.summary.totalTokens > 0);
    assert.ok(today.summary.totalTokens < globalToday.summary.totalTokens);
    assert.equal(today.comparison.window.kind, 'dayOverDay');
    assert.equal(today.comparison.current.summary.totalTokens, today.summary.totalTokens);
    assert.ok(today.comparison.current.series.every((point) => point.tokens <= today.summary.totalTokens));
    assertSeriesMatchesSummary(today.comparison.current);
    assertSeriesMatchesSummary(today.comparison.previous);
    assertCompositionMatchesSummary(today);
    assert.ok(today.peak.tokens <= today.summary.totalTokens);
    assert.ok(Object.entries(today.heatmap).every(([date, tokens]) => tokens < globalToday.heatmap[date] || !(date in globalToday.heatmap)));
    assert.equal(today.meta.generatedAt, globalToday.meta.generatedAt);
    assert.equal(today.historyPage.meta.generatedAt, globalToday.meta.generatedAt);

    const week = await invoke('get_entity_dashboard', {
      query: { scope: 'local', range: 'week', model: 'gpt-5-codex' },
    });
    assert.equal(week.comparison.window.kind, 'weekOverWeek');
    assert.ok(week.summary.totalTokens > today.summary.totalTokens);
    assert.notEqual(week.comparison.window.currentStart, today.comparison.window.currentStart);
    assert.notEqual(week.comparison.window.previousStart, today.comparison.window.previousStart);
    assert.equal(week.comparison.current.summary.totalTokens, week.summary.totalTokens);
    assert.equal(week.meta.query.range, 'week');
    assert.equal(week.historyPage.meta.query.range, 'week');
    assertSeriesMatchesSummary(week.comparison.current);
    assertSeriesMatchesSummary(week.comparison.previous);
    assertCompositionMatchesSummary(week);

    const month = await invoke('get_entity_dashboard', {
      query: { scope: 'local', range: 'month', model: 'gpt-5-codex' },
    });
    assert.equal(month.comparison.window.kind, 'monthOverMonth');
    assert.ok(month.summary.totalTokens > week.summary.totalTokens);
    assert.notEqual(month.comparison.window.currentStart, week.comparison.window.currentStart);
    assert.notEqual(month.comparison.window.previousStart, week.comparison.window.previousStart);
    assert.equal(month.comparison.current.summary.totalTokens, month.summary.totalTokens);
    assert.equal(month.meta.query.range, 'month');
    assert.equal(month.historyPage.meta.query.range, 'month');
    assertSeriesMatchesSummary(month.comparison.current);
    assertSeriesMatchesSummary(month.comparison.previous);
    assertCompositionMatchesSummary(month);

    const monthStudio = await invoke('get_entity_dashboard', {
      query: { scope: 'local', range: 'month', model: 'gpt-5-codex', machine: 'Studio-PC' },
    });
    assert.deepEqual(monthStudio.comparison.current.summary, month.comparison.current.summary);
    assert.deepEqual(monthStudio.comparison.previous.summary, month.comparison.previous.summary);
    const currentShare = month.comparison.current.summary.totalTokens / globalMonth.comparison.current.summary.totalTokens;
    const previousShare = month.comparison.previous.summary.totalTokens / globalMonth.comparison.previous.summary.totalTokens;
    assert.ok(Math.abs(currentShare - previousShare) > 0.0001, 'previous entity data must not reuse the current-period share');

    const impossibleMachineIntersection = await invoke('get_entity_dashboard', {
      query: { scope: 'local', range: 'week', model: 'gpt-5-codex', machine: 'Travel-Laptop' },
    });
    assert.equal(impossibleMachineIntersection.summary.totalTokens, 0);
    assert.deepEqual(impossibleMachineIntersection.composition, { tools: [], models: [], machines: [] });
    assert.deepEqual(impossibleMachineIntersection.heatmap, {});
    assert.equal(impossibleMachineIntersection.peak, undefined);
    assert.deepEqual(impossibleMachineIntersection.activity, {
      activeDays: 0,
      firstSeenAt: null,
      lastSeenAt: null,
    });
    assert.equal(impossibleMachineIntersection.meta.query.machine, 'Travel-Laptop');
    assert.equal(impossibleMachineIntersection.historyPage.meta.query.machine, 'Travel-Laptop');
    assert.equal(impossibleMachineIntersection.historyPage.meta.query.range, 'week');
    assert.equal(impossibleMachineIntersection.comparison.current.summary.totalTokens, 0);
    assert.equal(impossibleMachineIntersection.comparison.previous.summary.totalTokens, 0);

    await assert.rejects(
      invoke('get_usage_details', { query: { scope: 'local', range: 'week', cursor: 'mock:-1' } }),
      /invalid mock cursor/,
    );

    const year = await invoke('get_entity_dashboard', {
      query: { scope: 'local', range: 'year', model: 'gpt-5-codex' },
    });
    const modelTimeline = all.history
      .filter((item) => item.model === 'gpt-5-codex')
      .map((item) => item.timestamp)
      .sort();
    assert.equal(year.activity.firstSeenAt, modelTimeline[0]);
    assert.equal(year.activity.lastSeenAt, modelTimeline[modelTimeline.length - 1]);
    assert.equal(year.comparison, null);
    assert.deepEqual(today.heatmap, year.heatmap, 'entity heatmap remains annual but is scoped to the selected entity');
  } finally {
    clearMocks();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('development details apply multi-select, self-excluding facets, search and query-bound cursors', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = globalThis;
  try {
    clearMocks();
    installDevMockTauri();
    const query = normalizeStatsQuery({
      range: 'today',
      timezone: 'UTC',
      machines: ['Travel-Laptop', 'Studio-PC'],
      tools: ['claude', 'codex'],
      models: [],
      search: 'SESSION-00',
      tokenMode: 'effective',
    });
    const firstPage = await invoke('get_usage_details', {
      query: { scope: 'local', ...query, cursor: null, limit: 1 },
    });
    assert.equal(firstPage.totalCount, 2);
    assert.equal(firstPage.items.length, 1);
    assert.ok(firstPage.items.every((item) => query.tools.includes(item.tool)));
    assert.ok(firstPage.items.every((item) => query.machines.includes(item.machineId)));
    assert.equal(queryEchoMatches(firstPage.meta.query, query), true);
    assert.deepEqual(firstPage.availableFilters.tools.map((option) => option.value).sort(), [
      'antigravity', 'claude', 'codex', 'minimax',
    ]);
    assert.deepEqual(firstPage.availableFilters.models.map((option) => option.value).sort(), [
      'claude-sonnet-4', 'gpt-5-codex',
    ]);

    await assert.rejects(
      invoke('get_usage_details', {
        query: {
          scope: 'local',
          ...query,
          tools: ['claude'],
          cursor: firstPage.nextCursor,
          limit: 1,
        },
      }),
      /detail cursor query fingerprint does not match/,
    );

    const entityQuery = normalizeStatsQuery({
      range: 'today',
      timezone: 'UTC',
      machines: ['Studio-PC'],
      tools: ['codex'],
      models: [],
      search: null,
      tokenMode: 'effective',
    });
    const entity = { kind: 'model', id: 'gpt-5-codex' };
    const dashboard = await invoke('get_entity_dashboard', {
      query: { scope: 'local', entity, ...entityQuery },
    });
    assert.equal(dashboard.entity.kind, 'model');
    assert.ok(dashboard.summary.totalTokens > 0);
    assert.equal(queryEchoMatches(dashboard.meta.query, entityQuery, dashboard.meta.entity, entity), true);
    assert.equal(queryEchoMatches(dashboard.historyPage.meta.query, entityQuery, dashboard.historyPage.meta.entity, entity), true);
  } finally {
    clearMocks();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('detail multi-select keeps explicit checkbox buttons above stacked panels', () => {
  const componentSource = readSource(
    path.join(process.cwd(), 'src', 'components', 'FilterMultiSelect.tsx'));
  const cssSource = readSource(path.join(process.cwd(), 'src', 'index.css'));

  assert.match(componentSource, /<button[\s\S]{0,400}?role="checkbox"/);
  assert.match(componentSource, /role="dialog"[\s\S]*aria-describedby=\{selectionSummaryId\}/);
  assert.match(componentSource, /id=\{selectionSummaryId\}[\s\S]*role="status"[\s\S]*aria-live="polite"[\s\S]*aria-atomic="true"/);
  assert.doesNotMatch(componentSource, /<input[^>]*type="checkbox"/);
  assert.match(cssSource, /\.detail-filter-panel\s*\{[^}]*z-index:\s*calc\(var\(--z-raised\) \+ 1\);/);
  assert.match(cssSource, /\.detail-option-row\s*\{[^}]*min-height:\s*44px;/);
  assert.match(componentSource, /const \[alignTop, setAlignTop\]/);
  assert.match(componentSource, /getFilterPopoverPlacement\(/);
  assert.match(componentSource, /visibleLeft = Math\.max\(scrollPortBounds\?\.left \?\? 0, 0\) \+ 8/);
  assert.match(componentSource, /style=\{\{[\s\S]*left: popoverLeft !== null \? `\$\{popoverLeft\}px`/);
  assert.match(componentSource, /optionSearchInputRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(componentSource, /const spaceBelow = Math\.max\(0, visibleBottom - bounds\.bottom - 7\)/);
  assert.match(componentSource, /alignTop \? ' align-top'/);
  assert.match(componentSource, /const scrollPort = rootRef\.current\.closest<HTMLElement>\('\.app-content'\)/);
  assert.match(componentSource, /style=\{\{[\s\S]*maxHeight: popoverMaxHeight/);
  assert.match(cssSource, /\.detail-multiselect-popover\.align-top\s*\{[\s\S]*bottom:\s*calc\(100% \+ 7px\)/);
  assert.match(cssSource, /\.detail-multiselect-popover\s*\{[\s\S]*grid-template-rows:\s*auto minmax\(0, 1fr\) auto;/);
  assert.match(cssSource, /\.detail-option-list\s*\{[\s\S]*min-height:\s*0;/);
  assert.match(cssSource, /\.detail-option-footer button\s*\{[\s\S]*min-inline-size:\s*44px;[\s\S]*white-space:\s*nowrap;/);
  assert.match(cssSource, /@media \(max-width: 430px\)\s*\{[\s\S]*\.detail-option-footer\s*\{[\s\S]*display:\s*grid;[\s\S]*\.detail-option-footer-actions\s*\{[\s\S]*grid-template-columns:\s*repeat\(2, minmax\(44px, 1fr\)\) minmax\(76px, auto\);/);
});

test('dashboard runtime decoder rejects malformed required fields before rendering', () => {
  assert.throws(
    () => parseStatsDataContract({
      summary: { totalTokens: 3, inputTokens: 1, outputTokens: 2 },
      tools: {}, models: {}, trends: [], heatmap: {}, history: [],
    }),
    /summary\.cachedTokens/,
  );
  assert.throws(
    () => parseStatsDataContract({
      summary: {
        totalTokens: 3, inputTokens: 1, outputTokens: 2, cachedTokens: 0,
        totalCost: Number.NaN, totalRequests: 1, avgTokensPerReq: 3,
      },
      tools: {}, models: {}, trends: [], heatmap: {}, history: [],
    }),
    /summary\.totalCost/,
  );
});

test('quota percentages fail closed instead of clamping invalid provider values', () => {
  assert.deepEqual(validateQuotaWindowValues({ unit: 'percent', used: 42 }), { kind: 'percent', used: 42, limit: 100, remaining: 58 });
  assert.equal(validateQuotaWindowValues({ unit: 'percent', used: 106 }), null);
  assert.equal(validateQuotaWindowValues({ unit: 'percent', used: -2 }), null);
  assert.equal(validateQuotaWindowValues({ unit: 'percent', used: Number.NaN }), null);
  assert.equal(validateQuotaWindowValues({ unit: 'percent', used: Number.POSITIVE_INFINITY }), null);
  assert.equal(validateQuotaWindowValues({ unit: 'percent', used: 42, limit: 99 }), null);
  assert.equal(validateQuotaWindowValues({ unit: 'percent', used: 42, remaining: 57 }), null);
  assert.equal(validateQuotaWindowValues({ unit: 'percent' }), null);
});

test('quota absolute values reject invalid arithmetic while preserving valid Credits states', () => {
  assert.deepEqual(
    validateQuotaWindowValues({ unit: 'credits', remaining: 12.5 }),
    { kind: 'absolute', used: undefined, limit: undefined, remaining: 12.5 },
  );
  assert.deepEqual(
    validateQuotaWindowValues({ unit: 'credits', reasonCode: 'credits_unlimited' }),
    { kind: 'unlimited' },
  );
  assert.deepEqual(
    validateQuotaWindowValues({ unit: 'credits', used: 0.1, limit: 0.3, remaining: 0.2 }),
    { kind: 'absolute', used: 0.1, limit: 0.3, remaining: 0.2 },
  );
  assert.equal(
    validateQuotaWindowValues({ unit: 'credits', used: 4, limit: 10, remaining: 7 }),
    null,
  );
  assert.equal(validateQuotaWindowValues({ unit: 'usd', used: -1 }), null);
  assert.equal(validateQuotaWindowValues({ unit: 'tokens', limit: Number.POSITIVE_INFINITY }), null);
  assert.equal(
    validateQuotaWindowValues({ unit: 'credits', remaining: 10, reasonCode: 'credits_unlimited' }),
    null,
  );
});

test('quota timeline and status validation fail closed before values reach presentation', () => {
  const timeline = {
    observedAt: '2026-07-15T01:00:00.000Z',
    fetchedAt: '2026-07-15T01:00:01.000Z',
    resetsAt: '2026-07-15T06:00:00.000Z',
    staleAfterSeconds: 900,
    windowMinutes: 300,
  };
  assert.equal(validateQuotaWindowTimeline(timeline), true);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, observedAt: '2026-07-15T01:00:00' }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, observedAt: '2026-07-15 01:00:00Z' }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, observedAt: '2026-02-31T01:00:00Z' }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, observedAt: '2026-07-15T09:00:00+08:00' }), true);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, observedAt: '2026-07-15t01:00:00z' }), true);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, observedAt: '2026-07-15T01:00:00.123456789012Z' }), true);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, observedAt: 'not-a-date' }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, fetchedAt: 'not-a-date' }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, resetsAt: 'not-a-date' }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, staleAfterSeconds: 0 }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, staleAfterSeconds: Number.NaN }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, staleAfterSeconds: 0.5 }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, staleAfterSeconds: 2_147_483_648 }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, windowMinutes: -1 }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, windowMinutes: 0.5 }), false);
  assert.equal(validateQuotaWindowTimeline({ ...timeline, windowMinutes: 2_147_483_648 }), false);
  assert.equal(quotaStatusAllowsValues('ok'), true);
  assert.equal(quotaStatusAllowsValues('stale'), true);
  assert.equal(quotaStatusAllowsValues('error'), false);
  assert.equal(quotaStatusAllowsValues('auth-required'), false);
});

test('shared quota fixtures drive the production reader and transport status parser directly', () => {
  const complete = quotaFixture('complete-v1.json');
  const providers = parseQuotaProviderEnvelopes(complete.providers);
  assert.equal(providers.length, 4);
  assert.equal(providers.flatMap((provider) => provider.windows).length, 10);
  for (const provider of providers) {
    for (const window of provider.windows) {
      assert.equal(validateQuotaWindowTimeline(window), true);
      if (quotaStatusAllowsValues(window.status)) {
        assert.notEqual(validateQuotaWindowValues(window), null);
      }
    }
  }

  const states = quotaFixture('states-v1.json');
  for (const fixtureCase of states.envelopeCases) {
    assert.deepEqual(parseQuotaProviderEnvelopes([fixtureCase.provider]), [fixtureCase.provider]);
  }
  assert.equal(states.absenceCase.outcome, 'unavailable-not-zero');

  const invalid = quotaFixture('invalid-v1.json');
  const timelineCases = new Set([
    'timestamp-without-zone',
    'fractional-window-minutes',
    'fractional-stale-after-seconds',
    'timeline-integer-overflow',
  ]);
  for (const fixtureCase of invalid.cases) {
    if (timelineCases.has(fixtureCase.name)) {
      assert.equal(validateQuotaWindowTimeline(fixtureCase.providers[0].windows[0]), false, fixtureCase.name);
    }
  }

  const transport = quotaFixture('transport-v1.json');
  assert.equal(transport.replaceRequest.p_transport_version, 1);
  assert.equal(transport.replaceRequest.p_epoch, 7);
  assert.deepEqual(parseQuotaSyncStatus({
    enabled: true,
    state: 'active',
    lastSyncedAt: transport.replaceExpected.generatedAt,
  }), {
    enabled: true,
    state: 'active',
    lastSyncedAt: transport.replaceExpected.generatedAt,
  });
  assert.throws(() => parseQuotaSyncStatus({ enabled: true, state: 'disabled' }), /额度同步状态契约无效/);
  assert.throws(() => parseQuotaSyncStatus({ enabled: true, state: 'active', lastSyncedAt: 'not-time' }), /额度同步状态契约无效/);
  assert.deepEqual(parseQuotaSyncStatus({
    enabled: false,
    state: 'error',
    reasonCode: 'quota_sync_remote_clear_incomplete',
  }), {
    enabled: false,
    state: 'error',
    reasonCode: 'quota_sync_remote_clear_incomplete',
  });
});

test('verified company OpenAPI quota uses CNY ratios and stays secret-free', () => {
  const custom = quotaFixture('custom-openapi-v1.json');
  const providers = parseQuotaProviderEnvelopes(custom.providers);
  assert.equal(providers.length, 1);
  assert.equal(providers[0].providerId, custom.expected.providerId);
  assert.equal(providers[0].displayName, '研发账号额度');
  assert.equal(providers[0].scope, 'api-organization');
  assert.deepEqual(
    providers[0].windows.map((window) => window.windowId),
    custom.expected.windowIds,
  );
  assert.ok(providers[0].windows.every((window) => window.source === 'official-api'));
  assert.ok(providers[0].windows.every((window) => validateQuotaWindowValues(window) !== null));

  // 公司端点已拆成 custom.rs（端点与凭据）与 custom_response.rs（响应解析，ADR-ARCH-100），
  // 所以这里读整个 quota 目录的语义集合而不是一份文件。
  const backend = readQuotaBackendSources();
  const settings = readSource(
    path.join(process.cwd(), 'src-tauri', 'src', 'settings.rs'));
  const quotaSettings = readQuotaSectionWithCopy();
  const androidWidget = readSource(
    path.join(
      process.cwd(),
      'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf',
      'tokenledger', 'mobile', 'widget', 'WidgetConfigureActivity.kt',
    ));
  assert.match(backend, /KEYRING_SERVICE/);
  assert.match(backend, /redirect\(redirect::Policy::none\(\)\)/);
  assert.match(backend, /\.bearer_auth\(api_key\)/);
  assert.match(backend, /MAX_RESPONSE_BYTES/);
  assert.match(backend, /source_schema_unsupported/);
  assert.match(backend, /const RESPONSE_SCHEMA_VERIFIED: bool = true/);
  assert.match(backend, /RESPONSE_SCHEMA_VERIFIED && is_enabled_provider/);
  assert.match(backend, /key_day_cost_cny/);
  assert.match(backend, /key_daily_limit_effective_cny/);
  assert.match(backend, /day_cost_cny/);
  assert.match(backend, /day_limit_cny/);
  assert.match(backend, /month_cost_cny/);
  assert.match(backend, /month_limit_cny/);
  assert.match(settings, /API keys are deliberately not/);
  assert.doesNotMatch(settings, /pub api_key\s*:/);
  assert.match(settings, /api_key_configured/);
  // Presence metadata no longer proves an origin-bound credential is usable.
  // Keep this guard on the read-only listing boundary; Rust tests exercise its tri-state values.
  const viewProjection = between(
    backend,
    'pub(super) fn view_for(',
    'pub(super) fn list_views(app: &AppContext)',
  );
  assert.match(viewProjection, /has_api_key:/);
  assert.doesNotMatch(viewProjection, /load_api_key|credential_entry|decode_bound_key/);
  assert.match(quotaSettings, /只写入当前电脑的系统安全存储/);
  assert.match(quotaSettings, /删除云端快照/);
  assert.match(quotaSettings, /Key 当日消耗 ÷ Key 当日有效上限/);
  assert.match(quotaSettings, /不上传金额、URL、API key 或原始响应/);
  assert.match(quotaSettings, /Key 过期时间不冒充额度重置时间/);
  assert.match(quotaSettings, /打开设置只读取配置元数据/);
  // ADR-ARCH-333 起这句进资源，断言改成断「配置页仍然说明来源怎么选」。
  assert.match(androidWidget, /R\.string\.widget_config_section_source_hint/);
  assert.match(
    androidWidget,
    /orderedQuotaProvidersForDisplay\(\)\s*\.map \{ ProviderOption\(it\.providerId, it\.renderDisplayName\(context\.resources\)\) \}/,
  );
  assert.match(androidWidget, /providers\.forEach \{ option ->/);
  assert.doesNotMatch(JSON.stringify(custom), /apiKey|api_key|Authorization|Bearer/);
});

test('deleted local company endpoints retain a per-provider cloud cleanup path', () => {
  const endpoints = [{
    id: '0123456789abcdef01234567',
    providerId: 'company-openapi-0123456789abcdef01234567',
    displayName: '仍在本机',
    url: 'https://your-gateway.example.com/v1/me/quota',
    enabled: true,
    hasApiKey: true,
    schemaVerified: false,
  }];
  const providers = [
    { providerId: endpoints[0].providerId, displayName: '仍在本机' },
    { providerId: 'company-openapi-89abcdef0123456789abcdef', displayName: '仅云端历史' },
    { providerId: 'company-openapi-89abcdef0123456789abcdef', displayName: '重复快照' },
    { providerId: 'openai-codex-local', displayName: 'Codex' },
  ];

  assert.deepEqual(orphanedCustomQuotaProviders(endpoints, providers), [{
    providerId: 'company-openapi-89abcdef0123456789abcdef',
    displayName: '仅云端历史',
  }]);
});

test('quota stop is local-only while cloud deletion remains explicit and tombstoned', () => {
  const appSource = [
    readSource(path.join(process.cwd(), 'src', 'App.tsx')),
    readSource(path.join(process.cwd(), 'src', 'hooks', 'useQuota.ts')),
    // 文案迁移后，可读的句子在词表里；断言「界面有没有这么说」要连词表一起读。
    readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')),
  ].join('\n');
  const settingsSource = readQuotaSectionWithCopy();
  assert.match(appSource, /跨设备额度同步已关闭；本机停止读写，云端历史仍保留/);
  assert.match(appSource, /invoke<unknown>\('delete_quota_snapshot_provider'/);
  assert.match(appSource, /invoke<unknown>\('clear_quota_snapshots'/);
  assert.match(settingsSource, /只会停止这台设备，不会删除云端历史/);
  assert.match(settingsSource, /删除单个来源后，新的本机观测仍可同步；删除全部会关闭本机额度同步/);
  assert.match(settingsSource, /删除全部云端额度/);
  assert.doesNotMatch(settingsSource, /快照可能保留至 25 小时/);
});

test('本机额度同步容量超限提供关闭来源且不删云端的说明', () => {
  const feedback = quotaSyncNowFeedback({ enabled: true, state: 'error', reasonCode: 'quota_sync_invalid_provider_count' });
  assert.equal(feedback.type, 'error');
  assert.match(feedback.message, /本机待同步的活跃来源超过 8 个/);
  assert.match(feedback.message, /最多支持 8 个活跃来源/);
  assert.match(feedback.message, /额度设置.*关闭部分本机来源.*重试/);
  assert.match(feedback.message, /已保留的云端来源不会被删除/);
});

test('云端活跃容量拒绝说明关闭本机不释放名额、不自动清空', () => {
  const feedback = quotaSyncNowFeedback({ enabled: true, state: 'error', reasonCode: 'quota_sync_capacity_exceeded' });
  assert.equal(feedback.type, 'error');
  assert.match(feedback.message, /本次同步会使云端活跃来源超过 8 个上限.*本次新增来源未同步/);
  assert.match(feedback.message, /关闭本机来源不会删除云端历史或释放名额/);
  assert.match(feedback.message, /查看.*云端快照管理.*删除范围与代价/);
});

test('quota sync-now feedback reports success only for an unqualified active upload', () => {
  assert.deepEqual(
    quotaSyncNowFeedback({ enabled: true, state: 'active' }),
    { type: 'success', message: '额度快照已同步' },
  );
  for (const status of [
    { enabled: false, state: 'disabled' },
    { enabled: true, state: 'paused', reasonCode: 'quota_sync_stale_epoch' },
    { enabled: false, state: 'error', reasonCode: 'quota_sync_remote_clear_incomplete' },
    { enabled: true, state: 'auth-required', reasonCode: 'quota_sync_auth_required' },
    { enabled: true, state: 'unavailable', reasonCode: 'quota_sync_rpc_unavailable' },
    { enabled: true, state: 'syncing' },
    { enabled: true, state: 'active', reasonCode: 'quota_sync_rpc_unavailable' },
    { enabled: true, state: 'active', reasonCode: 'quota_sync_capacity_exceeded' },
  ]) {
    assert.notEqual(quotaSyncNowFeedback(status).type, 'success');
  }
});

test('清空反馈只接受明确停用成功状态；未知、拒绝和本机停用未确认均不成功', () => {
  assert.equal(quotaClearFeedback({ enabled: false, state: 'disabled' }).type, 'success');
  for (const status of [
    { enabled: true, state: 'active' },
    { enabled: false, state: 'disabled', reasonCode: 'quota_sync_clear_outcome_unknown' },
    { enabled: false, state: 'error', reasonCode: 'quota_sync_remote_clear_incomplete' },
    { enabled: false, state: 'error', reasonCode: 'quota_sync_clear_local_stop_incomplete' },
    { enabled: false, state: 'error', reasonCode: 'quota_sync_clear_outcome_unknown_local_stop_incomplete' },
    { enabled: false, state: 'error', reasonCode: 'quota_sync_clear_rejected_device_stopped' },
    { enabled: true, state: 'error', reasonCode: 'quota_sync_clear_dispatch_stop_incomplete' },
    { enabled: false, state: 'auth-required' },
  ]) {
    assert.equal(quotaClearFeedback(status).type, 'error');
  }
});

test('清空错误只识别安全原因码，不回显后端原文或宣称取消已撤销', () => {
  for (const error of [
    'quota_sync_clear_outcome_unknown: 安全说明',
    new Error('quota_sync_clear_outcome_unknown: 安全说明'),
  ]) {
    const feedback = quotaClearErrorFeedback(error);
    assert.equal(feedback.type, 'error');
    assert.match(feedback.message, /可能已在云端生效.*不代表已撤销/);
    assert.match(feedback.message, /本机额度同步已关闭.*须手动重新启用/);
  }
  assert.match(quotaClearErrorFeedback('quota_sync_clear_outcome_unknown_local_stop_incomplete: safe').message,
    /本机关闭同步也未确认/);
  assert.match(quotaClearErrorFeedback('quota_sync_clear_local_stop_incomplete: safe').message,
    /云端已确认删除.*不要因这个错误重复删除/);
  assert.match(quotaClearErrorFeedback('quota_sync_clear_busy: safe').message,
    /本次清空尚未发送.*稍后重新确认/);
  const rejected = quotaClearErrorFeedback('quota_sync_clear_rejected_device_stopped: safe');
  assert.equal(rejected.type, 'error');
  assert.match(rejected.message, /本次删除请求被拒绝，不能视为删除完成.*本机额度同步已关闭.*不会自动恢复.*须手动重新启用/);
  assert.doesNotMatch(rejected.message, /云端快照未清空/);
  assert.deepEqual(quotaClearFeedback({ enabled: false, state: 'error', reasonCode: 'quota_sync_clear_rejected_device_stopped' }), rejected);
  const notDispatched = quotaClearErrorFeedback('quota_sync_clear_dispatch_stop_incomplete: safe');
  assert.equal(notDispatched.type, 'error');
  assert.match(notDispatched.message, /关闭本机同步未完成.*本次云端删除尚未发送/);
  assert.deepEqual(quotaClearFeedback({ enabled: true, state: 'error', reasonCode: 'quota_sync_clear_dispatch_stop_incomplete' }), notDispatched);
  const unknown = quotaClearErrorFeedback('secret=hidden; quota_sync_clear_outcome_unknown');
  assert.equal(unknown.type, 'error');
  assert.doesNotMatch(unknown.message, /secret|hidden/);
  assert.match(unknown.message, /处理登录或连接问题/);
});

test('云端额度快照删除在进行中暴露 provider 级反馈并禁用重复点击', () => {
  // 动作已按资源拆进 `useQuotaSnapshotActions`（ADR-ARCH-099）。断言的是「界面会怎样」与
  // 「动作在途时会被锁住」，所以读组件 + 额度 hooks 的语义集合，而不是某一行实现。
  const source = readQuotaSectionWithCopy();
  const hook = readSource(
    path.join(process.cwd(), 'src', 'hooks', 'useQuota.ts'));
  assert.match(source, /const runDeleteQuotaSnapshot = async/);
  assert.match(source, /const runClearQuotaSnapshots = async/);
  assert.match(source, /aria-label=\{t\(cloudDeleteBusy \? 'qs\.cloudDelete\.busyAria'/);
  assert.match(source, /aria-busy=\{cloudDeleteBusy \|\| undefined\}/);
  assert.match(source, /now=\{cloudDeleteBusy && \{ text: t\('qs\.deleting'\) \}\}>\{t\('qs\.cloudDelete\.button'\)\}/);
  assert.match(source, /aria-busy=\{quotaSnapshotAllBusy \|\| undefined\}/);
  assert.match(source, /now=\{quotaSnapshotAllBusy && \{ text: t\('qs\.deleting'\) \}\}>\{t\('qs\.snapshots\.deleteAll'\)\}/);
  // 标题改走词表：钩子里应传 `quotaSync.delete*.title`，措辞在 zh.ts 里对应那两行。
  assert.match(hook, /if \(!\(await confirm\(\{[\s\S]*title: t\('quotaSync\.deleteSource\.title'\)/);
  assert.match(hook, /if \(!\(await confirm\(\{[\s\S]*title: t\('quotaSync\.deleteAll\.title'\)/);
  const copy = readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts'));
  assert.match(copy, /'quotaSync\.deleteSource\.title': '删除这个来源的云端额度快照？'/);
  assert.match(copy, /'quotaSync\.deleteAll\.title': '删除全部云端额度快照？'/);
  assert.match(source, /onConfirm: RequestConfirmation/);
  assert.match(hook, /return true;[\s\S]*?return false;/);
});

test('设置危险操作统一使用可访问的确认对话框而不是原生 confirm', () => {
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  const settings = ['useSettings.ts', 'usePriceEditor.ts', 'useDataMaintenance.ts', 'useBusyTask.ts']
    .map((name) => readSource(path.join(process.cwd(), 'src', 'hooks', name))).join('\n');
  const quota = readSource(path.join(process.cwd(), 'src', 'hooks', 'useQuota.ts'));
  const quotaSection = readSource(path.join(process.cwd(), 'src', 'components', 'settings', 'QuotaSection.tsx'));
  const dialog = readSource(path.join(process.cwd(), 'src', 'components', 'ConfirmDialog.tsx'));
  const shell = readSource(path.join(process.cwd(), 'src', 'components', 'ModalDialogShell.tsx'));
  const popover = readSource(path.join(process.cwd(), 'src', 'components', 'anchoredPopover.ts'));
  const focusTrap = readSource(path.join(process.cwd(), 'src', 'utils', 'focusTrap.ts'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(app, /const requestConfirmation = useCallback<RequestConfirmation>/);
  assert.match(app, /<ConfirmDialog[\s\S]*onCancel=\{\(\) => settleConfirmation\(false\)\}/);
  assert.doesNotMatch(`${settings}\n${quota}\n${quotaSection}`, /window\.confirm/);
  assert.match(dialog, /role="alertdialog"/);
  // `aria-modal` 现在由五个对话框共用的外壳统一提供（ADR-ARCH-399）：壳里写一次，
  // 比「每个对话框各写一遍、漏一个就少一个模态语义」更可靠。
  assert.match(shell, /aria-modal="true"/);
  assert.match(shell, /aria-labelledby/);
  // 焦点生命周期（初始聚焦、Escape、Tab 环绕、卸载恢复）收在 `useModalDialogFocus` 一处，
  // 环绕规则本身在 `utils/focusTrap` 一处：对话框只接线，规则在那边断言。
  assert.match(dialog, /useModalDialogFocus/);
  assert.match(popover, /export \{ FOCUSABLE_SELECTOR, focusablesWithin \} from '\.\.\/utils\/focusTrap'/);
  assert.match(focusTrap, /export function trapTabKey/);
  assert.match(focusTrap, /focusWrapTarget/);
  assert.match(css, /\.confirm-dialog \{[\s\S]*width: min\(480px/);
  assert.match(css, /\.confirm-dialog-danger \.confirm-dialog-icon/);
});

test('对话框的 Tab 环绕只有一处实现', () => {
  // 六个对话框（确认框、实体看板、模型导入、额度实验计划、额度区、引导页）都走
  // `trapTabKey`。此前它们各写一遍，且「无可聚焦元素」时三种行为不同。
  // 这条判据拦的是「第七个对话框又手写一遍」。
  const sources = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { walk(rel); continue; }
      if (!/\.tsx?$/u.test(entry.name) || /\.test\./u.test(entry.name)) continue;
      sources.push([rel, readSource(path.join(process.cwd(), rel))]);
    }
  };
  walk('src');
  // 两个允许出现这个名字的文件：定义处（`utils/focusTrap`）与契约层的唯一组装处。
  const allowed = new Set(['src/utils/contracts/quota.ts', 'src/utils/focusTrap.ts']);
  const offenders = sources
    .filter(([rel]) => !allowed.has(rel))
    .filter(([, text]) => text.includes('focusWrapTarget'))
    .map(([rel]) => rel);
  assert.deepEqual(offenders, []);
  // 规则本身仍在：trapTabKey 用它（它住在 `utils/focusTrap`，弹层与模态框 hook 都从那里取）。
  assert.match(readSource(path.join(process.cwd(), 'src', 'utils', 'focusTrap.ts')), /focusWrapTarget/);
});

test('通用保存不接受的设置，前端类型与后端清单一致', () => {
  const read = (...parts) => readSource(path.join(process.cwd(), ...parts));
  const rust = /const DEDICATED_SETTING_KEYS: \[&str; \d+\] = \[([^\]]+)\];/u.exec(read('src-tauri', 'src', 'settings.rs'))[1];
  const types = /export type DedicatedSettingKey =([^;]+);/u.exec(read('src', 'types.ts'))[1];
  const keys = (text) => [...text.matchAll(/['"](\w+)['"]/gu)].map(([, key]) => key).sort();
  // 前端的 `AppSettings` 没有声明这个迁移标记。
  assert.deepEqual(keys(rust).filter((key) => key !== 'widget_panel_version'), keys(types));
});

test('development mock supports read-only sync and keeps deletion explicit', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = globalThis;
  try {
    clearMocks();
    installDevMockTauri();
    const initial = await invoke('get_settings');
    assert.equal(initial.quota_snapshot_sync_enabled, false);
    await assert.rejects(invoke('save_settings', { changes: { quota_snapshot_sync_enabled: true } }));
    assert.equal((await invoke('get_settings')).quota_snapshot_sync_enabled, false);
    const enabled = parseQuotaSyncStatus(await invoke('set_quota_snapshot_sync_enabled', { enabled: true }));
    assert.equal(enabled.state, 'active');
    const deleted = parseQuotaSyncStatus(await invoke('delete_quota_snapshot_provider', {
      providerId: 'openai-codex-local',
      scope: 'consumer-subscription',
    }));
    assert.equal(deleted.state, 'active');
    const cleared = parseQuotaSyncStatus(await invoke('clear_quota_snapshots'));
    assert.equal(cleared.state, 'disabled');
    assert.equal((await invoke('get_settings')).quota_snapshot_sync_enabled, false);
    const deletedWhileStopped = parseQuotaSyncStatus(await invoke('delete_quota_snapshot_provider', {
      providerId: 'anthropic-claude-consumer',
      scope: 'consumer-subscription',
    }));
    assert.equal(deletedWhileStopped.state, 'disabled');
    await invoke('set_quota_snapshot_sync_enabled', { enabled: true });
    const signedOut = await invoke('supabase_sign_out');
    assert.match(signedOut.message, /停止额度同步/);
    assert.equal((await invoke('get_settings')).quota_snapshot_sync_enabled, false);
    assert.equal((await invoke('get_cloud_status')).authenticated, false);
    await invoke('supabase_sign_in', { credentials: { email: 'z@tokenledger.local', password: 'fixture-password' } });
    assert.equal((await invoke('get_cloud_status')).authenticated, true);
  } finally {
    clearMocks();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('development sync mock mirrors the Rust upload result and clears pending records', async () => {
  const originalWindow = globalThis.window;
  globalThis.window = globalThis;
  try {
    clearMocks();
    installDevMockTauri();
    assert.equal((await invoke('get_db_info')).unsyncedRecords, 12);
    const result = await invoke('sync_to_supabase');
    assert.deepEqual(result, {
      success: true,
      message: '同步完成',
      synced_count: 12,
      purged_count: 0,
      summary_refreshed: true,
      warning: null,
    });
    assert.equal((await invoke('get_db_info')).unsyncedRecords, 0);
    const retry = await invoke('sync_to_supabase');
    assert.equal(retry.success, true);
    assert.equal(retry.synced_count, 0);
    assert.equal(retry.summary_refreshed, true);
  } finally {
    clearMocks();
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test('quota envelope structure rejects status, scope, provider and unsupported mismatches', () => {
  const windowSnapshot = {
    providerId: 'openai-codex-local',
    windowId: 'primary',
    windowLabel: '5 hour',
    scope: 'consumer-subscription',
    source: 'local-authorized',
    status: 'ok',
    unit: 'percent',
    used: 42,
    observedAt: '2026-07-15T01:00:00.000Z',
    fetchedAt: '2026-07-15T01:00:01.000Z',
    staleAfterSeconds: 900,
  };
  const provider = {
    schemaVersion: 1,
    providerId: 'openai-codex-local',
    displayName: 'Codex',
    scope: 'consumer-subscription',
    mode: 'automatic',
    capability: 'stable',
    status: 'ok',
    windows: [windowSnapshot],
  };
  assert.equal(validateQuotaProviderEnvelopeStructure(provider), true);
  assert.equal(validateQuotaProviderEnvelopeStructure({ ...provider, schemaVersion: 2 }), false);
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    windows: [{ ...windowSnapshot, providerId: 'other' }],
  }), false);
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    windows: [{ ...windowSnapshot, scope: 'manual-budget' }],
  }), false);
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    status: 'auth-required',
  }), false);
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    mode: 'unsupported',
    capability: 'unsupported',
    status: 'unsupported',
    windows: [],
  }), false);
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    mode: 'unsupported',
    capability: 'unsupported',
    status: 'unsupported',
    reasonCode: 'consumer_api_unavailable',
    windows: [],
  }), true);
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    reasonCode: 'unregistered_upstream_message',
  }), true, 'readers preserve forward compatibility and localize unknown reason codes safely');
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    mode: 'unsupported',
    capability: 'unsupported',
    status: 'unsupported',
  }), false);
  const staleWindow = { ...windowSnapshot, windowId: 'weekly', status: 'stale' };
  const errorWindow = {
    ...windowSnapshot,
    windowId: 'secondary',
    status: 'error',
    used: undefined,
    reasonCode: 'upstream_unavailable',
  };
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    windows: [windowSnapshot, staleWindow],
  }), true, 'fresh provider may expose an independently stale secondary window');
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    windows: [windowSnapshot, errorWindow],
  }), true, 'fresh provider may expose an independently unavailable secondary window');
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    status: 'stale',
    windows: [windowSnapshot, staleWindow],
  }), true, 'stale provider may retain an independently fresh secondary window');
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    windows: [staleWindow],
  }), false, 'ok provider requires at least one fresh window');
  assert.equal(validateQuotaProviderEnvelopeStructure({
    ...provider,
    status: 'stale',
    windows: [windowSnapshot],
  }), false, 'stale provider requires at least one stale window');
  assert.deepEqual(parseQuotaProviderEnvelopes([provider]), [provider]);
  assert.throws(() => parseQuotaProviderEnvelopes([provider, provider]), /稳定键重复/);
  assert.throws(() => parseQuotaProviderEnvelopes(null), /额度 Provider 契约无效/);
  assert.throws(() => parseQuotaProviderEnvelopes({}), /额度 Provider 契约无效/);
  assert.throws(() => parseQuotaProviderEnvelopes([null]), /额度 Provider 契约无效/);
  assert.throws(
    () => parseQuotaProviderEnvelopes([{ ...provider, schemaVersion: 2 }]),
    /额度 Provider 契约无效/,
  );
});

test('quota actions use explicit settings and command allowlists and reject arbitrary URLs', () => {
  const codexSettings = {
    kind: 'open-settings',
    labelKey: 'quota.action.enableCodexLocal',
    value: 'codex-local',
  };
  assert.deepEqual(validateQuotaAction('openai-codex-local', codexSettings), codexSettings);
  assert.equal(validateQuotaAction('anthropic-claude-consumer', codexSettings), null);
  const claudeUsage = {
    kind: 'show-command',
    labelKey: 'quota.action.showClaudeUsage',
    value: '/usage',
  };
  assert.deepEqual(validateQuotaAction('anthropic-claude-consumer', claudeUsage), claudeUsage);
  assert.equal(validateQuotaAction('anthropic-claude-consumer', {
    ...claudeUsage,
    value: 'rm -rf ~',
  }), null);
  assert.equal(validateQuotaAction('openai-codex-local', {
    kind: 'open-url',
    labelKey: 'quota.action.openHelp',
    value: 'https://example.com/help',
  }), null);
  assert.equal(validateQuotaAction('openai-codex-local', {
    kind: 'open-url',
    labelKey: 'quota.action.openHelp',
    value: 'javascript:alert(1)',
  }), null);
  assert.equal(providerEmptyStateLabel({ status: 'auth-required' }, codexSettings), '需要授权');
  assert.equal(providerEmptyStateLabel({ status: 'unsupported' }, claudeUsage), '来源不可用');
  assert.equal(providerEmptyStateLabel({ status: 'error' }, null), '读取失败');
});

test('quota cards keep one shared validation path and do not invent percentage progress for balances', () => {
  const source = readQuotaPanelWithDisplay();
  const state = between(source, 'function quotaWindowState', 'interface QuotaDisplayGroup');
  assert.match(state, /validateQuotaWindowValues\(window\)/);
  assert.match(state, /validateQuotaWindowTimeline\(window\)/);
  assert.match(source, /validateQuotaProviderEnvelopeStructure\(provider\)/);
  assert.match(state, /quotaStatusAllowsValues\(effectiveStatus\)/);
  assert.match(state, /valueContractRejected = \(/);
  assert.match(state, /isCompanyQuotaProvider\(window\.providerId\) && rawValues\.kind !== 'percent'/);
  assert.match(source, /values\?\.kind === 'absolute'/);
  assert.match(source, /values\?\.kind === 'unlimited'/);
  assert.match(source, /presentationProvider\.status === 'ok' \|\| presentationProvider\.status === 'stale'/);
  assert.match(source, /groupQuotaWindows\(view\.companyProvider \? view\.companyWindows : view\.presentationProvider\.windows\)/);
  assert.match(source, /window\.providerId}:\$\{window\.scope}:\$\{window\.windowId/);
  assert.doesNotMatch(source, /REASON_LABELS\[provider\.reasonCode \|\| ''\] \|\| provider\.reasonCode/);
  assert.doesNotMatch(source, /Math\.max\(0, window\.remaining\)/);
});

test('quota dashboard is a continuous provider list without legacy hero, rings, or saved display mode', () => {
  const source = readSource(
    path.join(process.cwd(), 'src', 'components', 'QuotaPanel.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.doesNotMatch(source, /QuotaViewMode|tokenledger:quota-view-mode|localStorage|quota-hero|QuotaRing|collectQuotaHighlights|summarizeQuotaHighlights/);
  assert.doesNotMatch(css, /\.quota-ring|quota-ring-sweep|\.quota-hero|\.quota-view-switch/);
  assert.match(source, /<DisclosureChevron open=\{open\}/);
  assert.match(source, /summaryProps=\{\{ 'aria-label': t\(/);
  assert.match(source, /t\('quota\.details\.sr'\)/);
  assert.match(source, /aria-label=\{t\('quota\.meterAria', \{ label: windowLabel \}\)\}/);
  // 数字和条用同一个等级，与概览一致：旧读数按「旧」画，用完了的始终按告急画。
  assert.match(source, /const level = effectiveStatus === 'stale' && !block\?\.self \? 'stale' : quotaLevel\(remainingDisplay \?\? 0\);/);
  assert.match(source, /className="quota-value-row" data-level=\{level\}/);
  assert.match(source, /<Meter percent=\{100 - used\} level=\{level\}/);
  assert.match(css, /\.quota-dashboard \{[\s\S]{0,360}display: grid;[\s\S]{0,360}grid-template-columns: 1fr;/);
  assert.match(css, /\.quota-provider \{/);
  assert.match(css, /\.quota-window-list \{\s*display: grid;\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(css, /@container quota-panel \(max-width: 640px\) \{[\s\S]{0,1800}\.quota-provider/);
  assert.match(css, /@container quota-panel \(max-width: 300px\) \{[\s\S]{0,1000}\.quota-window-list \{[\s\S]{0,160}grid-template-columns: 1fr;/);
});

test('quota providers without displayable windows move into a compact pending group', () => {
  const source = readQuotaPanelWithDisplay();
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const baseWindow = {
    providerId: 'openai-codex-local',
    windowId: 'primary',
    windowLabel: '5 hour',
    scope: 'consumer-subscription',
    source: 'local-authorized',
    status: 'ok',
    unit: 'percent',
    used: 42,
    observedAt: '2026-07-15T01:00:00.000Z',
    fetchedAt: '2026-07-15T01:00:01.000Z',
    staleAfterSeconds: 900,
  };
  assert.equal(quotaProviderHasRenderableWindows({
    schemaVersion: 1,
    providerId: 'openai-codex-local',
    displayName: 'Codex',
    scope: 'consumer-subscription',
    mode: 'automatic',
    capability: 'stable',
    status: 'ok',
    windows: [baseWindow],
  }), true);
  assert.equal(quotaProviderHasRenderableWindows({
    schemaVersion: 1,
    providerId: 'company-openapi-0123456789abcdef01234567',
    displayName: '团队 API',
    scope: 'api-organization',
    mode: 'automatic',
    capability: 'stable',
    status: 'ok',
    windows: [{
      ...baseWindow,
      providerId: 'company-openapi-0123456789abcdef01234567',
      windowId: 'key-daily',
      windowLabel: 'Key daily',
      scope: 'api-organization',
      source: 'official-api',
    }],
  }), false);
  assert.equal(quotaProviderHasRenderableWindows({
    schemaVersion: 1,
    providerId: 'anthropic-claude-consumer',
    displayName: 'Claude',
    scope: 'consumer-subscription',
    mode: 'automatic',
    capability: 'plan-dependent',
    status: 'auth-required',
    windows: [],
  }), false);
  assert.match(source, /const renderableProviders = displayedProviderViews\.filter\(\(view\) => view\.hasRenderableWindows\)/);
  assert.match(source, /className="quota-pending-providers"/);
  assert.match(source, /<h3 id="quota-pending-title">\{t\('quota\.pending\.title'\)\}<\/h3>/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'quota\.pending\.title': '待处理来源'/);
  assert.match(source, /pending \? 'quota-provider-pending' : 'quota-provider'/);
  assert.match(css, /\.quota-pending-list \{[\s\S]*grid-template-columns: 1fr/);
  assert.match(css, /\.quota-provider-pending \{[\s\S]*background: var\(--color-bg-subtle\)/);
  // 公司来源仍只选择日/月窗口；与普通来源共用两列窗口网格，不能回退为旧的 320px 公司专用布局。
  assert.match(source, /selectCompanyQuotaWindows\(presentationProvider\.windows\)/);
  assert.match(source, /COMPANY_QUOTA_WINDOW_LABELS\.has\(window\.windowId\)/);
  assert.match(css, /\.quota-window-list \{\s*display: grid;\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.doesNotMatch(css, /\.quota-company-window-list/);
});

test('quota dashboard keeps normal windows compact while preserving exceptional freshness details', () => {
  const source = readQuotaPanelWithDisplay();
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(source, /effectiveStatus !== 'ok'/);
  assert.match(source, /className="sr-only">\{t\('quota\.fresh', \{ observed: formatObserved\(window\.observedAt\) \}\)\}/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'quota\.panel\.sr': '来源快照，不推算未提供的余额。'/);
  assert.match(source, /quota-panel-subtitle/);
  assert.match(source, /<section className="panel quota-panel" aria-labelledby="quota-panel-title"[^>]*>/);
  assert.match(source, /<h2 id="quota-panel-title" className="panel-title"/);
  assert.match(source, /function quotaWindowState\(window: QuotaWindowSnapshot, now: number\)/);
  // T10.159：行尾详情另收额度消耗速度的方法、区间与不预测的原因（T10.153 §5.2、§10 第 3 条），
  // 多一个可选的来源能力参数，交给 computeQuotaPace 判断。
  assert.match(source, /function QuotaDetails\(\{ windows, now, label(?:, providerCapability)? \}/);
  assert.match(source, /<DisclosureDetails\s+className="quota-details"\s+summaryProps=\{\{ 'aria-label': t\('quota\.details\.aria', \{ label \}\)/);
  assert.match(source, /<QuotaDetails windows=\{windows\} now=\{now\} label=/);
  assert.match(source, /const sharedStatus = states\.length && states\.every\(state => state\.effectiveStatus === states\[0\]\.effectiveStatus\)[\s\S]{0,100}\? states\[0\]\.effectiveStatus : undefined;/);
  assert.match(source, /title=\{t\('quota\.panel\.titleHint'\)\}/);
  assert.match(source, /<p className="quota-panel-subtitle">\{t\('quota\.panel\.subtitle'\)\}<\/p>/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'quota\.panel\.titleHint': '仅展示来源返回的真实额度，不推算未提供的余额'[\s\S]*'quota\.panel\.subtitle': '剩余额度'/);
  assert.match(source, /<strong title=\{windowLabel\}>\{windowLabel\}<\/strong>/);
  assert.doesNotMatch(source, /effectiveStatus === 'ok' \? '最新'/);
  assert.doesNotMatch(source, /\{usedDisplay\}% 已使用/);
  assert.match(source, /const quotaRefreshBusy = loading \|\| quotaSyncBusy;/);
  assert.match(source, /now=\{quotaRefreshBusy && \{ text: t\(loading \? 'quota\.refresh\.loading' : 'quota\.refresh\.syncing'\) \}\}>\s*<span className="quota-refresh-label">\{t\('quota\.refresh'\)\}<\/span>/);
  assert.match(source, /const quotaRefreshAriaLabel = t\(loading \? 'quota\.refresh\.loadingAria' : quotaSyncBusy \? 'quota\.refresh\.syncingAria' : 'quota\.refresh'\);/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'quota\.refresh\.loading': '读取中…',\s*'quota\.refresh\.syncing': '同步中…',\s*'quota\.refresh': '刷新额度',\s*'quota\.refresh\.loadingAria': '正在读取额度',\s*'quota\.refresh\.syncingAria': '正在同步额度'/);
  assert.match(source, /aria-label=\{quotaRefreshAriaLabel\}/);
  assert.match(source, /aria-busy=\{quotaRefreshBusy\}/);
  assert.match(source, /title=\{quotaRefreshBusy \? quotaRefreshAriaLabel : t\('quota\.refresh\.title'\)\}/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'quota\.refresh\.title': '重新读取本机与已授权的额度来源'/);
  assert.match(source, /providerEmptyActionLabel/);
  assert.match(source, /providerEmptyStateLabel/);
  assert.match(source, /className=\{`quota-provider-state quota-provider-state-\$\{provider\.status\}`\}/);
  assert.match(source, /const actionAriaLabel = safeAction/);
  assert.match(source, /aria-label=\{actionAriaLabel \|\| undefined\}/);
  assert.match(css, /\.quota-panel-actions \.ghost-inline \{[\s\S]*white-space: nowrap/);
  assert.match(css, /\.quota-provider-empty-heading \{[\s\S]*flex-wrap: wrap/);
  assert.match(css, /\.quota-provider-state-auth-required \{[\s\S]*var\(--color-warning-subtle\)/);
  assert.match(css, /@media \(max-width: 340px\) \{[\s\S]*\.quota-provider-empty \{[\s\S]*grid-template-columns: 1fr/);
  assert.match(css, /@media \(max-width: 340px\) \{[\s\S]*\.quota-provider-empty button \{[\s\S]*justify-self: end/);
});

test('额度刷新在读取或同步期间暴露进行中状态并禁用重复点击', () => {
  const source = readSource(path.join(process.cwd(), 'src', 'components', 'QuotaPanel.tsx'));
  assert.match(source, /disabled=\{quotaRefreshBusy\}/);
  assert.match(source, /<ActionLabel icon=\{RefreshCw\} now=\{quotaRefreshBusy && /);
});

test('quota dashboard uses one continuous provider list with a shared two-column window grid', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const dashboard = between(css, '  .quota-dashboard {', '  .quota-pending-providers {');
  assert.match(dashboard, /grid-template-columns: 1fr;/);
  assert.doesNotMatch(dashboard, /data-view-mode|rings|grid-column: span/);
  assert.match(css, /container: quota-panel \/ inline-size/);
  const windows = between(css, '  .quota-window-list {', '  .quota-window-gauge {');
  assert.match(windows, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  const names = between(css, '  .quota-window-head strong {', '  .quota-window-meta {');
  assert.match(names, /min-width: 0;[\s\S]*overflow-wrap: anywhere;[\s\S]*white-space: normal;/);
  assert.doesNotMatch(names, /line-clamp|overflow: hidden|max-height/);
  assert.doesNotMatch(css, /\.quota-dashboard\[data-view-mode='rings'\] \.quota-window-list/);
});

test('all quota sources retain the shared two-column grid without legacy company-only truncation', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const windows = between(css, '  .quota-window-list {', '  .quota-window-gauge {');
  assert.match(windows, /grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.doesNotMatch(css, /\.quota-company-window-list|\.quota-company-window-head|\.quota-company-window-value/);
});

test('company quota providers keep their daily/monthly filter while using the shared card path', () => {
  const source = readQuotaPanelWithDisplay();
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.equal(isCompanyQuotaProvider('company-openapi-0123456789abcdef01234567'), true);
  assert.equal(isCompanyQuotaProvider('openai-codex-local'), false);
  assert.equal(companyQuotaWindowLabel('user-daily'), '今日可用额度');
  assert.equal(companyQuotaWindowLabel('user-monthly'), '本月可用额度');
  assert.equal(companyQuotaWindowLabel('key-daily'), null);
  assert.deepEqual(
    selectCompanyQuotaWindows([
      { windowId: 'user-monthly' },
      { windowId: 'key-daily' },
      { windowId: 'user-daily' },
    ]).map((window) => window.windowId),
    ['user-daily', 'user-monthly'],
  );
  assert.match(source, /data-provider-kind=\{companyProvider \? 'company' : 'standard'\}/);
  assert.match(source, /selectCompanyQuotaWindows\(presentationProvider\.windows\)/);
  assert.match(source, /groupQuotaWindows\(view\.companyProvider \? view\.companyWindows : view\.presentationProvider\.windows\)/);
  assert.match(source, /isCompanyQuotaProvider\(window\.providerId\) && rawValues\.kind !== 'percent'/);
  assert.doesNotMatch(css, /\.quota-company-window|\.quota-company-progress/);
});

test('all percentage quota meters expose localized available-value text', () => {
  // 自己这个窗口用完时读「已用完，几点恢复」，其余读「N% 可用」。
  const source = readSource(
    path.join(process.cwd(), 'src', 'components', 'QuotaPanel.tsx'));
  assert.equal(
    (source.match(/aria-valuetext=\{remainingDisplay === null \? undefined : block\?\.self \? block\.text : t\('quota\.meterText', \{ n: remainingDisplay \}\)\}/g) || []).length,
    1,
  );
});

test('quota presentation localizes known provider and window machine labels without guessing unknown labels', () => {
  assert.equal(providerDisplayName({
    providerId: 'openai-codex-local',
    displayName: 'Codex local usage',
  }), 'Codex');
  assert.equal(providerDisplayName({
    providerId: 'anthropic-claude-consumer',
    displayName: 'Claude consumer usage',
  }), 'Claude');
  assert.equal(providerDisplayName({
    providerId: 'google-antigravity-consumer',
    displayName: 'Antigravity consumer usage',
  }), 'Antigravity');

  const base = {
    providerId: 'openai-codex-local',
    windowId: 'primary',
    windowLabel: 'Primary',
    windowMinutes: 300,
    unit: 'percent',
    reasonCode: undefined,
  };
  assert.equal(quotaWindowDisplayLabel(base), '5 小时额度');
  assert.equal(quotaWindowDisplayLabel({
    ...base,
    windowId: 'secondary',
    windowLabel: 'Secondary',
    windowMinutes: 10_080,
  }), '每周额度');
  assert.equal(quotaWindowDisplayLabel({
    ...base,
    windowId: 'codex:primary',
    windowLabel: 'codex · Primary',
  }), '5 小时额度');
  assert.equal(quotaWindowDisplayLabel({
    ...base,
    windowId: 'codex:credits',
    windowLabel: 'codex · Credits',
    windowMinutes: undefined,
    unit: 'credits',
  }), '额外用量余额');
  assert.equal(quotaWindowDisplayLabel({
    ...base,
    windowId: 'codexbar-sonnet-weekly',
    windowLabel: 'Sonnet only',
    windowMinutes: 10_080,
  }), 'Sonnet only · 每周额度');
  assert.equal(quotaWindowDisplayLabel({
    ...base,
    providerId: 'google-antigravity-consumer',
    windowId: 'antigravity:gemini-weekly',
    windowLabel: 'Gemini weekly',
    windowMinutes: 10_080,
  }), 'Gemini · 每周额度');
  assert.equal(quotaWindowDisplayLabel({
    ...base,
    providerId: 'google-antigravity-consumer',
    windowId: 'antigravity:gemini-five-hour-localized',
    windowLabel: 'Gemini 5 小时额度',
    windowMinutes: 300,
  }), 'Gemini · 5 小时额度');
  assert.equal(quotaWindowDisplayLabel({
    ...base,
    providerId: 'google-antigravity-consumer',
    windowId: 'antigravity:claude-five-hour',
    windowLabel: 'Claude/GPT 5-hour',
    windowMinutes: 300,
  }), 'Claude/GPT · 5 小时额度');
  assert.equal(quotaWindowDisplayLabel({
    ...base,
    windowId: 'codex:secondary',
    windowLabel: 'codex_bengalfox',
    windowMinutes: 10_080,
  }), 'codex_bengalfox · 每周额度');
  assert.equal(quotaWindowDisplayLabel({
    ...base,
    windowId: 'manual:2026-07',
    windowLabel: 'July budget',
    windowMinutes: undefined,
    unit: 'usd',
  }), 'July budget');
});

test('quota snapshots become stale in an open window and refresh on a bounded cadence', () => {
  const observedAt = '2026-07-15T06:00:00Z';
  const observedMs = Date.parse(observedAt);
  const window = {
    providerId: 'openai-codex-local', windowId: 'codex:primary', windowLabel: '5 小时窗口', scope: 'consumer-subscription',
    source: 'local-authorized', status: 'ok', used: 38, unit: 'percent', observedAt, fetchedAt: observedAt, staleAfterSeconds: 900,
  };
  const statusAt = (value, elapsedMs) => quotaWindowState(value, observedMs + elapsedMs).effectiveStatus;
  assert.equal(statusAt(window, 899_999), 'ok');
  assert.equal(statusAt(window, 900_000), 'stale');
  assert.equal(statusAt({ ...window, resetsAt: '2026-07-15T06:01:00Z' }, 60_000), 'stale');
  assert.equal(statusAt({ ...window, status: 'error' }, 900_000), 'error');
  const app = [
    readSource(path.join(process.cwd(), 'src', 'App.tsx')),
    readSource(path.join(process.cwd(), 'src', 'hooks', 'useQuota.ts')),
  ].join('\n');
  assert.match(app, /window\.setInterval\(refreshVisibleQuotas, QUOTA_AUTO_REFRESH_INTERVAL_MS\)/);
  assert.match(app, /document\.addEventListener\('visibilitychange', refreshVisibleQuotas\)/);
  assert.match(app, /quotaLastRequestedAt\.current = Date\.now\(\)/);
  assert.match(app, /const command = retrySecureStorage/);
  assert.match(app, /'retry_quota_providers' : 'retry_local_quota_providers'/);
  assert.match(app, /'get_quota_providers' : 'get_local_quota_providers'/);
  assert.match(app, /const providers = parseQuotaProviderEnvelopes\(response\);[\s\S]*?setQuotaProviders\(providers\)/);

  const interval = 5 * 60_000;
  assert.equal(shouldRefreshVisibleQuotas('hidden', 1, interval + 1, interval), false);
  assert.equal(shouldRefreshVisibleQuotas('visible', 0, 1, interval), true);
  assert.equal(shouldRefreshVisibleQuotas('visible', 1, interval, interval), false);
  assert.equal(shouldRefreshVisibleQuotas('visible', 1, interval + 1, interval), true);
  assert.equal(shouldRefreshVisibleQuotas('visible', interval, 1, interval), true);
});

test('settings switches share the saved-state busy signal across system and quota sections', () => {
  const source = [
    'settings/SettingsPrimitives.tsx',
    'settings/ScanStartupSection.tsx',
    'settings/WallpaperSection.tsx',
    'settings/QuotaSection.tsx',
    'Switch.tsx',
  ].map((file) => readSource(path.join(process.cwd(), 'src', 'components', file))).join('\n');
  assert.match(source, /busy=\{busy\.settings\}/);
  assert.match(source, /saving=\{busy\}/);
  // 保存到哪一步写在名字后面，不占说明的宽度，自己也不折行。
  assert.match(source, /className="settings-row-label">\s*\{label\}\s*\{feedback !== undefined && <span className="settings-save-line">/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'styles', 'settings-pages.css')), /\.settings-save-status \{[^}]*white-space: nowrap/);
});

test('settings form fields expose explicit accessible names', () => {
  const sources = [
    'CloudAccountSection.tsx',
    'ScanStartupSection.tsx',
    'WallpaperSection.tsx',
    'DataHelpSection.tsx',
    'PricingSection.tsx',
  ].map((file) => readSource(path.join(process.cwd(), 'src', 'components', 'settings', file)));
  const source = sources.join('\n');
  const zhMessages = readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts'));
  for (const label of [
    'Supabase URL',
    'Publishable Key',
    '邮箱',
    '密码',
    '扫描间隔',
    '桌面壁纸刷新间隔',
    '锁屏壁纸刷新间隔',
    '壁纸统计设备范围',
    '清理截止日期',
    '模型价格 JSON',
  ]) {
    // 迁到文案表的标签写成 aria-label={t('键')}，键在 zh.ts 里对应原文。
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const key = zhMessages.match(new RegExp(`'([\\w.]+)': '${escaped}',`))?.[1];
    const literal = new RegExp(`aria-label="${escaped}"`).test(source);
    // 不限定引号风格：settings 下有几个文件统一用双引号。
    const viaKey = key !== undefined
      && (source.includes(`aria-label={t('${key}')}`) || source.includes(`aria-label={t("${key}")}`));
    assert.ok(literal || viaKey, `missing accessible name: ${label}`);
  }
});

test('settings section focus cue stays on the destination heading', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.settings-section:focus-visible \{[\s\S]*outline: none;/);
  assert.match(css, /\.settings-section:focus-visible > \.settings-section-title \{[\s\S]*outline: 2px solid var\(--color-primary\);/);
  assert.match(css, /\.settings-section:focus-visible > \.settings-section-title,[\s\S]*outline: 2px solid Highlight !important;/);
});

test('a direct settings hash opens the settings tab before lazy content mounts', () => {
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  assert.match(app, /function initialTabFromLocation\(\): Tab/);
  assert.match(app, /window\.location\.hash\.startsWith\('#settings-'\) \? 'settings' : 'dashboard'/);
  assert.match(app, /useState<Tab>\(\(\) => initialTabFromLocation\(\)\)/);
});

test('persistent shell exposes a keyboard skip link to the scrollable main content', () => {
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(app, /className="skip-link"[\s\S]*onClick=\{handleSkipToMainContent\}[\s\S]*onKeyDown=\{handleSkipToMainContentKeyDown\}/);
  assert.match(app, /content\.scrollTo\(\{ top: 0, left: 0, behavior: 'auto' \}\)/);
  assert.match(app, /content\.focus\(\{ preventScroll: true \}\)/);
  assert.match(app, /event\.key !== 'Enter' && event\.key !== ' '/);
  // aria-label 现在由 i18n 提供：断言「这个 section 有一个计算出来的 aria-label」，
  // 而不是钉死某一句中文——文案归 en.ts/zh.ts，不归这条结构契约。
  assert.match(app, /<section id="main-content" ref=\{contentRef\} className="app-content tl-scrollbar" tabIndex=\{-1\} aria-label=\{[^}]+\}>/);
  assert.match(css, /\.skip-link \{[\s\S]*position: fixed;[\s\S]*transform: translateY\(calc\(-100% - 16px\)\);/);
  assert.match(css, /\.skip-link:focus-visible \{[\s\S]*transform: translateY\(0\);/);
});

test('desktop settings cards and loading states expose their information hierarchy', () => {
  const primitives = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'SettingsPrimitives.tsx'));
  const dashboard = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  const logs = readSource(path.join(process.cwd(), 'src', 'components', 'LogsTable.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(primitives, /title && <h3 className="settings-card-title">\{title\}<\/h3>/);
  assert.match(dashboard, /className="content-stack[^"]*" role="status" aria-label=\{t\('dashboard\.loading\.boardAria'\)\} aria-busy="true"/);
  assert.match(logs, /className="details-state[^"]*" role="status" aria-live="polite"/);
  assert.match(css, /\.settings-card-title \{[\s\S]*margin: 0 0 0 4px;/);
  assert.match(css, /\.settings-nav-status \{[\s\S]*border-radius: var\(--radius-full\);/);
  assert.match(css, /\.settings-nav-status-attention \{[\s\S]*background: var\(--color-warning-subtle\);/);
});

test('desktop settings directory preserves destination labels beside state chips', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  // ADR-ARCH-320：旧侧栏壳（.settings-nav-shell）整簇删除，目录宽度只剩活着的 .settings-nav 守。
  assert.match(css, /\.settings-nav \{[\s\S]*flex:\s*0 0 184px;/);
  assert.match(css, /“数据与帮助”/);
});

test('detail filter actions preserve the shared 44px touch target', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.detail-option-footer button,[\s\S]*\.detail-search-submit \{[\s\S]*min-block-size: 44px;/);
  assert.match(css, /\.detail-search-input input \{[\s\S]*?min-block-size: 44px;/);
  assert.match(css, /\.detail-search-input > button:not\(\.detail-search-submit\),[\s\S]*\.detail-option-search button \{[\s\S]*?min-block-size: 44px;/);
});

test('detail filter disabled actions preserve neutral legibility', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.detail-filter-heading-actions > \.ghost-inline:disabled \{[\s\S]*color: var\(--color-text-tertiary\);[\s\S]*opacity: 1;/);
  assert.match(css, /\.detail-search-submit:disabled \{[\s\S]*border: 1px solid var\(--color-border\);[\s\S]*background: var\(--color-bg-elevated\);[\s\S]*color: var\(--color-text-tertiary\);[\s\S]*opacity: 1;/);
});

test('phone detail filters default to a collapsed result-first frame', () => {
  const logs = readSource(path.join(process.cwd(), 'src', 'components', 'LogsTable.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(logs, /const \[mobileFiltersOpen, setMobileFiltersOpen\] = useState\(false\);/);
  assert.match(logs, /className="detail-filter-toggle"[\s\S]*aria-expanded=\{mobileFiltersOpen\}[\s\S]*aria-controls="detail-filter-controls"/);
  assert.match(logs, /id="detail-filter-controls" className="detail-filter-grid tl-fold"/);
  assert.match(css, /\.detail-filter-toggle \{[\s\S]*min-height:\s*44px;/);
  assert.match(css, /@media \(max-width: 600px\)[\s\S]*?\.detail-filter-panel:not\(\.is-mobile-filters-open\) \.detail-filter-grid \{[\s\S]*display:\s*none;/);
});

test('dashboard completion and freshness labels share a full local date-time format', () => {
  const format = readSource(path.join(process.cwd(), 'src', 'utils', 'format.ts'));
  const dashboard = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  const stats = readSource(path.join(process.cwd(), 'src', 'hooks', 'useStats.ts'));
  // 唯一实现现在带 lang/preset/fallback 三个可选参数（默认值保持旧签名的行为）；
  // 预设表把各调用点的原选项逐字搬了过来，所以这里断言的是「full 预设仍是年月日+秒」。
  assert.match(format, /export function formatLocalDateTime\(/);
  assert.match(format, /preset: LocalDateTimePreset = 'full'/);
  const fullPreset = between(format, 'full: {', '}');
  assert.match(fullPreset, /year: 'numeric'/);
  assert.match(fullPreset, /second: '2-digit'/);
  assert.match(dashboard, /formatLocalDateTime\(value\)/);
  assert.match(dashboard, /dashboard\.refreshedAt/);
  assert.match(stats, /formatLocalDateTime\(completedAt\)/);
});

test('disabled settings actions remove the primary affordance and explain the next step', () => {
  const cloud = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'CloudAccountSection.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(cloud, /aria-describedby=\{firstSyncHintId\}/);
  assert.match(cloud, /<FirstSyncHint id=\{firstSyncHintId\}>/);
  assert.match(cloud, /className="settings-action-note" id=\{id\}/);
  assert.match(css, /\.primary-inline:disabled \{[\s\S]*background: var\(--color-bg-elevated\);[\s\S]*color: var\(--color-text-tertiary\);/);
  assert.match(css, /\.secondary-inline:disabled \{[\s\S]*background: var\(--color-bg-elevated\);/);
  // 「下一步：」前缀走文案表（英文界面也要有），不再写死在 CSS 的 content 里。
  assert.match(cloud, /<b>\{t\('cloud\.hint\.next'\)\}<\/b>/);
  assert.doesNotMatch(css, /content: "下一步：";/);
});

test('phone cloud setup keeps the next verification action in the first viewport', () => {
  const cloud = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'CloudAccountSection.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(cloud, /t\('cloud\.signInCloud'\)/);
  assert.match(cloud, /scrollToElement\(emailInputRef\.current, 'center'\)/);
  assert.match(cloud, /ref=\{emailInputRef\}/);
  assert.match(css, /@media \(max-width: 430px\)[\s\S]*?\.cloud-setup-steps li \{[\s\S]*?min-height:\s*44px;[\s\S]*?padding-block:\s*2px;/);
  assert.match(css, /@media \(max-width: 340px\)[\s\S]*?\.cloud-setup > \.cloud-setup-steps \{[\s\S]*?order:\s*2/);
  assert.match(css, /@media \(max-width: 340px\)[\s\S]*?\.cloud-setup > \.settings-action-row \{[\s\S]*?order:\s*1/);
});

test('云端同步主动作会随首次同步完成状态切换文案', () => {
  const cloud = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'CloudAccountSection.tsx'));
  assert.match(cloud, /now=\{props\.busy\.sync && \{ text: firstSyncActionLabel\(props\.setup, true\) \}\}>\{firstSyncActionLabel\(props\.setup, false\)\}/);
  assert.match(cloud, /firstSyncCompleted \? t\('cloud\.sync\.latest'\) : t\('cloud\.sync\.first'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'cloud\.sync\.latest': '同步最新数据',\s*'cloud\.sync\.first': '执行首次同步'/);
});

test('云端连接动作在验证或同步期间暴露进行中语义并统一入口文案', () => {
  const cloud = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'CloudAccountSection.tsx'));
  const primitives = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'SettingsPrimitives.tsx'));
  assert.match(cloud, /const capabilityBusy = props\.setup\.validating;/);
  assert.match(cloud, /<ActionLabel icon=\{ShieldCheck\} now=\{capabilityBusy && \{ text: t\('cloud\.verify\.busy'\) \}\}>/);
  assert.match(cloud, /aria-label=\{capabilityButtonAriaLabel\}/);
  assert.match(cloud, /aria-busy=\{capabilityBusy \|\| undefined\}/);
  assert.match(cloud, /disabled=\{!props\.setup\.authenticated \|\| capabilityBusy \|\| props\.busy\.sync\}/);
  assert.match(cloud, /<SettingsActionRow busy=\{capabilityBusy \|\| props\.busy\.sync\}>/);
  assert.match(cloud, /const firstSyncButtonAriaLabel = props\.busy\.sync/);
  assert.match(cloud, /aria-label=\{firstSyncButtonAriaLabel\}/);
  assert.match(cloud, /now=\{props\.busy\.sync && \{ text: t\('cloud\.sync\.busy'\) \}\}>\{t\('cloud\.sync\.now'\)\}/);
  assert.match(cloud, /aria-label=\{quickSyncButtonAriaLabel\}/);
  assert.match(primitives, /settings-action-row" aria-busy=\{busy \|\| undefined\}/);
});

test('top bar status changes are announced without making action buttons live content', () => {
  const sidebar = readSource(path.join(process.cwd(), 'src', 'components', 'Sidebar.tsx'));
  assert.match(sidebar, /className="topbar-status"[\s\S]*role="status"[\s\S]*aria-live="polite"[\s\S]*aria-atomic="true"/);
  assert.doesNotMatch(sidebar, /className="topbar-actions"[^>]*role="status"/);
});

test('保留旧画面时页头提示的范围写法与顶栏范围控件一致（T10.181 R-46，GLB-01）', () => {
  const header = readSource(path.join(process.cwd(), 'src', 'components', 'RangeControls.tsx'));
  const optionsStart = header.indexOf('const RANGE_OPTIONS');
  const zhCopy = readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts'));
  const options = [...header.slice(optionsStart, header.indexOf('];', optionsStart)).matchAll(/\['(\w+)', '(range\.\w+)'\]/g)];
  assert.equal(options.length, 5);
  for (const [, key, messageKey] of options) {
    const label = zhCopy.match(new RegExp(`'${messageKey.replace('.', '\\.')}': '([^']+)'`))?.[1];
    assert.equal(rangeControlLabel(key, null), label, `${key} 与范围控件不同写法`);
  }
  assert.match(header, /const customRangeLabel = customRange \? formatCustomRangeLabel\(customRange\.start, customRange\.end\) : t\('range\.custom'\);/);
  assert.match(zhCopy, /'range\.custom': '自定义'/);
  assert.equal(rangeControlLabel('custom', { start: '2026-07-08', end: '2026-07-14' }), '7月8日—7月14日');
  assert.equal(rangeControlLabel('custom', null), '自定义');
  assert.equal(heldRangeNoticeCopy('本周', '今日'), '正在加载「本周」，下方暂为「今日」的数据');
  // 提示行放在页头标题旁常驻的 role="status" 里（有数据与空状态两个分支都有），沿用 .page-subtitle；读取拖久了才出现。
  // T10.200：标题与提示同一行、按基线对齐（Tailwind 工具类），用页头右侧按钮已撑出的高度，出现时下方内容不再下移；
  // 空状态的说明文字留在这一行下面，位置同样不动。
  const dashboard = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  assert.match(dashboard, /const heldRangeStatus = \(\n\s*<div className="dashboard-held-range" role="status">\n\s*\{heldRangeNotice \? <p className="page-subtitle tl-late">\{heldRangeNotice\}<\/p> : null\}/);
  // T10.306f：外层用量页提供可见标题；独立看板保留隐藏标题，范围提示与上下文位置不变。
  const headingWithContext = /\{!hasPageTitle && <h1 className="sr-only">\{t\('dashboard\.title\.srOnly'\)\}<\/h1>\}\n\s*<DashboardContextBar[\s\S]{0,400}?\/>\n\s*\{heldRangeStatus\}\n\s*<\/div>/g;
  assert.equal((dashboard.match(headingWithContext) || []).length, 2);
  assert.match(dashboard, /<div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3">\n\s*\{!hasPageTitle && <h1 className="sr-only">\{t\('dashboard\.title\.srOnly'\)\}<\/h1>\}/);
  assert.match(dashboard, /<div className="flex flex-wrap items-baseline gap-x-3">\n\s*\{!hasPageTitle && <h1 className="sr-only">\{t\('dashboard\.title\.srOnly'\)\}<\/h1>\}/);
  assert.doesNotMatch(dashboard, /额度状态不依赖消耗记录/);
});

test('看板查询身份由 App 按口径、设备与云端账户接给 DashboardTab（T10.200，T10.181 R-46 P3-4）', () => {
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  const dashboardProps = between(app, '<DashboardTab', '<BehaviorAnalysisView');
  assert.match(dashboardProps, /queryIdentity=\{dashboardQueryIdentity\(statsHook\.dataScope, statsHook\.deviceFilter, cloud\.cloudIdentity\)\}/);
  assert.match(app, /import \{ DashboardTab, dashboardQueryIdentity \} from '\.\/components\/DashboardTab';/);
});

test('看板恢复动作按失败种类给出且都有 44px 目标（T10.200，T10.185 评审 P3-5）', () => {
  const dashboard = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  const header = readSource(path.join(process.cwd(), 'src', 'components', 'RangeControls.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  // 错误面板与两处恢复横幅共用同一份按种类的动作，不再各自写死「重试、重新登录、临时查看本机」。
  assert.equal((dashboard.match(/\{renderStatsRecoveryActions\('(?:panel|banner)'\)\}/g) || []).length, 3);
  assert.doesNotMatch(dashboard, /onClick=\{onRelogin\}>重新登录<\/button>/);
  // 「选择预设范围」把焦点移到范围控件：选择器依赖 RangeControl 这一组的无障碍名称。
  // 选择器用 data-range-control，不依赖会随界面语言变化的无障碍名称。
  assert.match(dashboard, /const RANGE_CONTROL_GROUP_SELECTOR = '\[role="group"\]\[data-range-control\]';/);
  assert.match(header, /className="segmented range-control tl-seg" role="group" data-range-control aria-label=\{t\('range\.groupAria'\)\}/);
  // 动作只用这三种按钮类，它们在触控下限列表里（min-block-size: 44px）。
  assert.match(dashboard, /\? variant === 'panel' \? 'primary-inline' : 'secondary-inline'\n\s*: action === 'view-local' \? 'ghost-inline' : 'secondary-inline';/);
  assert.match(css, /\n\.primary-inline,\n\.secondary-inline,\n\.ghost-inline,[^{]*\{\n\s*min-block-size: 44px;/);
});

test('cloud sync entry points share the Stats v2 capability gate', () => {
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  const sidebar = readSource(path.join(process.cwd(), 'src', 'components', 'Sidebar.tsx'));
  const dashboard = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardTab.tsx'));
  const cloud = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'CloudAccountSection.tsx'));
  assert.match(app, /const triggerCloudSync = useCallback\(async \(\) => \{/);
  assert.match(app, /if \(!syncCloudStatusKnown\) \{[\s\S]*?await syncRefreshCloudStatus\(true\)/);
  assert.match(app, /if \(!capabilityVerified\)/);
  assert.match(sidebar, /cloudCapabilityVerified/);
  assert.match(sidebar, /disabled=\{syncDisabled\}/);
  assert.match(dashboard, /dashboard\.syncCue\.verifyTitle/);
  assert.match(dashboard, /const cloudSyncDisabled = syncBusy \|\| !cloudAuthenticated \|\| !cloudCapabilityVerified/);
  assert.match(dashboard, /cloudSyncRecoveryCopy/);
  assert.match(app, /cloudAuthenticated=\{cloud\.cloudStatus\.authenticated\}/);
  assert.match(cloud, /!props\.setup\.capabilityVerified/);
});

test('top bar segments and icon actions preserve a 44px target (GLB-03)', () => {
  const shell = readSource(path.join(process.cwd(), 'src', 'styles', 'shell.css'));
  const sidebar = readSource(path.join(process.cwd(), 'src', 'components', 'Sidebar.tsx'));
  assert.match(shell, /\.topbar-nav > button,\n\.usage-subnav > button \{[^}]*min-height: 44px;/);
  assert.match(shell, /\.topbar-icon-btn,\n\.topbar-text-btn \{[^}]*min-height: 44px;/);
  assert.match(shell, /\.topbar-icon-btn,\n\.topbar-text-btn \{[^}]*min-width: 44px;/);
  assert.match(shell, /\n\.topbar-icon-btn \{\n  width: 44px;/);
  const surfaces = readSource(path.join(process.cwd(), 'src', 'styles', 'surfaces.css'));
  assert.match(surfaces, /\n\.app-header \.theme-toggle \{[^}]*min-width: 44px;[^}]*min-height: 44px;/);
  // Enabled switches keep a readable thumb on the pale dark-theme fill.
  const base = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(base, /\n\.sf-switch\[aria-checked="true"\]::after \{[^}]*background: var\(--color-text-on-primary\);/);
  // The actions column never shrinks under its content, so it cannot overlap the switch.
  assert.match(shell, /\n\.app-topbar \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto minmax\(max-content, 1fr\);/);
  // The visible thumb, track and hover fill are drawn inset, not the hit area.
  assert.match(shell, /--seg-inset-y: 8px;/);
  assert.match(shell, /\.topbar-icon-btn::after,\n\.topbar-text-btn::after \{[^}]*inset: 8px 7px;/);
  assert.match(sidebar, /role="group" aria-label=\{t\('shell\.tools'\)\}/);
  // 战报卡片只留页面工具条一个入口（评审 I6），顶栏不再放。
  assert.doesNotMatch(sidebar, /shareCard/i);
  assert.match(sidebar, /aria-label=\{writingWallpaper\('desktop'\) \? t\('shell\.wallpaper\.desktopBusy'\) : t\('shell\.wallpaper\.desktopAction'\)\}/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'shell\.tools': '快捷工具'/);
  assert.match(sidebar, /aria-label=\{writingWallpaper\('lockscreen'\) \? t\('shell\.wallpaper\.lockscreenBusy'\) : t\('shell\.wallpaper\.lockscreenAction'\)\}/);
  assert.match(sidebar, /className="topbar-status-label" aria-hidden="true"/);
  assert.match(sidebar, /title=\{cloudStatusLabel\}/);
  assert.match(sidebar, /aria-label=\{syncActionAriaLabel\}[\s\S]*data-tooltip=\{syncActionTitle\}/);
  assert.match(sidebar, /label=\{syncRecoveryLabel\}\s*action=\{syncRecoveryAriaLabel\}/);
  assert.match(sidebar, /aria-label=\{action\}\s*data-tooltip=\{label\}/);
  assert.match(sidebar, /id="sidebar-sync-recovery-hint"/);
});

test('侧栏恢复说明仍以读屏文本存在（T10.300e 的存量契约）', () => {
  // ADR-ARCH-320：这条原本还断言四条 `.app-sidebar` / `.sidebar-tools` 的旧样式规则，
  // 而那些类名在组件里早已不存在（守死代码）。样式断言删掉，只留下真正活着的契约：
  // 恢复原因必须是给读屏看的文本节点，并且被输入控件的 aria-describedby 关联。
  const sidebar = readSource(path.join(process.cwd(), 'src', 'components', 'Sidebar.tsx'));
  assert.match(sidebar, /<span id="sidebar-sync-recovery-hint" className="sr-only">/);
  assert.match(sidebar, /aria-describedby=\{syncRecoveryHint \? 'sidebar-sync-recovery-hint' : undefined\}/);
});

test('顶栏底色：浏览器不透明，只有原生 macOS 窗口标记毛玻璃（T10.277 延续）', () => {
  const shell = readSource(path.join(process.cwd(), 'src', 'styles', 'shell.css'));
  const sidebar = readSource(path.join(process.cwd(), 'src', 'components', 'Sidebar.tsx'));
  assert.match(shell, /\n\.app-topbar \{[^}]*background: var\(--color-bg-page\);/);
  assert.match(shell, /\.app-topbar\[data-vibrancy="native"\] \{[^}]*background: var\(--color-bg-header\);/);
  // macOS Overlay titlebar: the brand clears the window controls.
  assert.match(shell, /:root\[data-platform='macos'\] \.app-topbar \{[^}]*padding-left: 84px;/);
  assert.match(sidebar, /data-vibrancy=\{nativeVibrancy \? 'native' : undefined\}/);
  assert.match(sidebar, /internals\?\.metadata\?\.currentWindow\?\.label/);
});

test('danger settings actions preserve the shared 44px touch target', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.primary-inline,[\s\S]*\.ghost-inline,[\s\S]*\.danger-inline,[\s\S]*\.modal-close,[\s\S]*min-block-size:\s*44px;/);
});

test('share modal actions preserve a 44px hit target', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.modal-close,[\s\S]*\.detail-multiselect-trigger,[\s\S]*min-block-size:\s*44px;/);
  assert.match(css, /\.share-action-copy,\s*\.share-action-download\s*\{[\s\S]*min-block-size:\s*44px;/);
  assert.match(css, /\.modal-close,\s*\.log-detail-toggle,[\s\S]*min-inline-size:\s*44px;/);
});

test('price search inputs preserve the shared 44px hit target', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.price-search input\s*\{[\s\S]*min-block-size:\s*44px;/);
  assert.match(css, /\.models-dev-search-input\s*\{[\s\S]*min-block-size:\s*44px;/);
});

test('phone page actions do not squeeze into vertical labels beside the heading', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const phoneBlock = tailFrom(css, '@media (max-width: 600px)');
  assert.match(phoneBlock, /\.page-heading \{[\s\S]*align-items:\s*stretch;[\s\S]*flex-direction:\s*column;/);
  assert.match(phoneBlock, /\.dashboard-refresh-status \{[\s\S]*display:\s*flex;[\s\S]*width:\s*100%;/);
  assert.match(phoneBlock, /\.dashboard-refresh-status \.secondary-inline \{[\s\S]*white-space:\s*nowrap;/);
});

test('phone trend comparison cards keep current values readable', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const phoneBlock = tailFrom(css, '@media (max-width: 600px)');
  assert.match(phoneBlock, /\.comparison-kpi-main \{[\s\S]*align-items:\s*flex-start;[\s\S]*flex-direction:\s*column;/);
  assert.match(phoneBlock, /\.comparison-kpi-main > b \{[\s\S]*overflow:\s*visible;[\s\S]*white-space:\s*normal;/);
  assert.match(phoneBlock, /\.comparison-kpi small \{[\s\S]*overflow:\s*visible;[\s\S]*white-space:\s*normal;/);
});

test('phone model cost panel exposes every drilldown item without a hidden scrollbar', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const modelCost = readSource(path.join(process.cwd(), 'src', 'components', 'ModelCostDistributionPanel.tsx'));
  const panelStyles = readModelCostStyles();
  const panelPhoneBlock = panelStyles.slice(panelStyles.lastIndexOf('@media (max-width: 600px)'));
  assert.match(panelPhoneBlock, /\.model-cost-row-btn \{[\s\S]*display:\s*grid;[\s\S]*grid-template-areas:/);
  assert.match(panelPhoneBlock, /\.model-cost-name \{[\s\S]*overflow-wrap:\s*anywhere;/);
  // T10.154 D27：副标题换成统一叫法，未知仍排最后、不按 0 处理。
  assert.match(modelCost, /t\('modelCost\.info'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'modelCost\.info': '按预估费用排序 · 不可得的排在最后 · 展开行查看缓存构成'/);
  assert.match(modelCost, /LayoutDashboard[\s\S]*model-cost-drilldown-label/);
  assert.match(panelStyles, /\.model-cost-drilldown-btn \{[\s\S]*min-width:\s*64px;[\s\S]*min-height:\s*44px;/);
  // 展开行本身没有独立规则：它和十几个控件同列在全局 44px 触控下限的选择器组里。
  // 原先写成 `.model-cost-row-btn { … min-block-size }`，靠通配吃到后面不相关的规则而误过；
  // 迁移块之后暴露出来，这里改成断那个真实的组。
  assert.match(css, /\.model-cost-row-btn,[\s\S]{0,200}?\{\s*min-block-size:\s*44px;/);
  assert.match(panelStyles, /\.model-cost-drilldown-label \{[\s\S]*font-size:\s*11px;/);
  assert.match(panelPhoneBlock, /\.model-cost-row-btn > svg \{\s*display:\s*none;/);
  assert.match(panelPhoneBlock, /\.model-cost-row-btn \{[\s\S]*grid-template-columns:\s*20px minmax\(0, 1fr\) auto;[\s\S]*"rank name amount"/);
  assert.match(panelPhoneBlock, /\.model-cost-drilldown-btn \{[\s\S]*width:\s*44px;[\s\S]*min-width:\s*44px;[\s\S]*padding:\s*0;/);
  assert.match(panelPhoneBlock, /\.model-cost-drilldown-label \{\s*display:\s*none;/);
});

test('desktop model cost distribution keeps long IDs readable before drilldown', () => {
  const styles = readModelCostStyles();
  const modelCost = readSource(path.join(process.cwd(), 'src', 'components', 'ModelCostDistributionPanel.tsx'));
  const desktopBlock = tailFrom(styles, '@media (min-width: 601px)');
  const phoneBlock = styles.slice(styles.lastIndexOf('@media (max-width: 600px)'));
  assert.match(desktopBlock, /\.model-cost-name \{[\s\S]*display:\s*-webkit-box;[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;[\s\S]*line-height:\s*1\.3;/);
  assert.match(phoneBlock, /\.model-cost-name \{[\s\S]*display:\s*block;[\s\S]*overflow:\s*visible;[\s\S]*white-space:\s*normal;[\s\S]*-webkit-line-clamp:\s*unset;/);
  assert.match(modelCost, /className="model-cost-name"/);
});

test('entity recent records keep long model IDs readable across viewport sizes', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const entityModal = readSource(path.join(process.cwd(), 'src', 'components', 'EntityDashboardModal.tsx'));
  const desktopBlock = tailFrom(css, '.entity-recent-model');
  const phoneBlock = css.slice(css.lastIndexOf('@media (max-width: 600px)'));
  assert.match(desktopBlock, /\.entity-recent-model\s*\{[\s\S]*display:\s*-webkit-box;[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;[\s\S]*line-height:\s*1\.3;/);
  assert.match(phoneBlock, /\.entity-recent-model\s*\{[\s\S]*display:\s*block;[\s\S]*overflow:\s*visible;[\s\S]*white-space:\s*normal;[\s\S]*-webkit-line-clamp:\s*unset;/);
  assert.match(entityModal, /className="entity-recent-model" title=\{item\.model\}/);
});

test('entity composition lists keep long identity values readable across viewport sizes', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const entityModal = readSource(path.join(process.cwd(), 'src', 'components', 'EntityDashboardModal.tsx'));
  const desktopBlock = tailFrom(css, '.entity-composition-row strong');
  const phoneBlock = css.slice(css.lastIndexOf('@media (max-width: 600px)'));
  assert.match(desktopBlock, /\.entity-composition-row strong\s*\{[\s\S]*display:\s*-webkit-box;[\s\S]*min-width:\s*0;[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*line-height:\s*1\.3;[\s\S]*white-space:\s*normal;/);
  assert.match(phoneBlock, /\.entity-composition-row strong\s*\{[\s\S]*display:\s*block;[\s\S]*overflow:\s*visible;[\s\S]*white-space:\s*normal;[\s\S]*-webkit-line-clamp:\s*unset;/);
  assert.match(entityModal, /className="entity-composition-value" title=\{item\.value\}/);
});

test('pricing and models.dev identity surfaces keep long model values distinguishable', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const pricingSource = readSource(path.join(process.cwd(), 'src', 'components', 'settings', 'PricingSection.tsx'));
  const importSource = readSource(path.join(process.cwd(), 'src', 'components', 'ModelsDevImportDialog.tsx'));
  assert.match(css, /\.price-model-name\s*\{[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;/);
  assert.match(css, /\.models-dev-candidate-title strong\s*\{[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;/);
  assert.match(css, /\.models-dev-candidate-main code\s*\{[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;/);
  assert.match(css, /@media \(max-width: 820px\)\s*\{[\s\S]*\.price-model-name,[\s\S]*\.models-dev-candidate-title strong,[\s\S]*-webkit-line-clamp:\s*unset;[\s\S]*overflow-wrap:\s*anywhere;/);
  assert.match(pricingSource, /className="price-model-name" title=\{model\}/);
  assert.match(importSource, /<strong title=\{candidate\.modelName\}>\{candidate\.modelName\}<\/strong>/);
  assert.match(importSource, /<code title=\{candidate\.modelId\}>\{candidate\.modelId\}<\/code>/);
  assert.match(importSource, /<strong title=\{selected\.modelName\}>\{selected\.modelName\}<\/strong>/);
  assert.match(importSource, /className="models-dev-preview-model-id" title=\{selected\.modelId\}/);
});

test('models.dev import footer stays reachable above the scrolling candidate list', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.models-dev-footer\s*\{[\s\S]*position:\s*sticky;[\s\S]*bottom:\s*0;[\s\S]*background:\s*var\(--color-bg-panel\);/);
  assert.match(css, /@media \(max-width: 820px\)\s*\{[\s\S]*\.models-dev-footer\s*\{[\s\S]*margin-bottom:\s*-16px;[\s\S]*padding-bottom:\s*16px;/);
});

test('detail model links and expanded IDs remain readable and selectable', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const logs = readSource(path.join(process.cwd(), 'src', 'components', 'LogsTable.tsx'));
  assert.match(css, /\.table-model-link\s*\{[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;/);
  assert.match(css, /\.log-detail-grid code\s*\{[\s\S]*overflow:\s*visible;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*text-overflow:\s*clip;[\s\S]*white-space:\s*normal;/);
  assert.match(logs, /<span>\{t\('logs\.detail\.modelId'\)\}<\/span><code title=\{log\.model\}>\{log\.model\}<\/code>/);
  assert.match(logs, /<span>Session ID<\/span><code title=\{log\.sessionId \|\| '—'\}>\{log\.sessionId \|\| '—'\}<\/code>/);
  assert.match(logs, /<span>\{t\('logs\.detail\.fullTime'\)\}<\/span><code title=\{log\.timestamp\}>\{log\.timestamp\}<\/code>/);
});

test('entity dashboard titles keep long identities readable across viewport sizes', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const entityModal = readSource(path.join(process.cwd(), 'src', 'components', 'EntityDashboardModal.tsx'));
  const desktopBlock = tailFrom(css, '.entity-heading-line h2');
  const phoneBlock = css.slice(css.lastIndexOf('@media (max-width: 600px)'));
  assert.match(desktopBlock, /\.entity-heading-line h2\s*\{[\s\S]*display:\s*-webkit-box;[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;/);
  assert.match(phoneBlock, /\.entity-heading-line h2\s*\{[\s\S]*display:\s*block;[\s\S]*max-width:\s*none;[\s\S]*overflow:\s*visible;[\s\S]*-webkit-line-clamp:\s*unset;[\s\S]*overflow-wrap:\s*anywhere;/);
  assert.match(entityModal, /<h2 id=\{titleId\} title=\{selection\.name\}>\{visibleEntityName\(selection\.kind, selection\.name\)\}<\/h2>/);
});

test('entity dashboard insight values keep peak and freshness text readable across viewport sizes', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const desktopBlock = tailFrom(css, '.entity-insight-strip strong');
  const phoneBlock = css.slice(css.lastIndexOf('@media (max-width: 600px)'));
  assert.match(desktopBlock, /\.entity-insight-strip strong\s*\{[\s\S]*display:\s*-webkit-box;[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;/);
  assert.match(phoneBlock, /\.entity-insight-strip strong\s*\{[\s\S]*display:\s*block;[\s\S]*overflow:\s*visible;[\s\S]*-webkit-line-clamp:\s*unset;[\s\S]*overflow-wrap:\s*anywhere;/);
});

test('detail filter options keep long identities readable across viewport sizes', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const desktopBlock = tailFrom(css, '.detail-option-name');
  const phoneBlock = css.slice(css.lastIndexOf('@media (max-width: 600px)'));
  assert.match(desktopBlock, /\.detail-option-name\s*\{[\s\S]*display:\s*-webkit-box;[\s\S]*-webkit-line-clamp:\s*2;[\s\S]*overflow-wrap:\s*anywhere;[\s\S]*white-space:\s*normal;/);
  assert.match(phoneBlock, /\.detail-option-name\s*\{[\s\S]*display:\s*block;[\s\S]*overflow:\s*visible;[\s\S]*-webkit-line-clamp:\s*unset;[\s\S]*overflow-wrap:\s*anywhere;/);
});

test('detail granularity distinguishes aggregated rows from per-request rows', () => {
  const logs = readSource(path.join(process.cwd(), 'src', 'components', 'LogsTable.tsx'));
  const granularity = readSource(path.join(process.cwd(), 'src', 'utils', 'detailGranularity.ts'));
  const entity = readSource(path.join(process.cwd(), 'src', 'components', 'EntityDashboardModal.tsx'));
  assert.match(logs, /import \{ detailGranularityLabel, rowGranularityLabel \} from '\.\.\/utils\/detailGranularity'/);
  assert.match(granularity, /export function detailGranularityLabel\(details: DetailGranularitySource \| null \| undefined\)/);
  assert.match(granularity, /details\.items\.some\(\(item\) => \(item\.requests \?\? 1\) > 1\) \? t\('granularity\.logAggregate'\) : t\('granularity\.perRequest'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'granularity\.logAggregate': '日志聚合'[\s\S]*'granularity\.perRequest': '逐次请求'/);
  assert.match(granularity, /export function rowGranularityLabel\(/);
  assert.match(entity, /import \{ detailGranularityLabel \} from '\.\.\/utils\/detailGranularity'/);
  assert.match(entity, /const granularityLabel = detailGranularityLabel\(data\?\.historyPage\)/);
});

test('phone detail tables announce horizontally hidden fields and expose a keyboard scroll region', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const logs = readSource(path.join(process.cwd(), 'src', 'components', 'LogsTable.tsx'));
  const phoneBlock = tailFrom(css, '@media (max-width: 600px)');
  assert.match(logs, /role="region"[\s\S]*aria-label=\{t\('logs\.table\.aria'\)\}[\s\S]*tabIndex=\{0\}/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'logs\.table\.aria': '明细记录表格，可横向滚动查看更多字段'/);
  assert.match(logs, /scrollWidth - element\.clientWidth - element\.scrollLeft > 2/);
  assert.match(logs, /className=\{`log-table-scroll-cue\$\{tableColumns === 'fit' \? '' : ' is-visible'\}`\}/);
  assert.match(logs, /aria-label=\{t\('logs\.table\.moreAria'\)\}[\s\S]*aria-controls="detail-log-table"/);
  assert.match(logs, /onClick=\{scrollTableColumnsForward\}[\s\S]*onKeyDown=\{handleTableScrollCueKeyDown\}/);
  assert.match(logs, /event\.key !== 'Enter' && event\.key !== ' '/);
  assert.match(logs, /aria-hidden=\{!hasMoreTableColumns\}[\s\S]*tabIndex=\{hasMoreTableColumns \? 0 : -1\}/);
  assert.match(logs, /table\.scrollTo\(\{[\s\S]*nextScrollLeft[\s\S]*behavior:/);
  assert.match(phoneBlock, /\.logs-panel-head \{[\s\S]*flex-wrap:\s*wrap;/);
  assert.match(phoneBlock, /\.log-table-scroll-cue\.is-visible \{[\s\S]*width:\s*100%;[\s\S]*justify-content:\s*flex-end;[\s\S]*min-height:\s*44px;/);
  assert.match(phoneBlock, /\.log-table-scroll-cue\.is-visible:focus-visible \{[\s\S]*outline:/);
  assert.match(phoneBlock, /\.log-table-wrap\[role='region'\]:focus-visible/);
});

test('phone detail rows surface effective tokens, cost and time before expansion', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const logs = readSource(path.join(process.cwd(), 'src', 'components', 'LogsTable.tsx'));
  const phoneBlock = tailFrom(css, '@media (max-width: 600px)');
  const narrowPhoneBlock = tailFrom(css, '@media (max-width: 340px)');
  // T10.154 D46：窄屏摘要的「成本」改为「费用」，金额按单条记录精度，未知写「不可得」。
  assert.match(logs, /className="log-mobile-summary"[\s\S]*?t\('logs\.effectiveTokens'\)[\s\S]*?formatEstimatedUsd\(log\.cost, 'record'\)[\s\S]*?t\('logs\.row\.cost'\)[\s\S]*?t\('logs\.row\.cache'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'logs\.effectiveTokens': '有效 Token'[\s\S]*'logs\.row\.cost': '费用'[\s\S]*'logs\.row\.cache': '缓存'/);
  assert.match(logs, /<time className="log-mobile-time font-mono" dateTime=\{log\.timestamp\}>\{formatTimestamp\(log\.timestamp\)\}<\/time>/);
  assert.match(logs, /<DisclosureRow open=\{expanded\} colSpan=\{10\}/);
  assert.match(phoneBlock, /\.log-table \{[\s\S]*?min-width:\s*680px;[\s\S]*?table-layout:\s*auto;/);
  assert.match(phoneBlock, /\.log-table \.log-desktop-cell\.log-desktop-context \{[\s\S]*?display:\s*none;/);
  assert.match(phoneBlock, /\.log-table \.log-desktop-cell:not\(\.log-desktop-context\) \{[\s\S]*?display:\s*table-cell;/);
  assert.match(phoneBlock, /\.log-table th\.log-mobile-summary,[\s\S]*?display:\s*table-cell;/);
  assert.match(phoneBlock, /\.log-mobile-summary-stats \{[\s\S]*?flex-wrap:\s*wrap;/);
  assert.match(narrowPhoneBlock, /\.log-table th\.log-mobile-summary,[\s\S]*?min-width:\s*160px;[\s\S]*?width:\s*160px;/);
  assert.match(narrowPhoneBlock, /\.log-mobile-summary-topline \{[\s\S]*?flex-direction:\s*column;/);
  assert.match(narrowPhoneBlock, /\.log-mobile-summary-stats span:nth-child\(3\) \{[\s\S]*?display:\s*none;/);
});

test('phone-width toolbar keeps commands in a contained horizontal strip', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const tokens = readSource(path.join(process.cwd(), 'src', 'styles', 'tokens.css'));
  const header = readSource(path.join(process.cwd(), 'src', 'components', 'AppHeader.tsx'));
  const phoneBlock = tailFrom(css, '@media (max-width: 600px)');
  const mediumDesktopBlock = css.slice(css.lastIndexOf('@media (min-width: 601px) and (max-width: 1080px), (min-width: 601px) and (max-height: 640px)'));
  assert.match(phoneBlock, /\.header-controls \{[\s\S]*flex-wrap:\s*nowrap;[\s\S]*overflow-x:\s*auto;/);
  assert.match(phoneBlock, /\.header-controls > \* \{[\s\S]*flex:\s*0 0 auto;/);
  assert.match(phoneBlock, /\.header-controls \{[\s\S]*scroll-padding-inline-end:\s*84px;/);
  assert.match(phoneBlock, /\.header-controls > \.theme-menu \{[\s\S]*margin-left:\s*0;/);
  assert.match(css, /@media \(max-width: 1080px\)[\s\S]*?\.app-header\[data-surface='settings'\] \.header-controls-shell \{[\s\S]*width:\s*100%;/);
  assert.match(phoneBlock, /\.header-controls::-webkit-scrollbar \{[\s\S]*display:\s*none;/);
  assert.match(header, /className="header-controls"[\s\S]*role="group"[\s\S]*aria-label=\{headerControlsLabel\}/);
  // 范围、设备与战报都在用量页内工具行（T10.276；请求并入用量后顶栏不再托管任何一项）。
  assert.match(header, /aria-label=\{t\('header\.scope\.aria'\)\}/);
  assert.doesNotMatch(header, /<ShareCardButton|<CloudDeviceSelect|<RangeControl/);
  assert.match(header, /function scrollHeaderElement\(element: HTMLElement, left: number, behavior: ScrollBehavior\)[\s\S]*typeof element\.scrollTo === 'function'[\s\S]*element\.scrollTo\(\{ left, behavior \}\)[\s\S]*element\.scrollLeft = left/);
  assert.match(header, /scrollHeaderElement\(controls, 0, 'auto'\)[\s\S]*\}, \[activeTab\]\);/);
  assert.match(header, /headerControlsLabel[\s\S]*t\('header\.controls\.usage'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'header\.controls\.usage': '顶部控制器，可横向滚动查看更多命令'/);
  assert.match(header, /headerControlsLabel[\s\S]*t\('header\.controls\.settings'\)/);
  assert.match(phoneBlock, /\.header-controls-shell \{[\s\S]*position:\s*relative;[\s\S]*width:\s*100%;/);
  assert.match(header, /className=\{`header-controls-scroll-cue[\s\S]*type="button"[\s\S]*aria-label=\{t\('header\.moreControls'\)\}[\s\S]*onClick=\{scrollHeaderControlsForward\}/);
  assert.match(header, /onKeyDown=\{handleHeaderControlsCueKeyDown\}/);
  assert.match(header, /event\.key !== 'Enter' && event\.key !== ' '/);
  assert.match(header, /aria-hidden=\{!hasMoreHeaderControls\}[\s\S]*tabIndex=\{hasMoreHeaderControls \? 0 : -1\}/);
  assert.match(header, /scrollHeaderElement\(\s*controls,\s*nextScrollLeft,\s*prefersReducedMotion\(\) \? 'auto' : 'smooth'/);
  assert.match(header, /if \(event\.detail > 0\)[\s\S]*const controls = headerControlsRef\.current[\s\S]*scrollHeaderElement\(controls, 0, 'auto'\)/);
  assert.match(header, /keepFocusedControlVisible[\s\S]*target\.scrollIntoView\(\{[\s\S]*inline:\s*'nearest'[\s\S]*behavior:\s*'auto'/);
  assert.match(header, /controls\.addEventListener\('focusin', keepFocusedControlVisible\)/);
  assert.match(header, /controls\.removeEventListener\('focusin', keepFocusedControlVisible\)/);
  assert.match(phoneBlock, /\.header-controls-scroll-cue \{[\s\S]*pointer-events:\s*none;[\s\S]*cursor:\s*pointer[\s\S]*opacity:\s*0;/);
  assert.match(phoneBlock, /\.header-controls-scroll-cue \{[\s\S]*width:\s*44px;[\s\S]*min-width:\s*44px;[\s\S]*z-index:\s*var\(--z-raised\);/);
  assert.match(phoneBlock, /\.header-controls-scroll-cue\.is-visible \{[\s\S]*opacity:\s*1;/);
  assert.match(phoneBlock, /\.header-controls-scroll-cue\.is-visible \{[\s\S]*pointer-events:\s*auto;/);
  assert.match(phoneBlock, /\.header-controls-scroll-cue\.is-visible \{[\s\S]*border-left:\s*1px solid var\(--color-border\);[\s\S]*background:\s*var\(--color-bg-header-solid\);[\s\S]*color:\s*var\(--color-primary\);/);
  assert.match(css, /\.range-control button\s*\{[\s\S]*min-inline-size:\s*44px;/);
  // The cue covers scrolled controls, so both themes need an opaque header color
  // (the exact hex follows the palette; T10.150 moved it with the shell tones).
  const solidHeaderColors = [...tokens.matchAll(/--color-bg-header-solid:\s*(#[0-9a-fA-F]{6});/g)].map((match) => match[1]);
  assert.equal(solidHeaderColors.length, 2, 'dark and light themes each define an opaque header color');
  assert.notEqual(solidHeaderColors[0].toLowerCase(), solidHeaderColors[1].toLowerCase());
  assert.match(phoneBlock, /\.header-controls-scroll-cue \{[\s\S]*visibility:\s*hidden;/);
  assert.match(phoneBlock, /\.header-controls-scroll-cue\.is-visible \{[\s\S]*visibility:\s*visible;/);
  assert.match(phoneBlock, /\.header-controls-scroll-cue:focus-visible \{[\s\S]*outline:/);
  assert.match(phoneBlock, /\.detail-filter-heading-actions > \.ghost-inline \{[\s\S]*align-self:\s*flex-end;/);
  assert.match(css, /Keep the two highest-value context controls visible together/);
  assert.match(mediumDesktopBlock, /\.header-controls \{[\s\S]*flex-wrap:\s*nowrap;[\s\S]*overflow-x:\s*auto;[\s\S]*scroll-padding-inline-end:\s*56px;/);
  assert.match(mediumDesktopBlock, /\.header-controls > \.theme-menu \{[\s\S]*margin-left:\s*0;/);
  assert.match(mediumDesktopBlock, /\.header-controls-scroll-cue \{[\s\S]*width:\s*44px;[\s\S]*min-width:\s*44px;[\s\S]*visibility:\s*hidden;/);
  assert.match(mediumDesktopBlock, /\.header-controls-scroll-cue\.is-visible \{[\s\S]*pointer-events:\s*auto;/);
  assert.match(mediumDesktopBlock, /\.header-controls-scroll-cue\.is-visible \{[\s\S]*visibility:\s*visible;/);
  assert.match(css, /@media \(max-width: 340px\)[\s\S]*?\.header-controls > \.segmented:first-child \{[\s\S]*padding-inline: 2px;/);
  assert.match(css, /@media \(max-width: 340px\)[\s\S]*?\.header-controls > \.segmented:first-child button \{[\s\S]*padding-inline: 6px;[\s\S]*font-size: 11px;/);
  assert.match(css, /@media \(max-width: 340px\)[\s\S]*?\.header-controls > \.segmented:first-child button svg \{[\s\S]*display: none;/);
  assert.match(css, /@media \(max-width: 340px\)[\s\S]*?\.header-controls > \.share-card-toggle \{[\s\S]*width: 44px;[\s\S]*min-width: 44px;[\s\S]*padding-inline: 0;/);
  assert.match(css, /@media \(max-width: 340px\)[\s\S]*?\.header-controls > \.share-card-toggle span \{[\s\S]*display: none;/);
});

test('medium-width detail filters keep the clear action beside its heading', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /@media \(min-width: 600px\) and \(max-width: 860px\)[\s\S]*?\.detail-filter-heading \{[^}]*?flex-direction:\s*row;[^}]*\}/);
  assert.match(css, /\.detail-filter-heading-actions > \.ghost-inline \{[^}]*?flex:\s*none;/);
  // 与标题同一条中线，窄窗口里也不往下掉。
  const filters = readSource(path.join(process.cwd(), 'src', 'components', 'usage', 'detailFilters.css'));
  assert.match(filters, /@media \(min-width: 600px\) \{\s*\.details-page \.detail-filter-heading \{ align-items: center; \}/);
});

test('narrow activity tables keep row actions visible while columns scroll', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const narrowTableBlock = tailFrom(css, '@media (max-width: 1100px)');
  assert.match(narrowTableBlock, /\.log-table th:last-child,[\s\S]*\.log-table td:last-child/);
  assert.match(narrowTableBlock, /position:\s*sticky/);
  assert.match(narrowTableBlock, /right:\s*0/);
  assert.match(narrowTableBlock, /background:\s*var\(--color-bg-panel\)/);
  // 右侧还有列时由渐隐说明（surfaces.css 的 data-more-columns），没有藏着的列就不画边影。
  assert.doesNotMatch(narrowTableBlock.slice(0, narrowTableBlock.indexOf('}')), /box-shadow/);
});

test('background scan defaults to fifteen minutes and prevents sub-minute polling', () => {
  const source = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'ScanStartupSection.tsx'));
  assert.equal(DEFAULT_SETTINGS.scan_interval_secs, 900);
  assert.equal(DEFAULT_SETTINGS.scan_policy_version, 1);
  // 间隔直接选分钟档位（评审 I7）：最小一档 5 分钟，界面上选不出一分钟以内的轮询；后端仍夹在 60 秒以上。
  assert.match(source, /const SCAN_INTERVAL_MINUTES = \[5, 15, 30, 60\] as const;/);
  assert.match(source, /<IntervalSelect\s+seconds=\{appSettings\.scan_interval_secs\}\s+presetMinutes=\{SCAN_INTERVAL_MINUTES\}/);
  // 文案归 i18n：断言用的是哪条键（ADR-ARCH-115）。
  assert.match(source, /scanStartup\.startMinimized\.hint/);
  assert.doesNotMatch(source, /type="number"/);
});

test('cold-start scans do not trigger idle cloud sync without local changes', () => {
  const nativeSource = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'background_scheduler.rs'));
  const startupBegin = nativeSource.indexOf('let _ = scan_sync_and_notify(&ctx, &app_handle, false);');
  const startupEnd = nativeSource.indexOf('let now = Instant::now();', startupBegin);
  assert.ok(startupBegin >= 0 && startupEnd > startupBegin, 'scheduler startup block must remain identifiable');
  const startupBlock = nativeSource.slice(startupBegin, startupEnd);
  assert.match(nativeSource, /let _ = scan_sync_and_notify\(&ctx, &app_handle, false\);/);
  assert.match(nativeSource, /Newly inserted rows still sync through `persisted_changes`/);
  assert.match(nativeSource, /first 15-minute retry window/);
  assert.doesNotMatch(startupBlock, /sync_quota_and_notify\(&ctx, &app_handle\);/);
  assert.match(nativeSource, /let mut next_quota_sync = now \+ Duration::from_secs\(5 \* 60\);/);
  assert.match(nativeSource, /quota_sync_state::background_sync_is_suppressed\(\)/);
  assert.match(nativeSource, /get_background_quota_snapshot_sync_status_impl/);
  assert.doesNotMatch(nativeSource, /Err\(error\)[\s\S]*get_quota_snapshot_sync_status_impl\(ctx\)/);
});

test('cloud status is read only inside the cloud account section, remote quota reads need a known sign-in', () => {
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  const lifecycle = readSource(path.join(process.cwd(), 'src', 'hooks', 'useCloudLifecycle.ts'));
  const cloud = readSource(path.join(process.cwd(), 'src', 'hooks', 'useCloud.ts'));
  const commands = readBackendSources();
  const quota = readSource(path.join(process.cwd(), 'src', 'hooks', 'useQuota.ts'));
  const sidebar = readSource(path.join(process.cwd(), 'src', 'components', 'Sidebar.tsx'));
  const cloudSection = readSource(path.join(process.cwd(), 'src', 'components', 'settings', 'CloudAccountSection.tsx'));
  assert.doesNotMatch(lifecycle, /\.catch\(\(err\) => showMessage\('error', `读取 Supabase 配置失败: \$\{err\}`\)\);\s*void cloud\.refreshCloudStatus\(\);/);
  assert.doesNotMatch(app, /cloudStatusLoadRequested/);
  assert.match(lifecycle, /const quotaCloudLoadMode = useRef<'none' \| 'local' \| 'remote'>\('none'\);/);
  assert.match(lifecycle, /const canReadRemote = cloud\.cloudStatusKnown && cloud\.cloudStatus\.authenticated;/);
  // 允许解构后的写法：T10.75 为了让 react-hooks/exhaustive-deps 能静态核对依赖，
  // 把 quota.loadQuotas 等成员解构成了同值的局部绑定。契约守的是「远端读取必须
  // 落在 canReadRemote 分支内」，不是成员访问的书写形式。
  assert.match(lifecycle, /if \(canReadRemote\) \{[\s\S]*loadQuotas\(true\)[\s\S]*loadQuotaSyncStatus\(\)/);
  assert.match(lifecycle, /else \{[\s\S]*void loadQuotas\(false\);/);
  assert.match(app, /onCheckCloudStatus=\{checkCloudStatusAndOpenSettings\}/);
  assert.match(app, /cloudStatusKnown=\{cloud\.cloudStatusKnown\}/);
  assert.match(cloud, /const \[cloudStatusKnown, setCloudStatusKnown\] = useState\(false\);/);
  assert.match(cloud, /const \[cloudStatusChecking, setCloudStatusChecking\] = useState\(false\);/);
  assert.match(cloud, /const \[cloudStatusError, setCloudStatusError\] = useState\(''\);/);
  assert.match(cloud, /setCloudStatusChecking\(true\);[\s\S]*setCloudStatusChecking\(false\);/);
  assert.match(cloud, /setCloudStatus\(status\);\s*setCloudStatusKnown\(true\);/);
  assert.match(commands, /fn load_public_cloud_config_file\(app: &AppContext\)/);
  assert.match(commands, /get_cloud_config_impl\(app: &AppContext\)[\s\S]*load_public_cloud_config_file\(app\)/);
  assert.match(quota, /const lastSuccessfulIncludeRemote = useRef\(false\);/);
  assert.match(quota, /const resolvedIncludeRemote = includeRemote \?\? lastSuccessfulIncludeRemote\.current;/);
  assert.match(quota, /const resetQuotaBinding[\s\S]*?lastSuccessfulIncludeRemote\.current = false;/);
  assert.match(quota, /retrySecureStorage/);
  assert.match(quota, /'retry_quota_providers' : 'retry_local_quota_providers'/);
  assert.match(quota, /'get_quota_providers' : 'get_local_quota_providers'/);
  assert.match(sidebar, /t\('shell\.cloud\.unknown'\)/);
  assert.match(sidebar, /t\('shell\.sync\.checkInSettings'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'shell\.cloud\.unknown': '本地就绪 · 云端状态待检查'[\s\S]*'shell\.sync\.checkInSettings': '请先在设置与云端检查云端状态'/);
  assert.match(sidebar, /onCheckCloudStatus\?: \(\) => void/);
  assert.match(sidebar, /if \(!cloudStatusKnown && onCheckCloudStatus\)/);
  assert.match(cloudSection, /t\('cloud\.status\.note'\)/);
  // 评审 I7：云端已配置时，用户走进「云端账户」这一区就读一次状态，不必再多点一下。
  // 自动读取只发生在这个分区里、每次挂载至多一次，失败不自己重试；
  // 应用启动、侧栏与其他页面仍然不读钥匙串（上面几条断言照旧守着）。
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'cloud\.status\.note': '进入这一页时会读一次登录状态，需要访问本机钥匙串。'/);
  assert.match(cloudSection, /if \(autoChecked\.current\) return;\s*if \(!configured \|\| statusKnown \|\| statusChecking \|\| statusError \|\| !onCheckStatus\) return;\s*autoChecked\.current = true;\s*onCheckStatus\(\{ silent: true \}\);/);
  // 自动读取是静默的（失败只在分区内原位显示）；「已配置」按本机已保存的配置算，不按输入框里的草稿。
  assert.match(app, /onCheckStatus: \(options\) => void cloud\.refreshCloudStatus\(options\?\.silent === true\)/);
  assert.match(app, /const cloudConfigured = Boolean\(cloud\.activeCloudConfig\.supabase_url && cloud\.activeCloudConfig\.supabase_key\);/);
  assert.match(cloudSection, /t\('cloud\.status\.recheck'\)/);
  assert.match(cloud, /t\('cloudMsg\.keychain'\)/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /当前授权周期内不会重复读取本机钥匙串；请确认登录钥匙串已解锁后，主动重试/);
  assert.match(cloudSection, /id=\{statusErrorId\}[\s\S]*statusErrorId/);
  assert.match(cloudSection, /aria-describedby=\{statusErrorId\}/);
  assert.match(cloudSection, /statusError \? \{ text: t\('cloud\.status\.retry'\), icon: null \} : null\}>\{t\('cloud\.status\.check'\)\}/);
});

test('单选下拉只经 <Select> 渲染，select.css 只按 .tl-select 选（评审 V4）', () => {
  const root = process.cwd();
  // 分层规定 i18n 不依赖界面层：LanguageSelect 手写同一个类名，是唯一的例外。
  const allowed = new Set(['src/components/Select.tsx', 'src/i18n/LanguageSelect.tsx']);
  const offenders = fs.readdirSync(path.join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .map((name) => `src/${name.replaceAll(path.sep, '/')}`)
    .filter((name) => /\.tsx$/u.test(name) && !/\.test\.tsx$/u.test(name) && !allowed.has(name))
    .filter((name) => /<select[\s>]/u.test(readSource(path.join(root, name))));
  assert.deepEqual(offenders, [], '新的下拉请用 src/components/Select.tsx');
  assert.match(readSource(path.join(root, 'src/i18n/LanguageSelect.tsx')), /className=\{`tl-select \$\{className\}`\}/);

  // 迁完之后不再需要按旧类名并入的名单，也不再需要为压过各页规则而抬高权重的那一段。
  const css = readSource(path.join(root, 'src/styles/select.css')).replace(/\/\*[\s\S]*?\*\//gu, '');
  assert.doesNotMatch(css, /control-select|mw-native-select|mw-select|dashboard-preference-width|behavior-analysis-view/);
  assert.doesNotMatch(css, /:is\(\.app-shell, body\)/);
  // 各页规则不得用简写抹掉箭头与给箭头让出的内边距。
  const pageRules = [
    ['src/components/usage/usage-page.css', /\.usage-toolbar \.control-select \{[^}]*\}/u],
    ['src/features/gateway/gateway.css', /\.mw-native-select\.is-compact \{[^}]*\}/u],
    ['src/styles/surfaces.css', /\.app-shell \.mw-native-select,[^{]*\{[^}]*\}/u],
  ];
  for (const [file, pattern] of pageRules) {
    const rule = readSource(path.join(root, file)).replace(/\/\*[\s\S]*?\*\//gu, '').match(pattern)?.[0] ?? '';
    assert.ok(rule, `${file} 里没找到下拉规则`);
    assert.doesNotMatch(rule, /(?:^|[;{\s])(?:padding|background):/u, `${file} 的下拉规则不能写 padding / background 简写`);
  }
});

test('native startup keeps the shell hidden until the resolved window mode is applied', () => {
  const baseConfig = JSON.parse(
    readSource(path.join(process.cwd(), 'src-tauri', 'tauri.conf.json')),
  );
  const macosConfig = JSON.parse(
    readSource(path.join(process.cwd(), 'src-tauri', 'tauri.macos.conf.json')),
  );
  const nativeSource = ['lib.rs', 'main_window.rs', 'tray.rs']
    .map((file) => readSource(path.join(process.cwd(), 'src-tauri', 'src', file)))
    .join('\n');
  assert.equal(baseConfig.app.windows[0].visible, false);
  assert.equal(macosConfig.app.windows[0].visible, false);
  assert.ok(macosConfig.app.windows[0].minWidth <= 1024, 'macOS minimum width must preserve the audited 1024px responsive state');
  assert.match(nativeSource, /if start_minimized \{[\s\S]*?hide_main_window_to_tray\(app\.handle\(\)\);[\s\S]*?\} else \{[\s\S]*?show_main_window_from_tray\(app\.handle\(\)\);/);
  // T10.105a：托盘单击弹出挂件，菜单仍保留“显示窗口”作为主窗口恢复入口，并与退出隔开。
  assert.match(nativeSource, /TrayIconBuilder::with_id\(widget_window::TRAY_ID\)/);
  assert.match(nativeSource, /tooltip\(pick!\(\s*"TokenLedger · 悬停或单击查看托盘挂件 · 菜单显示窗口或退出",/);
  assert.match(nativeSource, /items\(&\[\s*&show_i,\s*&widget_i,\s*&desktop_i,\s*&sampling_i,\s*&stop_sampling_i,\s*&menu_separator,\s*&quit_i,?\s*\]\)/, 'tray menu must keep recovery and sampling controls separate from exit');
  assert.match(nativeSource, /"content-sampling-stop" => \{[\s\S]*?gateway\.stop_content_sampling_from_tray\(/);
  const gatewaySource = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'gateway', 'mod.rs'));
  const samplingSource = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'gateway', 'content_sampling.rs'));
  assert.match(gatewaySource, /fn stop_content_sampling_from_tray\([^\n]+\{\s*self\.shared\.sampling\.stop_from_tray\(report_error\);/);
  assert.match(samplingSource, /fn stop_from_tray\([^\n]+\{\s*if let Err\(error\) = self\.configure\(SamplingInput::default\(\)\)/, 'tray sampling stop must use the default stop-and-delete action');
  assert.match(nativeSource, /TrayIconEvent::Click \{[\s\S]*?MouseButtonState::Up,[\s\S]*?widget_window::toggle_on_main_thread\(/);
  assert.match(nativeSource, /TrayIconEvent::DoubleClick \{[\s\S]*?widget_window::dismiss_on_main_thread\([\s\S]*?show_main_window_from_tray\(/);
  assert.match(nativeSource, /else if widget_window::should_hide_widget_window_on_close\(window\.label\(\)\) \{[\s\S]*?api\.prevent_close\(\);[\s\S]*?widget_window::release_pin\([\s\S]*?window\.hide\(\)/);
  // T10.110：指向托盘临时显示（受 tray_hover_widget_enabled 控制）、离开后延时收起、单击钉住；
  // 托盘菜单勾选项“桌面小组件”与设置页开关同源；桌面小组件关闭/拖动分别回写开关与位置。
  assert.match(nativeSource, /TrayIconEvent::Enter \{[\s\S]*?tray_hover_widget_enabled[\s\S]*?widget_window::on_tray_enter\(/);
  assert.match(nativeSource, /TrayIconEvent::Leave \{[\s\S]*?widget_window::on_tray_leave\(/);
  assert.match(nativeSource, /CheckMenuItemBuilder::with_id\(\s*"desktop-widget",\s*DESKTOP_WIDGET\.get\(\),?\s*\)/);
  assert.match(nativeSource, /DESKTOP_WIDGET_LABEL \{[\s\S]*?widget_window::on_desktop_widget_closed\(/);
  assert.match(nativeSource, /WindowEvent::Moved\(position\)[\s\S]*?DESKTOP_WIDGET_LABEL[\s\S]*?widget_window::on_desktop_widget_moved\(/);
  assert.match(nativeSource, /"open-settings",\s*serde_json::json!\(\{ "anchor": anchor \}\)/);
  assert.match(nativeSource, /fn main_settings_anchor[\s\S]*?_ => "settings-widget",/);
  const widgetWindowSource = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'widget_window.rs'));
  assert.match(widgetWindowSource, /pub const HOVER_HIDE_DELAY_MS: u64 = 450;/);
  assert.match(widgetWindowSource, /window\.set_focusable\(focus\)/, 'hover-shown widget must not steal focus');
  assert.match(widgetWindowSource, /WebviewUrl::App\("index\.html\?view=widget&mode=desktop"\.into\(\)\)/);
  assert.match(widgetWindowSource, /\.always_on_bottom\(true\)[\s\S]*?\.skip_taskbar\(true\)[\s\S]*?\.focused\(false\)/);
  const capabilities = JSON.parse(readSource(path.join(process.cwd(), 'src-tauri', 'capabilities', 'default.json')));
  assert.deepEqual(capabilities.windows, ['main', 'widget', 'desktop-widget']);
  const widgetViewSource = readSource(path.join(process.cwd(), 'src', 'components', 'WidgetView.tsx'));
  assert.match(widgetViewSource, /invoke\('widget_pointer_hover', \{ inside \}\)/);
  assert.match(widgetViewSource, /invoke\('open_main_settings'\)/);
  assert.match(widgetViewSource, /invoke\('set_desktop_widget_enabled', \{ enabled: false \}\)/);
  assert.equal(DEFAULT_SETTINGS.tray_hover_widget_enabled, true);
  assert.equal(DEFAULT_SETTINGS.desktop_widget_enabled, false);
  assert.match(nativeSource, /activate_macos_application\(\)/);
  assert.match(nativeSource, /NSRunningApplication::currentApplication\(nil\)/);
  assert.match(nativeSource, /activateWithOptions_\(NSApplicationActivateIgnoringOtherApps\)/);
  assert.match(nativeSource, /activate_windows_window\(&window\)/);
  assert.match(nativeSource, /tauri_plugin_single_instance::init\(/);
  assert.match(nativeSource, /run_on_main_thread\(move \|\|/);
  assert.match(nativeSource, /"single-instance-restore"/);
  assert.match(nativeSource, /tauri::RunEvent::Reopen \{[\s\S]*?show_main_window_from_tray/);
  assert.match(nativeSource, /fn should_hide_main_window_on_close\(window_label: &str\) -> bool[\s\S]*?window_label == app_windows::MAIN_LABEL/);
  assert.match(nativeSource, /CloseRequested[\s\S]*?should_hide_main_window_on_close\(window\.label\(\)\)/);
});

test('pricing settings default to a compact disclosure and reveal errors', () => {
  const source = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'PricingSection.tsx'));
  assert.match(source, /const \[pricingExpanded, setPricingExpanded\] = useState\(false\)/);
  assert.match(source, /aria-expanded=\{pricingExpanded\}/);
  assert.match(source, /<Disclosure open=\{pricingExpanded\} id="settings-pricing-editor">\{\(\) => <div className="settings-pricing-expanded"/);
  assert.match(source, /if \(props\.pricesError \|\| props\.pricesLoadError\) setPricingExpanded\(true\)/);
  // 文案归 i18n（ADR-ARCH-115）：断言用的是哪条键。
  assert.match(source, /pendingPriceCount[\s\S]*pricing\.summary\.pending/);
});

test('pricing load failures retain the editor snapshot and expose a retry action', () => {
  const settings = readSource(path.join(process.cwd(), 'src', 'hooks', 'usePriceEditor.ts'));
  const pricing = readSource(path.join(process.cwd(), 'src', 'components', 'settings', 'PricingSection.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(settings, /const \[pricesLoadError, setPricesLoadError\] = useState\(''\);/);
  assert.match(settings, /const \[pricesLoading, setPricesLoading\] = useState\(false\);/);
  assert.match(settings, /const pricesRequestId = useRef\(0\);/);
  // 竞态保护用权威的 beginRequest（ADR-ARCH-433）：这条守的是「读表前先清空错误」，
  // 不是「用 ++ 自增」这个写法。
  assert.match(settings, /const requestId = beginRequest\(pricesRequestId\);[\s\S]*setPricesLoadError\(''\);/);
  assert.match(settings, /const errorMessage = t\('settingsHook\.read\.pricesFailed', \{ error: causeText\(err\) \}\);[\s\S]*setPricesLoadError\(errorMessage\);/);
  assert.match(pricing, /pricesLoadError: string;/);
  assert.match(pricing, /pricesLoading: boolean;/);
  assert.match(pricing, /onReloadPrices: \(\) => void \| Promise<void>;/);
  assert.match(pricing, /className="settings-pricing-load-error"[\s\S]*pricing\.reload\.aria/);
  assert.match(pricing, /pricing\.load\.failedHint/);
  assert.match(css, /\.settings-pricing-load-error \{[\s\S]*overflow-wrap: anywhere;/);
  assert.match(css, /\.settings-pricing-load-error \{\n    flex-direction: column;/);
});

/**
 * 从 Rust 的 struct 体里取字段名。只认四空格缩进、以 `pub name:` 开头的行：
 * 这是本仓库 struct 体的既定写法，注释与嵌套类型不会混进来。
 */
function rustStructFields(source, header) {
  const start = source.indexOf(header);
  if (start < 0) return null;
  let depth = 0;
  let end = start;
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) { end = index; break; }
    }
  }
  const body = source.slice(start, end);
  return [...body.matchAll(/^ {4}pub ([a-z0-9_]+)\s*:/gm)].map((match) => match[1]).sort();
}

/** 从 TypeScript 的接口体里取字段名（允许 `readonly` 与可选标记）。 */
function tsInterfaceFields(source, header) {
  const start = source.indexOf(header);
  if (start < 0) return null;
  let depth = 0;
  let end = start;
  for (let index = start; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    else if (source[index] === '}') {
      depth -= 1;
      if (depth === 0) { end = index; break; }
    }
  }
  const body = source.slice(start, end);
  return [...body.matchAll(/^ {2}(?:readonly\s+)?([a-z0-9_]+)\??:/gm)].map((match) => match[1]).sort();
}

test('AppSettings 的字段在 Rust 与 TypeScript 两侧一致', () => {
  const rustSource = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'settings.rs'));
  const typesSource = readSource(path.join(process.cwd(), 'src', 'types.ts'));
  const rustFields = rustStructFields(rustSource, 'pub struct AppSettings {');
  const tsFields = tsInterfaceFields(typesSource, 'export interface AppSettings {');
  assert.ok(rustFields && rustFields.length > 30, '没能解析 settings.rs 的 AppSettings');
  assert.ok(tsFields && tsFields.length > 30, '没能解析 types.ts 的 AppSettings');

  // Rust 独有的字段：必须是「前端完全不需要」的，且写明理由。加新字段时若它只在 Rust 侧
  // 有意义，就在这里登记——否则 UI 会静默地永远看不到这个设置，而两端测试都不会红。
  const RUST_ONLY = new Map([
    ['widget_panel_version', '一次性迁移标记：只在 Rust 侧决定托盘挂件要不要换默认板式'],
  ]);

  const missingInTs = rustFields.filter((field) => !tsFields.includes(field) && !RUST_ONLY.has(field));
  assert.deepEqual(missingInTs, [], `types.ts 的 AppSettings 缺字段：${missingInTs.join(', ')}`);
  const missingInRust = tsFields.filter((field) => !rustFields.includes(field));
  assert.deepEqual(missingInRust, [], `settings.rs 的 AppSettings 缺字段：${missingInRust.join(', ')}`);

  // 登记表失效即报：字段被删或被前端接手后必须一起删掉，避免它变成永久白名单。
  const staleExemptions = [...RUST_ONLY.keys()].filter((field) => tsFields.includes(field));
  assert.deepEqual(staleExemptions, [], `字段已在前端出现，请删除豁免：${staleExemptions.join(', ')}`);
});

test('全局样式表的加载顺序只在 src/styles/app.css 里声明一处', () => {
  const appCss = readSource(path.join(process.cwd(), 'src', 'styles', 'app.css'));
  const main = readSource(path.join(process.cwd(), 'src', 'main.tsx'));

  // 顺序即层叠优先级：后引入的覆盖前面的。改动这里等于改视觉表现，必须是有意的。
  const declared = [...appCss.matchAll(/^@import '([^']+)';$/gm)].map((match) => match[1]);
  assert.deepEqual(declared, [
    '../index.css',
    './shell.css',
    './surfaces.css',
    './settings-pages.css',
    './select.css',
    './onboarding.css',
  ]);

  // 入口只能引一处：main.tsx 再逐个 import 全局样式，顺序就又变成隐式的了。
  assert.match(main, /^import '\.\/styles\/app\.css';$/m);
  assert.doesNotMatch(main, /import '\.\/index\.css';/);
  for (const name of ['shell.css', 'surfaces.css', 'settings-pages.css', 'select.css', 'onboarding.css']) {
    assert.ok(!main.includes(`./styles/${name}`), `main.tsx 不应直接引入 ${name}，顺序在 app.css 声明`);
  }

  // 被声明的文件必须真实存在，否则构建会静默少一层样式。
  for (const specifier of declared) {
    const resolved = specifier === '../index.css'
      ? path.join(process.cwd(), 'src', 'index.css')
      : path.join(process.cwd(), 'src', 'styles', specifier.replace('./', ''));
    assert.ok(fs.existsSync(resolved), `声明的样式文件不存在：${specifier}`);
  }
});

test('模型费用面板的样式只住在它自己的文件里', () => {
  const indexCss = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const panelStyles = readModelCostStyles();
  const component = readSource(
    path.join(process.cwd(), 'src', 'components', 'ModelCostDistributionPanel.tsx'));

  // 组件自己引入样式表：去掉这行 import，面板会带着无样式的 DOM 渲染出来，而单测仍然通过。
  assert.match(component, /import '\.\.\/styles\/modelCostDistribution\.css';/);
  assert.match(panelStyles, /\.model-cost-panel \{/);
  assert.match(panelStyles, /\.model-cache-segment-meter \{/);
  // 断点内的规则也要跟着特性走，否则“这条规则的样式在哪”会一半在这里一半在全局表里。
  assert.match(panelStyles, /@media \(min-width: 601px\) \{[\s\S]*\.model-cost-name \{/);
  assert.match(panelStyles, /@media \(max-width: 600px\) \{[\s\S]*\.model-cost-drilldown-btn \{/);

  // 全局表里只允许剩下触控下限选择器组里的那一个类名：那是跨特性的无障碍不变量，
  // 按类拆开会让「44px 清单」不再集中可审。其余 .model-cost-* / .model-cache-* 一律搬回组件。
  const leftovers = indexCss
    .split('\n')
    .filter((line) => /\.model-(cost|cache)-/.test(line))
    .filter((line) => !/^\.model-cost-row-btn,$/.test(line.trim()));
  assert.deepEqual(leftovers, [], `index.css 里不该再有面板样式：\n${leftovers.join('\n')}`);
});

test('分享弹窗的样式只住在它自己的文件里', () => {
  const indexCss = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const shareStyles = readSource(path.join(process.cwd(), 'src', 'styles', 'shareCardModal.css'));
  const component = readSource(
    path.join(process.cwd(), 'src', 'components', 'ShareCardModal.tsx'));

  assert.match(component, /import '\.\.\/styles\/shareCardModal\.css';/);
  assert.match(shareStyles, /\.share-modal-backdrop \{/);
  assert.match(shareStyles, /\.share-privacy-section \{/);
  // 断点规则跟着特性走：768 改成纵向堆叠，600 收紧预览高度，340 收窄布局说明。
  assert.match(shareStyles, /@media \(max-width: 768px\) \{/);
  assert.match(shareStyles, /@media \(max-width: 600px\) \{/);
  assert.match(shareStyles, /@media \(max-width: 340px\) \{/);

  // 主体规则不能又长回全局样式表（局部命中允许：触控下限与强制色块的选择器组、
  // 以及 Apple 打磨段里的两条圆角覆盖，它们属于跨特性规则）。
  assert.doesNotMatch(indexCss, /\.share-modal-backdrop/);
  assert.doesNotMatch(indexCss, /\.share-privacy-section/);
  assert.doesNotMatch(indexCss, /\.share-layout-copy/);
});

test('报告文档头只有一个实现：两份导出都走 reportDocumentOpen', () => {
  const periodReport = readSource(path.join(process.cwd(), 'src', 'utils', 'periodReportExport.ts'));
  const digest = readSource(path.join(process.cwd(), 'src', 'utils', 'reportExport.ts'));

  for (const [name, source] of [['periodReportExport.ts', periodReport], ['reportExport.ts', digest]]) {
    assert.match(source, /import \{[^}]*\breportDocumentOpen\b[^}]*\} from '\.\/reportHtml';/, `${name} 应引用共享外壳`);
    assert.match(source, /reportDocumentOpen\(\{/, `${name} 应调用共享外壳`);
    // 头部约束（CSP / charset / color-scheme）不得再内联一份：那正是两份导出会各自漂移的地方。
    assert.doesNotMatch(source, /Content-Security-Policy/, `${name} 不应自带 CSP`);
    assert.doesNotMatch(source, /<!DOCTYPE html>/, `${name} 不应自带 doctype`);
  }
});

test('settings status values remain readable across viewport sizes', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const baseStart = css.indexOf('  .settings-value {');
  const phoneStart = css.lastIndexOf('@media (max-width: 600px)');
  assert.ok(baseStart >= 0, 'settings value base rule must remain present');
  assert.ok(phoneStart > baseStart, 'phone override must follow the base settings value rule');
  const baseBlock = css.slice(baseStart, phoneStart);
  const phoneBlock = css.slice(phoneStart);
  assert.match(baseBlock, /\.settings-value \{[\s\S]*?display: -webkit-box;[\s\S]*?overflow-wrap: anywhere;[\s\S]*?-webkit-line-clamp: 2;[\s\S]*?white-space: normal;/);
  assert.match(baseBlock, /\.settings-row-control > \.settings-value,[\s\S]*?flex: 1 1 180px;/);
  assert.match(phoneBlock, /\.settings-value \{[\s\S]*?display: block;[\s\S]*?overflow: visible;[\s\S]*?-webkit-line-clamp: unset;[\s\S]*?white-space: normal;/);
});

test('database coverage values remain readable across viewport sizes', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const baseStart = css.indexOf('  .settings-info-value {');
  const phoneStart = css.lastIndexOf('@media (max-width: 600px)');
  assert.ok(baseStart >= 0, 'settings info value base rule must remain present');
  assert.ok(phoneStart > baseStart, 'phone override must follow the base settings info value rule');
  const baseBlock = css.slice(baseStart, phoneStart);
  const phoneBlock = css.slice(phoneStart);
  assert.match(baseBlock, /\.settings-info-value \{[\s\S]*?display: -webkit-box;[\s\S]*?overflow-wrap: anywhere;[\s\S]*?-webkit-line-clamp: 2;[\s\S]*?white-space: normal;/);
  assert.match(phoneBlock, /\.settings-info-value \{[\s\S]*?display: block;[\s\S]*?overflow: visible;[\s\S]*?-webkit-line-clamp: unset;[\s\S]*?white-space: normal;/);
});

test('quota backend reason codes have localized user-facing copy', () => {
  const source = readQuotaPanelWithDisplay();
  for (const reason of [
    'local_authorization_required',
    'claude_local_authorization_required',
    'claude_statusline_snapshot_missing',
    'claude_statusline_snapshot_invalid',
    'claude_native_authorization_required',
    'claude_native_cli_unavailable',
    'claude_native_timeout',
    'claude_native_usage_unavailable',
    'claude_native_subscription_unavailable',
    'claude_native_response_invalid',
    'claude_codexbar_unavailable',
    'claude_codexbar_timeout',
    'claude_codexbar_response_invalid',
    'reset_elapsed',
    'source_not_found',
    'permission_denied',
    'secure_storage_unavailable',
    'source_schema_unsupported',
    'source_scan_truncated',
    'source_temporarily_unavailable',
    'provider_worker_failed',
    'provider_cache_unavailable',
    'observation_stale',
    'credits_unlimited',
    'admin_key_required',
    'rate_limited',
    'upstream_unavailable',
  ]) {
    assert.match(source, new RegExp(`\\b${reason}:`));
  }
  assert.match(readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts')), /'quota\.reason\.claudeNativeUsageUnavailable': 'Claude Desktop 额度页可能正常/);
  // T10.143f 起这段安卓文案在 ui/foundation/V2Formatters.kt，读整个看板界面源码。
  const android = readAndroidDashboardUi();
  // 文案已进资源（ADR-ARCH-253）：安卓侧只守「这个 reason 落到了专用键」，措辞在 `values*/strings.xml`。
  assert.match(android, /"secure_storage_unavailable" -> QuotaReasonText\.SecureStorage/);
  assert.match(readSource(path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'res', 'values', 'strings.xml')),
    /name="quota_reason_secure_storage">系统安全存储暂时无法读取/);
  assert.doesNotMatch(source, /请先在 Claude 中确认额度页可用/);
});

test('Claude enhanced quota prefers the bounded in-process PTY and keeps the third-party CLI as fallback', () => {
  // 这条契约横跨协调器（命令入口、缓存失效）与 Claude 族模块（PTY 探测、兜底 CLI）。
  // ADR-ARCH-041/098 把后者继续拆成 quota/claude.rs 与 quota/claude_cli.rs，所以这里读整个
  // quota 目录而不是一份清单。
  const backend = readQuotaBackendSources();
  const settings = readQuotaSectionWithCopy();
  assert.match(backend, /capture_claude_cli_usage/);
  assert.match(backend, /native_pty_system/);
  assert.match(backend, /authorize_claude_native_quota/);
  assert.match(backend, /ClaudeProbe/);
  assert.match(backend, /resolve_claude_cli_executables/);
  assert.match(backend, /disableDeepLinkRegistration/);
  assert.match(backend, /retry_candidates/);
  assert.match(backend, /state\.recent\.remove\(app_data_dir\)/);
  assert.match(backend, /resolve_fallback_cli_executables/);
  assert.match(backend, /TOKENLEDGER_FALLBACK_CLI_BIN/);
  assert.match(backend, /CodexBarCLI/);
  assert.match(backend, /capture_fallback_cli_provider_output\(program, app_data_dir, "claude", "auto", timeout\)/);
  assert.match(backend, /CLAUDE_FALLBACK_CLI_MAX_OUTPUT_BYTES/);
  assert.match(backend, /claude_fallback_cli_envelope\(app_data_dir, fetched_at\)/);
  assert.doesNotMatch(backend, /api\/oauth\/usage|Claude Code-credentials/);
  // U-107：实验来源收进「高级」，默认不参与；边界说明仍写明不碰凭据。
  assert.match(
    readSource(path.join(process.cwd(), 'src', 'utils', 'quotaDisplay.ts')),
    /FALLBACK_CLI_NAME = 'CodexBar'/,
  );
  assert.match(settings, /实验来源：内置 \/usage 与 \{cli\}/);
  assert.match(settings, /不读钥匙串、Cookie 或 OAuth Token/);
});

test('Antigravity quota is native-first on every desktop and restricts the third-party CLI to local CLI fallback', () => {
  const backend = readSource(
    path.join(process.cwd(), 'src-tauri', 'src', 'quota', 'antigravity.rs'));
  const settings = readQuotaSectionWithCopy();
  assert.match(backend, /RetrieveUserQuotaSummary/);
  assert.match(backend, /GetUserStatus/);
  assert.match(backend, /GetCommandModelConfigs/);
  assert.match(backend, /127\.0\.0\.1/);
  assert.match(backend, /danger_accept_invalid_certs\(true\)/);
  assert.match(backend, /\.no_proxy\(\)/);
  assert.match(backend, /ManagedAgyProcess/);
  assert.match(backend, /resolve_agy_executables/);
  assert.match(backend, /native_pty_system/);
  assert.match(backend, /capture_fallback_cli_provider_output\([\s\S]+"antigravity",[\s\S]+"cli"/);
  assert.match(backend, /Some\("app" \| "cli" \| "ide" \| "local"\)/);
  assert.doesNotMatch(backend, /api\/oauth|accounts\.google\.com/);
  assert.match(settings, /只请求当前用户 Antigravity App、IDE 或 agy 的 127\.0\.0\.1 本地服务/);
  assert.match(settings, /内置读取失败后才调用 \{cli\} CLI/);
});

test('Windows lock-screen refresh uses a fresh setter file and never reports a rejected update as success', () => {
  const commands = readBackendSources();
  const scheduler = readSource(
    path.join(process.cwd(), 'src-tauri', 'src', 'background_scheduler.rs'));
  const app = [
    readSource(path.join(process.cwd(), 'src', 'App.tsx')),
    readSource(path.join(process.cwd(), 'src', 'hooks', 'useStats.ts')),
  ].join('\n');

  assert.match(commands, /let ls_history = ls_dir\.join\(format!\("lockscreen_\{\}\.png", stamp\)\)/);
  assert.match(commands, /apply_lockscreen_setter\([\s\S]+&ls_history,[\s\S]+wallpaper::set_lockscreen/);
  assert.match(commands, /fs::copy\(current_path, attempted_path\)/);
  assert.match(commands, /setter\(attempted_path\)/);
  assert.match(commands, /return Err\(format!\("Wallpaper target was not applied: \{target\}"\)\)/);
  assert.match(scheduler, /should_refresh_lockscreen\([\s\S]+stats_changed/);
  assert.match(app, /target === 'lockscreen'[\s\S]+res\.lockscreen/);
  assert.match(app, /if \(!applied\) throw new Error/);
});

test('Claude status-line setup uses the current installed executable instead of assuming PATH', () => {
  // 读取动作已移进 `useQuotaClaudeStatusline`（ADR-ARCH-099），界面仍在组件里，
  // 所以读组件 + 额度 hooks 的语义集合。
  const source = readQuotaSectionWithCopy();
  // T10.83 起改用 get_claude_quota_setup：它在可执行路径之外还带回目标设置文件、
  // 接入状态与 CLI 候选，把「照着做了却接不上」变成界面能自己说清的事。
  assert.match(source, /invoke<ClaudeQuotaSetup>\('get_claude_quota_setup'\)/);
  assert.match(source, /claudeStatuslineBlock\.includes\('--claude-statusline'\)/);
  assert.doesNotMatch(source, /<code className="settings-code">tokenledger --claude-statusline<\/code>/);
});

test('focus trap wraps only at dialog boundaries', () => {
  assert.equal(focusWrapTarget('backward', true, false), 'last');
  assert.equal(focusWrapTarget('forward', false, true), 'first');
  assert.equal(focusWrapTarget('forward', true, false), null);
});

test('tooltip text escapes log-controlled HTML before ECharts innerHTML rendering', () => {
  assert.equal(
    escapeHtml('<img src=x onerror="globalThis.pwned=1"> & model'),
    '&lt;img src=x onerror=&quot;globalThis.pwned=1&quot;&gt; &amp; model',
  );
});

test('stats refresh preserves React identity only when visual data is unchanged', () => {
  const base = {
    summary,
    tools: {}, models: {}, trends: [], heatmap: {}, history: [],
    meta: { generatedAt: '2026-06-09T09:59:00+08:00', lastRefreshedAt: 'first' },
  };
  assert.equal(sameStatsSnapshot(base, {
    ...base,
    meta: { generatedAt: '2026-06-09T10:01:00+08:00', lastRefreshedAt: 'second' },
  }), false, 'generatedAt can advance the insight cutoff across an hour or day boundary');
  assert.equal(sameStatsSnapshot(base, {
    ...base,
    meta: { ...base.meta, lastRefreshedAt: 'second' },
  }), true, 'lastRefreshedAt alone is not visual data');
  assert.equal(sameStatsSnapshot(base, { ...base, summary: { ...summary, totalTokens: 2 } }), false);
  assert.equal(sameStatsSnapshot(base, {
    ...base,
    meta: { generatedAt: base.meta.generatedAt, contractVersion: 2, capabilities: { entityDashboard: true } },
  }), false);
  assert.equal(sameStatsSnapshot(base, {
    ...base,
    comparison: { window: { kind: 'dayOverDay' }, current: {}, previous: {}, delta: {} },
  }), false);
});

test('derived trend average reports a zero baseline as new without infinity', () => {
  const analysis = deriveTrendComparison(comparisonFixture([10, 20], [0, 0]));
  assert.deepEqual(analysis.average, {
    unit: 'hour',
    bucketCount: 2,
    current: 15,
    previous: 0,
    absolute: 15,
    percent: null,
    direction: 'new',
  });
  assert.equal(analysis.peak, null, 'a zero-only baseline must not invent a peak position');

  const bothEmpty = deriveTrendComparison(comparisonFixture([0], [0]));
  assert.equal(bothEmpty.average?.direction, 'flat');
  assert.equal(bothEmpty.average?.percent, null);
});

test('derived trend insights fail closed for empty or mismatched series', () => {
  assert.deepEqual(
    deriveTrendComparison(comparisonFixture([], [])),
    { average: null, peak: null },
  );
  assert.deepEqual(
    deriveTrendComparison(comparisonFixture([10, 20], [10])),
    { average: null, peak: null },
  );
});

test('derived daily average uses the same aligned bucket count', () => {
  const analysis = deriveTrendComparison(comparisonFixture([100, 200], [50, 100], 'day'));
  assert.deepEqual(analysis.average, {
    unit: 'day',
    bucketCount: 2,
    current: 150,
    previous: 75,
    absolute: 75,
    percent: 100,
    direction: 'up',
  });
  assert.equal(describeTrendPeakShift(analysis.peak, 'day'), '峰值位置保持在周期第2日');
});

test('peak shift summary is deterministic for earlier, later, and aligned peaks', () => {
  const cases = [
    {
      current: [0, 20, 0],
      previous: [0, 0, 30],
      movement: 'earlier',
      offsetBuckets: -1,
      summary: '峰值从02:00提前到01:00',
    },
    {
      current: [0, 0, 30],
      previous: [0, 20, 0],
      movement: 'later',
      offsetBuckets: 1,
      summary: '峰值从01:00延后到02:00',
    },
    {
      current: [0, 30, 0],
      previous: [0, 20, 0],
      movement: 'same',
      offsetBuckets: 0,
      summary: '峰值时段保持在01:00',
    },
  ];

  for (const expected of cases) {
    const analysis = deriveTrendComparison(comparisonFixture(expected.current, expected.previous));
    assert.equal(analysis.peak?.movement, expected.movement);
    assert.equal(analysis.peak?.offsetBuckets, expected.offsetBuckets);
    assert.equal(describeTrendPeakShift(analysis.peak, 'hour'), expected.summary);
  }

  const tiedCurrentPeak = deriveTrendComparison(comparisonFixture([20, 20, 0], [0, 0, 30]));
  assert.equal(tiedCurrentPeak.peak?.current.index, 0, 'equal maxima keep the earliest bucket');
  assert.equal(describeTrendPeakShift(tiedCurrentPeak.peak, 'hour'), '峰值从02:00提前到00:00');
});

test('lock-screen controls are exposed only for Windows user agents', () => {
  assert.equal(showsWindowsLockscreenControls('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), true);
  assert.equal(showsWindowsLockscreenControls('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), false);
  assert.equal(showsWindowsLockscreenControls('Mozilla/5.0 (X11; Linux x86_64)'), false);
  assert.equal(showsWindowsLockscreenControls(''), false);
});

test('macOS dynamic background controls track only Apple platform user agents', () => {
  assert.equal(isMacPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), true);
  assert.equal(isMacPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'), true);
  assert.equal(isMacPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), false);
  assert.equal(isMacPlatform('Mozilla/5.0 (X11; Linux x86_64)'), false);
  assert.equal(isMacPlatform(''), false);
  // The dynamic-background affordance is a thin alias over the platform check
  // so the two stay symmetric with showsWindowsLockscreenControls.
  assert.equal(
    showsMacDynamicBackgroundControls('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'),
    true,
  );
  assert.equal(showsMacDynamicBackgroundControls('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), false);
});

test('blank window surface routes the first left mousedown only to drag', () => {
  withFakeElement(() => {
    const surface = new FakeElement({ tagName: 'header' });
    const blankTarget = new FakeElement({ parent: surface });

    assert.deepEqual(
      eligibleWindowActions(windowGestureEvent(surface, blankTarget)),
      { drag: true, maximize: false },
    );
  });
});

test('second mousedown cannot drag and a double-click routes only to maximize', () => {
  withFakeElement(() => {
    const surface = new FakeElement({ tagName: 'aside' });
    const blankTarget = new FakeElement({ parent: surface });

    assert.deepEqual(
      eligibleWindowActions(windowGestureEvent(surface, blankTarget, { detail: 2 })),
      { drag: false, maximize: true },
    );
  });
});

test('shared handlers emit exactly one native action for each eligible gesture', async () => {
  await withMockedWindow(async (commands) => {
    const surface = new FakeElement({ tagName: 'header' });
    const blankTarget = new FakeElement({ parent: surface });
    const firstMouseDown = handledWindowGestureEvent(surface, blankTarget);
    const secondMouseDown = handledWindowGestureEvent(surface, blankTarget, { detail: 2 });
    const doubleClick = handledWindowGestureEvent(surface, blankTarget, { detail: 2 });

    await handleWindowDragMouseDown(firstMouseDown);
    assert.deepEqual(commands, ['plugin:window|start_dragging']);
    assert.equal(firstMouseDown.preventDefaultCalls, 1);

    await handleWindowDragMouseDown(secondMouseDown);
    assert.deepEqual(commands, ['plugin:window|start_dragging']);
    assert.equal(secondMouseDown.preventDefaultCalls, 0);

    await handleWindowDragDoubleClick(doubleClick);
    assert.deepEqual(commands, [
      'plugin:window|start_dragging',
      'plugin:window|toggle_maximize',
    ]);
    assert.equal(doubleClick.preventDefaultCalls, 1);
  });
});

test('interactive and explicitly blocked descendants reject all window gestures', () => {
  withFakeElement(() => {
    const surface = new FakeElement({ tagName: 'header' });
    const dragBlock = new FakeElement({ parent: surface, dragBlock: true });
    const cases = [
      ['button', new FakeElement({ tagName: 'button', parent: surface })],
      ['input', new FakeElement({ tagName: 'input', parent: surface })],
      ['data-window-drag-block descendant', new FakeElement({ parent: dragBlock })],
    ];

    for (const [label, target] of cases) {
      assert.deepEqual(
        eligibleWindowActions(windowGestureEvent(surface, target)),
        { drag: false, maximize: false },
        `${label} must not initiate a drag`,
      );
      assert.deepEqual(
        eligibleWindowActions(windowGestureEvent(surface, target, { detail: 2 })),
        { drag: false, maximize: false },
        `${label} must not toggle maximize`,
      );
    }
  });
});

test('external targets, non-left buttons, and prevented events reject window gestures', () => {
  withFakeElement(() => {
    const surface = new FakeElement({ tagName: 'header' });
    const internalTarget = new FakeElement({ parent: surface });
    const externalTarget = new FakeElement();
    const cases = [
      ['external target', windowGestureEvent(surface, externalTarget)],
      ['non-left button', windowGestureEvent(surface, internalTarget, { button: 2 })],
      ['default prevented', windowGestureEvent(surface, internalTarget, { defaultPrevented: true })],
    ];

    for (const [label, event] of cases) {
      assert.equal(isWindowGesture(event, 1), false, `${label} must not initiate a drag`);
      assert.equal(
        isWindowGesture({ ...event, detail: 2 }, 2),
        false,
        `${label} must not toggle maximize`,
      );
    }
  });
});

test('chart bundle budget accepts bounded core and renderer chunks', () => {
  const result = evaluateChartBundle([
    { file: 'charts-hash.js', bytes: 358_050, gzipBytes: 123_060 },
    { file: 'chart-renderer-hash.js', bytes: 175_900, gzipBytes: 58_380 },
  ]);

  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.aggregate, { bytes: 533_950, gzipBytes: 181_440 });
});

test('chart bundle budget rejects the previous monolithic chunk shape', () => {
  const result = evaluateChartBundle([
    { file: 'charts-legacy.js', bytes: 569_885, gzipBytes: 194_806 },
  ]);

  assert.ok(result.violations.some((message) => message.includes('chart-renderer must match exactly one')));
  assert.ok(result.violations.some((message) => message.includes('charts raw size')));
  assert.ok(result.violations.some((message) => message.includes('chart aggregate raw size')));
});

test('chart bundle budget caps aggregate size even when individual chunks pass', () => {
  const result = evaluateChartBundle([
    { file: 'charts-hash.js', bytes: 380_000, gzipBytes: 130_000 },
    { file: 'chart-renderer-hash.js', bytes: 188_000, gzipBytes: 62_000 },
  ]);

  assert.equal(result.violations.length, 1);
  assert.match(result.violations[0], /chart aggregate raw size/);
});

test('commit policy accepts Chinese subjects and rejects English-only history', () => {
  assert.equal(validateCommitSubject('界面：统一主题与额度仪表盘（T6.1）').valid, true);
  assert.equal(validateCommitSubject('提升总览和请求明细的文字可读性').valid, true);
  assert.equal(validateCommitSubject('merge: visual polish').valid, false);
  assert.equal(validateCommitSubject('fix: improve overview and request text readability (#224)').valid, false);
  assert.equal(validateCommitSubject('').valid, false);
});

test('local build archives only current artifacts and requires configured Android packaging', () => {
  const packageJson = JSON.parse(
    readSource(path.join(process.cwd(), 'package.json')),
  );
  const buildScript = readSource(
    path.join(process.cwd(), 'scripts', 'build-all-local.sh'));
  const buildLauncher = readSource(
    path.join(process.cwd(), 'scripts', 'run-build-all-local.mjs'));
  const gradleLauncher = readSource(
    path.join(process.cwd(), 'scripts', 'run-android-gradle.mjs'));

  assert.match(buildScript, /npm run build/);
  assert.doesNotMatch(buildScript, /npm run tauri build/);
  assert.doesNotMatch(buildScript, /npm run check(?:\s|$)/);
  assert.match(buildScript, /git status --porcelain --untracked-files=normal/);
  assert.match(buildScript, /cargo test --manifest-path src-tauri\/Cargo\.toml/);
  assert.match(buildScript, /cargo clippy --manifest-path src-tauri\/Cargo\.toml/);
  assert.match(buildScript, /:app:packageConfiguredDebug/);
  assert.match(buildScript, /rm -f -- "\$ANDROID_APK"/);
  assert.match(buildScript, /INCOMPLETE\.txt/);
  assert.match(buildScript, /RUN_DIR="\$RELEASE_DIR\/local-builds\/\$BUILD_ID"/);
  assert.match(buildScript, /sourceCommit=/);
  assert.doesNotMatch(buildScript, /for file in "\$RELEASE_DIR"\/\*/);
  assert.equal(packageJson.scripts['build:local'], 'node scripts/run-build-all-local.mjs');
  assert.match(buildLauncher, /Git\\\\bin\\\\bash\.exe/);
  assert.doesNotMatch(buildLauncher, /spawnSync\(['"]bash['"]/);
  assert.match(gradleLauncher, /shell: process\.platform === 'win32'/);
});

test('macOS local signed install preserves rollback and verifies the installed binary', () => {
  const script = readSource(
    path.join(process.cwd(), 'scripts', 'build-macos-local-signed.sh'));

  assert.doesNotMatch(script, /rm -rf \/Applications\/tokenledger\.app/);
  assert.match(script, /BACKUP_PATH="\$BACKUP_DIR\/TokenLedger-pre-install-\$\(date \+%Y%m%d-%H%M%S\)\.app"/);
  assert.match(script, /mv "\$INSTALL_TARGET" "\$BACKUP_PATH"/);
  assert.match(script, /codesign --verify --deep --strict --verbose=2 "\$INSTALL_TARGET"/);
  assert.match(script, /INSTALLED_SHA=/);
  assert.match(script, /BUILT_SHA=/);
  assert.match(script, /if \[\[ "\$INSTALLED_SHA" != "\$BUILT_SHA" \]\]/);
});

test('theme state resolves one shared effective palette and cycles deterministically', () => {
  assert.equal(resolveEffectiveTheme('auto', true), 'light');
  assert.equal(resolveEffectiveTheme('auto', false), 'dark');
  assert.equal(resolveEffectiveTheme('light', false), 'light');
  assert.deepEqual(
    ['auto', 'light', 'dark', 'auto'],
    ['auto', nextThemeMode('auto'), nextThemeMode('light'), nextThemeMode('dark')],
  );
});

test('theme sync ignores incomplete browser-side Tauri markers before importing native APIs', () => {
  const source = readSource(path.join(process.cwd(), 'src', 'hooks', 'useTheme.ts'));
  assert.match(source, /const internals = \(window as Window &/);
  assert.match(source, /if \(!internals\?\.metadata\?\.currentWindow\?\.label\) return;/);
  assert.match(source, /import\('@tauri-apps\/api\/window'\)/);
});

test('cloud comparison refuses to present an empty previous window as verified zero', () => {
  const comparison = {
    previous: { summary: { totalRequests: 0, totalTokens: 0 } },
  };
  assert.equal(isCloudComparisonBaselineUnverified('cloud', comparison), true);
  assert.equal(isCloudComparisonBaselineUnverified('local', comparison), false);
  comparison.previous.summary.totalRequests = 1;
  assert.equal(isCloudComparisonBaselineUnverified('cloud', comparison), false);
});

test('cache reuse needs a proven read/write split and keeps writes out', () => {
  const reuse = (fields) => provenCacheReuse({ inputTokens: 200, outputTokens: 50, totalCost: 1.2, ...fields });
  assert.equal(reuse({ cachedTokens: 800, cacheReadTokens: 800, cacheWriteTokens: 0 }), 0.8);
  assert.equal(reuse({ cachedTokens: 1300, cacheReadTokens: 800, cacheWriteTokens: 500 }), 0.8);
  assert.equal(reuse({ cachedTokens: 500, cacheReadTokens: 0, cacheWriteTokens: 500 }), 0);
  assert.equal(reuse({ cachedTokens: 1300 }), null);
  assert.equal(reuse({ cachedTokens: 1300, cacheReadTokens: 800, cacheWriteTokens: 400 }), null);
  assert.equal(reuse({ inputTokens: 0, cachedTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }), null);
});

test('year heatmap wires onSelectDate drilldown to active day cells', () => {
  let selectedDate = null;
  const currentYear = new Date().getFullYear();
  const sampleDate = `${currentYear}-01-15`;
  const heatmapData = { [sampleDate]: 5000 };

  const markup = YearHeatmap({
    heatmap: heatmapData,
    // 钉住「今天」：否则每年 1 月 1 日到 14 日样例还是未来日期，不会出现下钻按钮。
    today: `${currentYear}-06-30`,
    onSelectDate: (date) => { selectedDate = date; },
  });

  const jsonText = JSON.stringify(markup);
  assert.match(jsonText, new RegExp(sampleDate));
  assert.match(jsonText, /点击查看当日明细/);
  assert.match(jsonText, /role":"group"/);
  assert.doesNotMatch(jsonText, /role":"img"/);
  assert.match(jsonText, /role":"button/);
  assert.match(jsonText, /tabIndex":0/);
});

test('year heatmap date buttons keep a visible keyboard focus ring', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.heatmap-cell\[role="button"\]:focus-visible\s*\{[\s\S]*outline:\s*2px solid var\(--color-primary-focus\);/);
  assert.match(css, /\.heatmap-cell\[role="button"\]:focus-visible\s*\{[\s\S]*outline-offset:\s*1px;/);
  const phoneBlock = css.slice(css.lastIndexOf('@media (max-width: 600px)'));
  assert.match(phoneBlock, /\.year-heatmap \{[\s\S]*grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\);[\s\S]*row-gap:\s*12px;/);
});

test('visual digest report export generates valid self-contained HTML with escaped data', () => {
  const sampleStats = {
    summary: {
      totalTokens: 150000,
      inputTokens: 50000,
      outputTokens: 100000,
      cachedTokens: 80000,
      totalCost: 3.45,
      totalRequests: 25,
      avgTokensPerReq: 6000,
      cacheSavedUsd: 7.20,
    },
    tools: [
      { name: 'Claude <Code>', input: 30000, output: 60000, cached: 50000 },
      { name: 'Codex "Agent"', input: 20000, output: 40000, cached: 30000 },
    ],
    models: [
      { name: 'claude-3-5-sonnet', input: 50000, output: 100000, cached: 80000, cost: 3.45 },
    ],
    trends: [],
    heatmap: {},
    meta: { stale: true },
  };

  const html = generateVisualDigestHtml({
    stats: sampleStats,
    range: 'month',
    scope: 'local',
    appVersion: '1.2.71',
    generatedAt: '2026-08-16 12:00:00',
  });

  assert.match(html, /<!DOCTYPE html>/);
  assert.match(html, /TokenLedger 消耗分析简报/);
  assert.match(html, /Claude &lt;Code&gt;/);
  assert.match(html, /Codex &quot;Agent&quot;/);
  assert.doesNotMatch(html, /Claude <Code>/);
  assert.match(html, /claude-3-5-sonnet/);
  assert.match(html, /≈\$3\.45/);
  assert.match(html, /缓存口径/);
  assert.match(html, /合计 80\.0K · 未拆分/);
  assert.doesNotMatch(html, />缓存命中</);
  assert.match(html, /数据状态：缓存快照（可能不是最新）/);
  // T10.253：没有可信读写拆分/净节省契约时保持不可得，旧毛值不能冒充净值。
  assert.match(html, /缓存净节省不可得/);
  assert.doesNotMatch(html, /缓存(?:净|读取)节省 ≈\$7\.20/);
  assert.match(html, /来源未提供读写拆分，不显示流向、缓存复用率或缓存净节省/);
  assert.doesNotMatch(html, /节省估算|节省金额/);
  // 单文件离线简报仍提供打印样式，但不依赖按钮脚本、远端资源或内联事件。
  assert.match(html, /@media print/);
  assert.match(html, /print-color-adjust: exact/);
  assert.match(html, /Content-Security-Policy[^>]+default-src 'none'/);
  assert.doesNotMatch(html, /<script\b|<link\b|\bonclick\s*=|window\.print\(|https?:\/\//i);
});

test('visual digest normalizes production Record shapes and ranks by effective tokens', () => {
  const sampleStats = {
    summary: {
      totalTokens: 300000,
      inputTokens: 200000,
      outputTokens: 100000,
      cachedTokens: 60000,
      cacheReadTokens: 48000,
      cacheWriteTokens: 12000,
      cacheSavedUsd: 4.0,
      totalCost: 9.9,
      totalRequests: 40,
      avgTokensPerReq: 7500,
    },
    tools: {
      codex: { name: 'codex', input: 80000, output: 40000, cached: 30000, total: 150000, cost: 4, requests: 20 },
      claude: { name: 'claude', input: 120000, output: 60000, cached: 30000, total: 210000, cost: 5.9, requests: 20 },
    },
    models: {
      'gpt-x': { name: 'gpt-x', total: 150000, requests: 20, input: 80000, output: 40000, cached: 30000, cost: 4 },
      'sonnet-y': { name: 'sonnet-y', total: 210000, requests: 20, input: 120000, output: 60000, cached: 30000, cost: 5.9 },
    },
    trends: [],
    heatmap: {},
  };

  const html = generateVisualDigestHtml({
    stats: sampleStats,
    range: 'week',
    scope: 'local',
    appVersion: '1.2.74',
    generatedAt: '2026-08-30 10:00:00',
  });

  // Record (the real StatsData shape) must render ranked rows, not the empty
  // state — the old array-only check left both tables empty in the shipped app.
  assert.doesNotMatch(html, /暂无工具消耗记录/);
  assert.doesNotMatch(html, /暂无模型消耗记录/);
  assert.ok(anchorIndex(html, 'claude') < anchorIndex(html, 'codex'), 'tools ranked by effective tokens');
  assert.ok(anchorIndex(html, 'sonnet-y') < anchorIndex(html, 'gpt-x'), 'models ranked by effective tokens');
  assert.match(html, /命中读 48\.0K · 写 12\.0K/);
  assert.match(html, /缓存观察/);
  assert.doesNotMatch(html, /缓存能效评估：/);
});

test('visual digest drops the reuse rate when the cache split cannot be proven', () => {
  const sampleStats = {
    summary: {
      totalTokens: 300000,
      inputTokens: 200000,
      outputTokens: 100000,
      cachedTokens: 60000,
      totalCost: 9.9,
      totalRequests: 40,
      avgTokensPerReq: 7500,
    },
    tools: {},
    models: {},
    trends: [],
    heatmap: {},
  };

  const html = generateVisualDigestHtml({
    stats: sampleStats,
    range: 'week',
    scope: 'local',
    appVersion: '1.2.74',
    generatedAt: '2026-08-30 10:00:00',
  });

  // Without an explicit read/write split the reuse KPI must read 来源未提供读写拆分
  // rather than claiming a percentage built from the combined total.
  assert.match(html, /来源未提供读写拆分，无法给出缓存复用率/);
  assert.doesNotMatch(html, /Prompt 缓存复用率<\/div>\s*<div class="kpi-value"[^>]*>\d+/);
});

test('visual digest includes rhythm and spike rows from the shared insight rules', () => {
  const baseSummary = {
    totalTokens: 1405000, inputTokens: 700000, outputTokens: 705000,
    cachedTokens: 0, totalCost: 1, totalRequests: 5, avgTokensPerReq: 281000,
  };
  const html = generateVisualDigestHtml({
    stats: {
      summary: baseSummary,
      tools: {},
      models: {},
      heatmap: {},
      trends: [
        { date: '2026-06-01', codex: 100000 },
        { date: '2026-06-02', codex: 110000 },
        { date: '2026-06-03', codex: 90000 },
        { date: '2026-06-04', codex: 105000 },
        { date: '2026-06-05', codex: 1000000 },
      ],
      meta: {
        generatedAt: '2026-06-06T10:00:00Z',
        range: 'month',
        timezone: 'UTC',
        query: { range: 'month', timezone: 'UTC' },
      },
    },
    range: 'month', scope: 'local', appVersion: '1.2.74', generatedAt: '2026-08-30 10:00:00',
  });
  assert.match(html, /时段节奏与突增/);
  assert.match(html, /星期节奏（日均）/);
  // T10.159（审计 Q4）：6/1–6/5 每个星期几最多 1 个完整日，不按星期取日均，只写原因。
  assert.match(html, /已完成 5 天，每个星期几都不足 2 天，暂不按星期聚合/);
  assert.doesNotMatch(html, /日均消耗峰值在/);
  assert.match(html, /检出 1 个突增时段：2026-06-05 1\.00M（9\.5×）/);
});

test('visual digest distinguishes missing trends from known zero without inventing rhythm', () => {
  const stats = {
    summary: { totalTokens: 60, inputTokens: 40, outputTokens: 20, cachedTokens: 0, totalCost: 1, totalRequests: 3, avgTokensPerReq: 20 },
    tools: {}, models: {}, trends: [], heatmap: { '2026-06-01': 60 },
    meta: { generatedAt: '2026-06-30T10:00:00Z', timezone: 'UTC' },
  };
  const options = { stats, range: 'month', scope: 'local', appVersion: 'test' };
  const missing = generateVisualDigestHtml(options);
  assert.match(missing, /趋势明细未提供，无法生成星期节奏/);
  assert.doesNotMatch(missing, /本期暂无消耗|日均消耗峰值在|检出 \d+ 个突增|均未出现超过阈值/);
  const zero = generateVisualDigestHtml({ ...options, stats: { ...stats,
    summary: { totalTokens: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, totalCost: 0, totalRequests: 0, avgTokensPerReq: 0 }, heatmap: {},
  } });
  assert.match(zero, /本期暂无消耗，色阶留空/);
  assert.doesNotMatch(zero, /趋势明细未提供|日均消耗峰值在/);
});

test('visual digest omits the insight section when buckets carry no time semantics', () => {
  const html = generateVisualDigestHtml({
    stats: {
      summary: {
        totalTokens: 40, inputTokens: 20, outputTokens: 20, cachedTokens: 0,
        totalCost: 1, totalRequests: 4, avgTokensPerReq: 10,
      },
      tools: {}, models: {}, heatmap: {},
      trends: [
        { date: '3月', codex: 1 }, { date: '4月', codex: 2 },
        { date: '5月', codex: 3 }, { date: '6月', codex: 4 },
      ],
    },
    range: 'year', scope: 'local', appVersion: '1.2.74', generatedAt: '2026-08-30 10:00:00',
  });
  assert.doesNotMatch(html, /时段节奏与突增/);
});

test('visual digest report tolerates models missing optional cost and token fields', () => {
  const sampleStats = {
    summary: {
      totalTokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedTokens: 0,
      totalCost: 0,
      totalRequests: 0,
      avgTokensPerReq: 0,
    },
    tools: [],
    models: [
      { name: 'opaque-model', input: undefined, output: undefined, cached: undefined, cost: undefined },
    ],
    trends: [],
    heatmap: {},
  };

  assert.doesNotThrow(() => generateVisualDigestHtml({
    stats: sampleStats,
    range: 'week',
    scope: 'local',
    appVersion: '1.2.71',
  }));
  const html = generateVisualDigestHtml({
    stats: sampleStats,
    range: 'week',
    scope: 'local',
    appVersion: '1.2.71',
  });
  assert.match(html, /opaque-model/);
  assert.match(html, /opaque-model[\s\S]*<td class="num cost-cell">不可得<\/td>/);
  assert.doesNotMatch(html, /<th class="num">估算节省<\/th>/);
});

test('visual digest download reports browser export failure instead of claiming success', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: () => { throw new Error('blob api unavailable'); },
  });
  try {
    assert.equal(downloadVisualDigest({
      stats: {
        summary: {
          totalTokens: 0,
          inputTokens: 0,
          outputTokens: 0,
          cachedTokens: 0,
          totalCost: 0,
          totalRequests: 0,
          avgTokensPerReq: 0,
        },
        tools: [],
        models: [],
        trends: [],
        heatmap: {},
      },
      range: 'week',
      scope: 'local',
      appVersion: '1.2.72',
    }), false);
  } finally {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: originalCreateObjectURL,
    });
  }
});

test('range display names use calendar-window semantics without rolling-day labels', () => {
  assert.equal(rangeDisplayName('today'), '今日');
  assert.equal(rangeDisplayName('week'), '本周');
  assert.equal(rangeDisplayName('month'), '本月');
  assert.equal(rangeDisplayName('year'), '本年度');
  assert.equal(rangeDisplayName('all'), '全部历史');
  assert.equal(rangeDisplayName('custom'), '自定义区间');
  assert.equal(rangeDisplayName('custom', { start: '2026-08-01', end: '2026-08-31' }), '8月1日—8月31日');
});

test('share card renderer exposes five stable 1080×1920 layout contracts', () => {
  const layoutKeys = ['scorecard', 'journal', 'achievement', 'receipt', 'signal'];
  assert.deepEqual(Object.keys(SHARE_LAYOUTS), layoutKeys);
  assert.equal(SHARE_CARD_WIDTH, 1080);
  assert.equal(SHARE_CARD_HEIGHT, 1920);
  for (const key of layoutKeys) {
    const layout = SHARE_LAYOUTS[key];
    assert.ok(layout, `Layout ${key} should exist`);
    // 版式名与简介走词表（模块级建 `t()` 表会把语言冻住，见 ADR-ARCH-145），所以从访问器取。
    const text = shareLayoutText(key);
    assert.equal(typeof text.name, 'string');
    assert.ok(text.name.length > 0);
    assert.equal(typeof text.description, 'string');
    assert.ok(text.description.length > 0);
    assert.match(layout.accent, /^#[0-9a-f]{6}$/i);
  }
});

test('share modal uses only defined dual-theme surface tokens', () => {
  const tokens = readSource(path.join(process.cwd(), 'src', 'styles', 'tokens.css'));
  const source = readSource(path.join(process.cwd(), 'src', 'components', 'ShareCardModal.tsx'));
  // 分享弹窗的样式已整体迁到组件自己的样式表（ADR-ARCH-016），不再从 index.css 切片。
  const shareStyles = readSource(path.join(process.cwd(), 'src', 'styles', 'shareCardModal.css'));
  const darkTokens = themeTokenBlock(tokens, 'dark');
  const lightTokens = themeTokenBlock(tokens, 'light');
  assert.doesNotMatch(shareStyles, /var\(--color-surface(?:-[\w-]+)?\s*[,)]/);
  assert.doesNotMatch(shareStyles, /var\(--color-bg\s*[,)]/);
  for (const token of [
    '--color-bg-panel',
    '--color-bg-elevated',
    '--color-bg-elevated-2',
    '--color-bg-inset',
    '--color-bg-hover-mid',
  ]) {
    assert.match(shareStyles, new RegExp(`var\\(${token}\\)`));
    assert.match(darkTokens, new RegExp(`${token}:`));
    assert.match(lightTokens, new RegExp(`${token}:`));
  }
  // 文案归 i18n（ADR-ARCH-115/116）：断言用的是哪条键，而不是键里的中文。
  assert.match(source, /<footer className="share-modal-footer">[\s\S]*shareCard\.action\.copy[\s\S]*shareCard\.action\.save/);
  // T10.163 复核修复 P2-3：披露摘要文案改为覆盖三个导出动作（图片与 HTML
  // 简报），「导出 HTML 简报」按钮也关联上同一条摘要，不再只在 title 里
  // 提金额——读屏、键盘和触屏用户都要能看到这句披露，不只是鼠标悬停可见。
  assert.match(source, /id="share-privacy-export-summary"[\s\S]*shareCard\.footer\.hidden/);
  // T10.154 D54、D56：开关叫「隐藏费用」；关闭时按布局写这张图实际画了哪些费用，不再笼统写「会包含金额」。
  assert.match(source, /<strong id=\{[^}]*\}-\$\{place\}-label`\}>\{t\('shareCard\.privacy\.hideCosts'\)\}<\/strong>/);
  // 披露摘要要覆盖三个导出动作（图片与 HTML 简报），三条键缺一不可；
  // 顺序在实现里是 html → included/excluded 嵌套，所以不按顺序断言。
  const costFacts = tailFrom(source, 'shareCardCostFacts(layout,');
  for (const key of ['shareCard.costFacts.html', 'shareCard.costFacts.included', 'shareCard.costFacts.excluded']) {
    assert.ok(costFacts.includes(key), `披露摘要缺少 ${key}`);
  }
  assert.doesNotMatch(source, /隐藏金额|会包含金额|金额已隐藏/);
  assert.equal((source.match(/aria-describedby="share-privacy-export-summary"/g) || []).length, 3);
  assert.match(source, /<button ref=\{closeButtonRef\}[^>]*type="button"[^>]*aria-label=\{t\('shareCard\.close'\)\}/);
  assert.match(source, /role="dialog"[\s\S]*aria-busy=\{exporting \|\| undefined\}/);
  assert.match(source, /role="radio"[\s\S]*disabled=\{exporting\}/);
  assert.match(source, /<Switch[\s\S]*disabled=\{exporting\}/);
  assert.match(source, /share-preview-retry[\s\S]*disabled=\{exporting\}/);
  assert.match(shareStyles, /\.share-modal-footer\s*\{[\s\S]*border-top:\s*1px solid var\(--color-border-subtle\);/);
  assert.match(shareStyles, /\.share-export-privacy\s*\{[\s\S]*color: var\(--color-text-secondary\);/);
  assert.match(shareStyles, /\.share-export-privacy\.is-exposed\s*\{[\s\S]*color: var\(--color-warning\);/);
  assert.match(shareStyles, /\.share-modal-body\s*\{[\s\S]*flex:\s*1 1 auto;/);
  assert.match(shareStyles, /\.share-modal-preview-stage\s*\{[\s\S]*height:\s*100%;/);
  assert.match(shareStyles, /\.share-modal-canvas-preview\s*\{[\s\S]*max-height:\s*100%;/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'index.css')), /@media \(max-width: 600px\)\s*\{[\s\S]*\.header-controls > \.share-card-toggle\s*\{[\s\S]*position:\s*sticky;[\s\S]*inset-inline-end:\s*44px;[\s\S]*margin-inline-end:\s*44px;/);
  assert.match(readSource(path.join(process.cwd(), 'src', 'index.css')), /@media \(max-width: 600px\)\s*\{[\s\S]*\.header-controls > \.segmented:first-child button\s*\{[\s\S]*padding-inline:\s*4px;/);
  assert.match(shareStyles, /\.share-privacy-mobile\s*\{[\s\S]*display:\s*none;/);
  assert.match(shareStyles, /@media \(max-width: 600px\)\s*\{[\s\S]*\.share-modal-preview-wrapper\s*\{[\s\S]*min-height:\s*190px;/);
  assert.match(shareStyles, /@media \(max-width: 600px\)\s*\{[\s\S]*\.share-privacy-section\s*\{[\s\S]*display:\s*none;[\s\S]*\.share-privacy-mobile\s*\{[\s\S]*display:\s*block;[\s\S]*\.share-privacy-toggle-footer\s*\{[\s\S]*min-block-size:\s*44px;/);
  assert.match(shareStyles, /@media \(max-width: 340px\)\s*\{[\s\S]*\.share-layout-copy small\s*\{[\s\S]*-webkit-line-clamp:\s*2;/);
});

test('share modal actions flex-wrap stays unconditional so it leaves no breakpoint gap with index.css (复核修复 R2-4)', () => {
  // 复核修复 R2-4：这条规则最初包在 `@media (min-width: 769px)` 里，和
  // index.css 的 `@media (max-width: 768px)` 之间留了 (768, 769) 这段开区间
  // CSS px 的缝隙——缝隙内 `.share-modal-actions` 退回未加宽度限制的默认
  // row + nowrap，P1-1 页脚挤压会原样复现（例如系统缩放让物理像素换算出
  // 768.x 这样的宽度）。回归守卫：规则必须是顶层无条件规则（不缩进、不包在
  // 任何媒体查询里），且 index.css 里的 column 断点仍然是 768px——两者同时
  // 成立时中间才不会再出现缝隙。
  const shareStyles = readSource(path.join(process.cwd(), 'src', 'styles', 'shareCardModal.css'));
  // 无条件规则：`flex-wrap` 写进顶层 `.share-modal-actions`，不包在任何媒体查询里。
  const actionsStart = shareStyles.indexOf('.share-modal-actions {');
  const actionsRule = shareStyles.slice(actionsStart, shareStyles.indexOf('}', actionsStart));
  assert.match(actionsRule, /flex-wrap:\s*wrap;/);
  assert.doesNotMatch(shareStyles, /@media[^{]*\{[^}]*\.share-modal-actions[^}]*flex-wrap/);
  // 纵向堆叠的断点必须是 768px：两条查询之间不留 (768, 769) 的开区间。
  assert.match(shareStyles, /@media \(max-width: 768px\)\s*\{[\s\S]*?\.share-modal-actions\s*\{[\s\S]*?flex-direction:\s*column;/);
});

function themeTokenBlock(tokens, theme) {
  const marker = theme === 'dark' ? ':root,' : ':root[data-theme="light"]';
  const start = tokens.indexOf(marker);
  assert.notEqual(start, -1, `Missing ${theme} theme token block`);
  const open = tokens.indexOf('{', start);
  const close = tokens.indexOf('\n}', open);
  assert.ok(open >= 0 && close >= 0, `Malformed ${theme} theme token block`);
  // Product defaults now live in @theme; unlayered theme overrides win.
  // Keep the override first because opaqueToken resolves the first declaration.
  const defaults = tokens.match(/@theme\s*\{([\s\S]*?)\n\}/);
  assert.ok(defaults, 'Missing Tailwind theme defaults');
  return `${tokens.slice(open + 1, close)}\n${defaults[1]}`;
}

function opaqueToken(block, name) {
  const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `Missing opaque token ${name}`);
  return match[1];
}

function relativeLuminance(hex) {
  const channels = hex.slice(1).match(/../g).map((channel) => Number.parseInt(channel, 16) / 255);
  const linear = channels.map((channel) => (
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  ));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05)
    / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
}

test('dark and light theme common text colors meet 4.5:1 contrast on panels', () => {
  const tokens = readSource(path.join(process.cwd(), 'src', 'styles', 'tokens.css'));
  const foregrounds = [
    '--color-text-primary',
    '--color-text-secondary',
    '--color-text-tertiary',
    '--color-primary',
    '--color-success',
    '--color-warning',
    '--color-danger',
    '--color-info',
  ];

  for (const theme of ['dark', 'light']) {
    const block = themeTokenBlock(tokens, theme);
    const background = opaqueToken(block, '--color-bg-panel');
    for (const foregroundName of foregrounds) {
      const ratio = contrastRatio(opaqueToken(block, foregroundName), background);
      assert.ok(ratio >= 4.5, `${theme} ${foregroundName} on ${background}: ${ratio.toFixed(2)}:1`);
    }
  }
});

test('global focus-visible and reduced-motion safeguards remain present', () => {
  const styles = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const reducedMotionMarker = '@media (prefers-reduced-motion: reduce)';
  const reducedMotion = styles.indexOf(reducedMotionMarker);
  assert.ok(reducedMotion > styles.lastIndexOf('@media (forced-colors: active)'), '减弱动效的总规则要放在 index.css 最后');
  assert.equal(styles.lastIndexOf(reducedMotionMarker), reducedMotion, '减弱动效的总规则只留一份');
  const rule = styles.slice(reducedMotion);
  assert.match(rule, /\*,\s*\*::before,\s*\*::after,\s*\*::backdrop \{/);
  assert.match(rule, /transition-duration:\s*1ms !important;/);
  assert.match(rule, /transition-delay:\s*0ms !important;/);
  assert.match(rule, /animation-duration:\s*1ms !important;/);
  assert.match(rule, /animation-delay:\s*0ms !important;/);
  assert.match(rule, /animation-iteration-count:\s*1 !important;/);
  // 「等多久才说还在等」不是动效：减弱时照样等，不然每次快速读取、每存一项设置都会闪一下。
  assert.match(rule, /\.tl-late,[^{}]*\{\s*animation-delay:\s*var\(--motion-hover\) !important;/);
  assert.match(rule, /\.tl-held\[data-held\],[^{}]*:disabled[^{}]*\{\s*transition-delay:\s*var\(--motion-hover\) !important;/);
  assert.match(styles, /:where\(button, select, input, textarea, a\):focus-visible/);
  assert.match(styles, /outline:\s*2px solid var\(--color-primary\)/);
});

// 动效只有一套语言：时长与曲线只在 tokens.css 定义，别处只引用。这组检查读全部样式表与组件源码，
// 所以新写一个 `160ms`、一条 `cubic-bezier` 或一段私有关键帧都会在这里失败。
const MOTION_LITERAL_EXCEPTIONS = [
  // 路由舞台的数据包：行程时长由 RoutingStage.tsx 按跳数算出并写成内联样式，曲线与安卓舞台一致，不是界面状态过渡。
  { file: 'src/features/gateway/routingStage.css', declaration: 'animation-timing-function: cubic-bezier(0.45, 0, 0.3, 1)' },
  { file: 'src/features/gateway/routingStage.css', keyframes: 'rs-packet' },
  { file: 'src/features/gateway/routingStage.css', keyframes: 'rs-packet-bounce' },
];
const MOTION_TOKENS_FILE = 'src/styles/tokens.css';
const MOTION_KEYFRAMES_FILE = 'src/styles/motion.css';

/** 仓库相对路径 → 源码；CSS 去掉注释。 */
function motionSources(pattern) {
  const root = process.cwd();
  return fs.readdirSync(path.join(root, 'src'), { recursive: true, encoding: 'utf8' })
    .map(name => `src/${name.replaceAll(path.sep, '/')}`)
    .filter(name => pattern.test(name) && !/\.test\.tsx?$/u.test(name))
    .sort()
    .map((file) => {
      const source = readSource(path.join(root, file));
      return { file, source: file.endsWith('.css') ? source.replace(/\/\*[\s\S]*?\*\//gu, '') : source };
    });
}

/** 从 `header` 命中处起，返回整段花括号块。 */
function cssBlocks(source, header) {
  return [...source.matchAll(header)].map((match) => {
    let depth = 0;
    let end = source.indexOf('{', match.index);
    do {
      if (source[end] === '{') depth += 1;
      else if (source[end] === '}') depth -= 1;
      end += 1;
    } while (depth > 0 && end < source.length);
    return { name: match[1], text: source.slice(match.index, end) };
  });
}

function motionDeclarations(source) {
  return [...source.matchAll(/(?<![\w-])((?:transition|animation)(?:-[a-z-]+)?)\s*:\s*([^;{}]+)/gu)]
    .map(([, property, value]) => ({ property, value: value.trim().replace(/\s+/gu, ' ') }));
}

test('动效时长与曲线只来自 tokens.css，没有字面值、别名或兜底值', () => {
  const tokens = motionSources(/tokens\.css$/u)[0].source;
  const defined = new Set([...tokens.matchAll(/(--(?:motion|ease)-[\w-]+)\s*:/gu)].map(match => match[1]));
  const usedTokens = new Set();
  const offenders = [];
  const literal = /(?<![\w.-])\d*\.?\d+m?s\b|cubic-bezier\(|steps\(|(?<![\w-])(?:ease(?:-in|-out|-in-out)?|all)(?![\w-])/u;
  for (const { file, source } of motionSources(/\.(?:css|tsx?)$/u)) {
    for (const [, name, fallback] of source.matchAll(/var\(\s*(--(?:motion|ease)-[\w-]+)\s*(,)?/gu)) {
      usedTokens.add(name);
      if (!defined.has(name)) offenders.push(`${file}: 未定义的 ${name}`);
      if (fallback) offenders.push(`${file}: ${name} 带了兜底字面值`);
    }
    if (!file.endsWith('.css')) continue;
    // 总规则里的 1ms / 0ms 就是「关掉」，不是一档时长。
    let checked = source;
    if (file === 'src/index.css') {
      for (const block of cssBlocks(source, /@media \(prefers-reduced-motion: reduce\)/gu)) checked = checked.replace(block.text, '');
    }
    for (const { property, value } of motionDeclarations(checked)) {
      // `visibility 0s linear …` 是离散属性的切换时刻，不是可见的时长。
      if (!literal.test(value.replace(/\bvisibility 0s linear(?: 0s)?/gu, ''))) continue;
      const declaration = `${property}: ${value}`;
      if (MOTION_LITERAL_EXCEPTIONS.some(entry => entry.file === file && entry.declaration === declaration)) continue;
      offenders.push(`${file}: ${declaration}`);
    }
    if (file !== MOTION_TOKENS_FILE) {
      for (const [declaration] of source.matchAll(/--[\w-]+\s*:\s*[^;{}]*(?:cubic-bezier\(|(?<![\w.-])\d*\.?\d+m?s\b)[^;{}]*/gu)) offenders.push(`${file}: ${declaration}`);
    }
  }
  assert.deepEqual(offenders, [], '改用 tokens.css 的 --motion-* / --ease-*；确有理由的字面值写进 MOTION_LITERAL_EXCEPTIONS');
  assert.deepEqual([...defined].filter(name => !usedTokens.has(name)), [], '没有人用的动效令牌要删掉');
});

const MOTION_CLASS_RULES = [
  [/(?<![\w-])(?:duration|delay)-(?:\d+|\[(?!var\(--motion-)[^\]]+\])(?![\w-])/gu, '删掉它（默认时长就是 --motion-pop），或写 duration-[var(--motion-*)] / delay-[var(--motion-*)]'],
  [/(?<![\w-])(?:ease-(?:in|out|in-out|linear|\[(?!var\(--ease-)[^\]]+\])|transition-all)(?![\w-])/gu, '曲线写 ease-[var(--ease-*)]；transition-all 换成具体属性，如 transition-colors'],
  [/(?:(?<![\w-])animate-\[|\[(?:transition|animation)[a-z-]*:)[^\]]*?(?:\d+m?s(?![a-z])|cubic-bezier\(|(?<![a-z-])ease(?:-in|-out|-in-out)?(?![a-z-]))[^\]]*\]/gu,
    '在样式表里写一个类，时长与曲线用 var(--motion-*) / var(--ease-*)，关键帧放 motion.css'],
];
const MOTION_SCRIPT_RULES = [
  [/cubic-bezier\([^)]*\)/gu, '样式里用 var(--ease-*)'],
  // 三元与模板字符串里的取值也算，所以一直看到语句结束。
  [/\b(?:transition|animation)[A-Za-z]*\s*[:=](?!=)[^;]{0,200}?(?:(?<![\w.-])\d*\.?\d+m?s\b|(?<![\w-])ease(?:-in|-out|-in-out)?(?![\w-]))/gu,
    '内联样式用 var(--motion-*) / var(--ease-*)'],
  [/\b(?:transition|animation)(?:Duration|Delay|DurationUpdate)\s*:[^,;}]*?(?<![\w.-])[\d.]+/gu, '画布与图表用 src/utils/motion.ts 的 MOTION_*，内联样式用 var(--motion-*)'],
];

/** 源码里写死的时长与曲线，每条带「该改成什么」。样式表只看 @apply，其余声明由上面那条测试看。 */
function motionLiterals(source, isCss) {
  const code = isCss
    ? [...source.matchAll(/@apply[^;}]*/gu)].map(([text]) => text).join('\n')
    : source.replace(/\/\*[\s\S]*?\*\/|(?<=^|\s)\/\/.*$/gmu, '');
  return [...MOTION_CLASS_RULES, ...(isCss ? [] : MOTION_SCRIPT_RULES)]
    .flatMap(([pattern, use]) => [...code.matchAll(pattern)].map(([text]) => `${text.trim().replace(/\s+/gu, ' ')} → ${use}`));
}

test('组件源码与 @apply 不写字面时长与曲线', () => {
  // 画布与 rAF 读不到 CSS 令牌，它们的毫秒数集中在 src/utils/motion.ts 的 MOTION_*。
  assert.deepEqual(motionSources(/\.(?:css|tsx?)$/u)
    .flatMap(({ file, source }) => motionLiterals(source, file.endsWith('.css')).map((text) => `${file}: ${text}`)), []);
});

test('动效判据自测：各种写法都拦得住，令牌、注释与无关的词不误报', () => {
  for (const source of [
    "className=\"animate-[x_200ms_linear]\"",
    "className={busy ? 'hover:[transition:opacity_160ms]' : ''}",
    'className={`card duration-150 ${tone}`}',
    "className='data-[open]:delay-75!'",
    'className="ease-in-out"',
    'className="transition-all"',
    "style={{ transition: fast ? 'opacity 90ms' : 'none' }}",
    'el.style.transition = `opacity ${ms}ms ease-out`;',
    'el.style.transition = `transform ${fast ? "90ms" : "120ms"}`;',
    'const option = { animationDuration: fast ? 90 : 200 };',
    "const curve = 'cubic-bezier(0, 0, 1, 1)';",
  ]) assert.ok(motionLiterals(source, false).length > 0, `没拦住：${source}`);
  for (const source of [
    'className="transition-colors duration-[var(--motion-hover)] ease-[var(--ease-out-quart)] animate-spin"',
    'className="[transition:opacity_var(--motion-hover)_var(--ease-out-quart)]"',
    "el.style.transition = 'transform var(--motion-indicator) var(--ease-out-expo)'; const label = '5s';",
    'const option = { animationDuration: MOTION_CHART_ENTER_MS, animation: !reduceMotion };',
    "run(); // 旧写法 transition: 'opacity 160ms'",
    "const url = 'https://example.com/a'; /* duration-150 */",
  ]) assert.deepEqual(motionLiterals(source, false), [], `误报：${source}`);
  assert.equal(motionLiterals('.a { @apply px-2 duration-150; }', true).length, 1);
  assert.deepEqual(motionLiterals('.a { @apply px-2 transition-colors; }', true), []);

  assert.deepEqual(keyframeTimings('tl-a var(--motion-pop) var(--ease-out-quart)'), keyframeTimings('tl-a var(--motion-pop) var(--ease-out-quart) calc(var(--motion-stagger) * 2) forwards'));
  assert.notDeepEqual(keyframeTimings('tl-a var(--motion-pop) var(--ease-out-quart)'), keyframeTimings('tl-a var(--motion-hover) var(--ease-out-quart)'));
  assert.deepEqual(keyframeTimings('tl-a var(--motion-pop) linear, tl-b 1s').map(({ name }) => name), ['tl-a', 'tl-b']);
});

/** `animation` 简写里每个关键帧的时长与曲线。延迟、填充方式与次数各处可以不同，不算进去。 */
function keyframeTimings(value) {
  return value.split(/,(?![^(]*\))/u).map((part) => {
    const [name, ...rest] = part.trim().split(/\s+(?![^(]*\))/u);
    const duration = rest.find((token) => /^(?:var\(--motion-|calc\(|[\d.]+m?s$)/u.test(token));
    const curve = rest.find((token) => /^(?:var\(--ease-|linear$|ease|cubic-bezier\(|steps\()/u.test(token));
    return { name, timing: [duration, curve].filter(Boolean).join(' ') };
  });
}

test('关键帧集中在 motion.css，同一个关键帧只配一种时长与曲线', () => {
  const sheets = motionSources(/\.css$/u);
  const definitions = new Map();
  for (const { file, source } of sheets) {
    for (const { name } of cssBlocks(source, /@keyframes ([\w-]+)/gu)) {
      assert.ok(!definitions.has(name), `关键帧 ${name} 定义了两次：${definitions.get(name)} 与 ${file}；留 ${MOTION_KEYFRAMES_FILE} 里那一份`);
      definitions.set(name, file);
      const exempt = MOTION_LITERAL_EXCEPTIONS.some(entry => entry.file === file && entry.keyframes === name);
      assert.ok(file === MOTION_KEYFRAMES_FILE || exempt, `关键帧 ${name} 写在 ${file}，应放进 ${MOTION_KEYFRAMES_FILE}`);
    }
  }
  const timings = new Map();
  for (const { file, source } of sheets) {
    const declarations = motionDeclarations(source);
    for (const [, name, value] of source.matchAll(/--(animate-[\w-]+)\s*:\s*([^;{}]+)/gu)) declarations.push({ property: name, value: value.trim() });
    for (const { property, value } of declarations) {
      if (!/^anima(?:tion|tion-name|te-[\w-]+)$/u.test(property) || value.startsWith('none')) continue;
      for (const { name, timing } of keyframeTimings(value)) {
        if (name === 'spin') continue; // 由框架主题提供
        assert.ok(definitions.has(name), `${file} 用了没有定义的关键帧 ${name}；在 ${MOTION_KEYFRAMES_FILE} 里定义，或改用那里已有的`);
        const known = timings.get(name) ?? new Map();
        timings.set(name, timing ? known.set(timing, file) : known);
      }
    }
  }
  assert.deepEqual([...definitions.keys()].filter(name => !timings.has(name)), [], '没有人用的关键帧要删掉');
  assert.deepEqual([...timings].filter(([, values]) => values.size > 1).map(([name, values]) => `${name}: ${[...values].map(([timing, file]) => `${timing}（${file}）`).join(' | ')}`), [],
    '同一个关键帧要用同一种时长与曲线：改成一致，或另起一个关键帧');
});

test('减弱动效由总规则统一处理，组件不各写一份', () => {
  const offenders = motionSources(/\.css$/u).flatMap(({ file, source }) => (file === 'src/index.css' ? [] : cssBlocks(source, /@media \(prefers-reduced-motion:\s*reduce\)/gu)
    .filter(({ text }) => motionDeclarations(text).length > 0)
    .map(({ text }) => `${file}: ${text.replace(/\s+/gu, ' ')}`)));
  assert.deepEqual(offenders, [], '删掉这一段：src/index.css 最后的总规则已经把所有过渡与动画关掉');
});

test('一个读数一条横条走同一个 Meter，不靠改宽度', () => {
  // 几段拼成一条的只能改宽度，不算；拆分面板那一条还没换过来。
  const segmented = ['src/components/CacheFlowPanel.tsx', 'src/components/MetricsGrid.tsx', 'src/components/usage/UsageSplitPanel.tsx', 'src/features/gateway/RequestLogPage.tsx'];
  const offenders = motionSources(/\.tsx$/u)
    .filter(({ file, source }) => !segmented.includes(file) && /style=\{\{ width: `[^`]*%` \}\}/u.test(source))
    .map(({ file }) => file);
  assert.deepEqual(offenders, [], '横条用 src/components/Meter.tsx：改宽度每一帧都要重新排版，换读数时还会一帧跳过去');
  // 高对比配色里轨道与填充的底色令牌是同一个系统色，轨道要另画，否则每一条看上去都是满的。
  const [forced] = cssBlocks(readSource(path.join(process.cwd(), 'src', 'styles', 'motion.css')), /@media \(forced-colors: active\)/gu);
  assert.match(forced.text, /\.tl-meter \{\s*outline: 1px solid CanvasText;\s*background: Canvas;/);
});

test('带前缀的写法放在标准写法前面', () => {
  // 反过来写，压缩后只剩带前缀的那一条：开发时看到的，Windows 的正式版里没有。
  const offenders = motionSources(/\.css$/u).flatMap(({ file, source }) => [...source.matchAll(/(?<![\w-])([a-z-]+):[^;{}]*;\s*-(?:webkit|moz)-\1:/gu)]
    .map((match) => `${file}: ${match[1]}`));
  assert.deepEqual(offenders, [], '把 -webkit- 那一条挪到标准写法前面');
});

test('控件被锁住时光标和变淡一起等：两份清单逐项对齐，只有光标按离散属性过渡', () => {
  const motion = readSource(path.join(process.cwd(), 'src', 'styles', 'motion.css'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const [, list] = motion.match(/--tl-control-motion:([^;]+);/u) ?? [];
  const properties = list?.split(/,(?![^(]*\))/u).map((item) => item.trim().split(/\s+/u)[0]);
  assert.equal(properties?.at(-1), 'cursor');
  const [, behaviors] = css.match(/transition: var\(--tl-control-motion\);\s*transition-behavior: ([^;]+);/u) ?? [];
  assert.deepEqual(behaviors?.split(', '), properties.map((property) => (property === 'cursor' ? 'allow-discrete' : 'normal')),
    '写在一起会让认不出 allow-discrete 的浏览器把整条过渡丢掉，所以分开写；少一项光标就不等了');
});

test('盖住整个窗口的遮罩只在 macOS 上模糊', () => {
  const blurred = motionSources(/\.css$/u).flatMap(({ file, source }) => cssBlocks(source, /\.(?:modal-overlay|share-modal-backdrop) \{/gu)
    .flatMap(({ text }) => [...text.matchAll(/([a-z-]*backdrop-filter):\s*blur\(/gu)].map((match) => `${file}: ${match[1]}`)));
  assert.deepEqual(blurred, ['src/index.css: -webkit-backdrop-filter', 'src/styles/shareCardModal.css: -webkit-backdrop-filter'],
    '不要补标准写法：Windows 上整窗的模糊每一帧都要重算，没有硬件加速时弹窗里的图表只剩三分之一的帧');
});

test('system high-contrast mode keeps surfaces, states, inputs and focus visible', () => {
  const styles = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const tokens = readSource(path.join(process.cwd(), 'src', 'styles', 'tokens.css'));
  assert.match(tokens, /@media \(forced-colors: active\)/);
  assert.match(tokens, /--color-bg-panel:\s*Canvas;/);
  assert.match(tokens, /--color-text-primary:\s*CanvasText;/);
  assert.match(tokens, /--color-primary:\s*Highlight;/);
  assert.match(tokens, /--color-text-on-primary:\s*HighlightText;/);
  assert.match(styles, /@media \(forced-colors: active\)/);
  assert.match(styles, /forced-color-adjust:\s*auto;/);
  assert.match(styles, /:where\(input, select, textarea\)[\s\S]*background:\s*Field;/);
  assert.match(styles, /:where\(button:disabled, input:disabled, select:disabled, textarea:disabled\)[\s\S]*opacity:\s*1;/);
  assert.match(styles, /\.settings-nav-link\[aria-current='true'\][\s\S]*background:\s*Highlight !important;/);
  assert.match(styles, /:where\(button, select, input, textarea, a\):focus-visible,[\s\S]*outline:\s*2px solid Highlight !important;/);
  // T10.181：MarkText 在所有 Chromium 强制配色里都是黑色，黑底高对比下警示与危险的文字、图标、边框会整片消失。
  const forcedTokens = tailFrom(tokens, '@media (forced-colors: active)');
  assert.doesNotMatch(forcedTokens, /:\s*MarkText;/, 'forced-colors tokens must not map a foreground to MarkText');
  assert.match(forcedTokens, /--color-warning:\s*CanvasText;/);
  assert.match(forcedTokens, /--color-text-danger:\s*CanvasText;/);
  // T10.181：价格导入按钮在强制色彩下是有可见边框的普通按钮，而不是边框与填充同为 Highlight 的色块；
  // 云端横幅里的「立即同步」原本无边框、字色映射成 CanvasText 后与正文无从区分，同一写法（R-46 P3-1）。
  const finalForced = styles.slice(styles.lastIndexOf('@media (forced-colors: active)'));
  assert.match(finalForced, /\.price-import-button,\s*\.data-coverage-banner button \{\s*background: ButtonFace;\s*color: ButtonText;\s*border: 1px solid ButtonText;/);
  // 装饰标记使用 Canvas 底、CanvasText 图形；侧栏与分享品牌的 currentColor 也必须落到系统前景色。
  assert.match(finalForced, /\.panel-icon\.tone-primary,\s*\.badge-subtle \{\s*background: Canvas;\s*color: CanvasText;\s*\}/);
  // 分享图标的强制色规则随它的样式表迁到组件侧（与其他分享规则相邻），
  // 否则会被组件里更晚加载的无层级规则盖住。
  assert.match(
    readSource(path.join(process.cwd(), 'src', 'styles', 'shareCardModal.css')),
    /@media \(forced-colors: active\) \{\s*\.share-modal-icon \{\s*background: Canvas;\s*color: CanvasText;\s*\}/,
  );
});

// T10.75：门禁真实性。这几条守的是「门禁必须真的度量了什么」，而不是某段代码
// 的写法——它们存在的原因是仓库曾经同时拥有一个恒真的自评分门禁，和五处不抑制
// 任何东西的 eslint-disable 注释。
test('前端 lint 门禁真实生效且拒绝空转的 eslint-disable', () => {
  const pkg = JSON.parse(readSource(path.join(process.cwd(), 'package.json')));
  const config = readSource(path.join(process.cwd(), 'eslint.config.js'));

  // 未抑制任何错误的 disable 必须让门禁失败，否则它又会退化成装饰性注释。
  assert.match(pkg.scripts.lint, /--report-unused-disable-directives/);
  assert.match(pkg.scripts.lint, /--max-warnings 0/);

  // 这两条规则是本门禁存在的全部理由（T10.60 的明细筛选死交互）；降级成 warn
  // 或删掉，等于把那次事故的防线重新拆掉。
  assert.match(config, /'react-hooks\/rules-of-hooks':\s*'error'/);
  assert.match(config, /'react-hooks\/exhaustive-deps':\s*'error'/);
});

test('明细页筛选变化必须触发重新拉取，且抑制依赖规则时写明理由', () => {
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  const logsEffect = between(app, 'const cloudDetailsCapable =', "if (activeTab === 'settings' && !prices.pricesDirty)");

  // T10.60 的用户可感知回归：筛选器显示「已选 1 项」，表格纹丝不动。根因是
  // detailFilters 不在依赖数组里。这条断言比 ESLint 更强——该 effect 因为
  // loadDetails 会随 stats 刷新而换身份（会重置用户分页位置）必须抑制规则，
  // 抑制之后就只剩这条契约在守筛选身份。
  assert.match(logsEffect, /void usageDetails\.loadDetails\(\);/);
  assert.match(logsEffect, /usageDetails\.detailFilters,/);
  assert.match(logsEffect, /statsHook\.dataScope,[\s\S]*statsHook\.range,[\s\S]*statsHook\.deviceFilter,/);

  // 抑制必须指名具体规则；裸 eslint-disable 会连同未来的新错误一起吞掉。
  for (const directive of app.match(/\/\/ eslint-disable(?:-next)?-line[^\n]*/gu) ?? []) {
    assert.match(directive, /eslint-disable(?:-next)?-line\s+[a-z@][\w@/-]+/u, `裸 disable：${directive}`);
  }
});

// T10.76：桌面侧诚实度。这三条守的是「界面不能在自己不知道的时候假装知道」。
test('设置目录把「读取失败」与「读取中」区分开', () => {
  const navigation = readSource(path.join(process.cwd(), 'src', 'utils', 'settingsNavigation.ts'));
  const tab = readSource(path.join(process.cwd(), 'src', 'components', 'SettingsTab.tsx'));
  // dbInfo 为 null 原本同时表示「正在读」和「读失败了」，失败后徽章会永远停在
  // 「读取中」——面板里已经显示了错误，目录却在骗人。
  assert.match(navigation, /dbInfoError: string;/);
  assert.match(navigation, /if \(state\.dbInfoError\) return \{ label: t\('settingsNav\.status\.readFailed'\), tone: ["']attention["'] \};/);
  assert.match(tab, /dbInfoError: props\.dataHelp\.dbInfoError,/);
});

test('额度面板说明冷启动空窗，而不是留一片空白', () => {
  const panel = readSource(path.join(process.cwd(), 'src', 'components', 'QuotaPanel.tsx'));
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  // T10.71 移除了启动时的额度同步（避免开机即弹钥匙串），首次后台读取由 5 分钟
  // 周期接手。在此之前面板什么都不显示，用户无法区分「还没读」和「没有来源」。
  assert.match(panel, /providers\.length === 0 && !error/);
  assert.match(panel, /quota-panel-cold-start/);
  // 文案在界面文案表里（中英两份），面板只引用键。
  const copy = readSource(path.join(process.cwd(), 'src', 'i18n', 'zh.ts'));
  assert.match(panel, /t\('empty\.quota\.description'\)/);
  assert.match(copy, /'empty\.quota\.description': '[^']*启动约 5 分钟后进行[^']*还没授权任何来源时/);
  assert.match(copy, /'empty\.quota\.action': '去设置授权'/);
  assert.match(css, /\.quota-panel-cold-start \{/);
});

test('钥匙串闸门清除失败必须向上暴露，而不是静默吞掉', () => {
  // 原语住在 crate::private_app_data（ADR-ARCH-040 从 quota/mod.rs 搬出）。
  const quota = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'private_app_data.rs'));
  const commands = readBackendSources();
  // 删除这个标记是「停止再向系统要钥匙串」状态的唯一出口。删除失败却继续往下走，
  // 界面表现就是「点了重试，什么都没发生」，而闸门继续生效。
  assert.match(quota, /pub\(crate\) fn remove_private_app_data_file_checked\(\s*app_data_dir: &Path,\s*file_name: &str,\s*\) -> Result<\(\), String>/);
  assert.match(commands, /const KEYRING_GATE_CLEAR_FAILED: crate::language::Text =/);
  assert.match(commands, /remove_private_app_data_file_checked\([\s\S]{0,160}?CLOUD_SESSION_KEYRING_FAILURE_FILE,[\s\S]{0,80}?\.map_err\(\|error\| \{\s*msg!\(\s*"\{KEYRING_GATE_CLEAR_FAILED\}（\{error\}）",[^)]*\)"\s*\)\s*\}\)\?;/);
  assert.doesNotMatch(
    commands,
    /crate::quota::remove_private_app_data_file\(\s*app\.app_data_dir\(\),\s*CLOUD_SESSION_KEYRING_FAILURE_FILE,/,
  );
});

test('图表包体报告暴露余量，而不是让 0.46% 和 30% 打印同一行通过信息', async () => {
  const { BUNDLE_HEADROOM_WARNING_RATIO, formatHeadroom, headroom, tightHeadroomGroups } =
    await import('../scripts/bundle-budget.mjs');

  assert.deepEqual(headroom(562_390, 565_000), { remainingBytes: 2_610, ratio: 2_610 / 565_000 });
  assert.match(formatHeadroom(562_390, 565_000), /余量 2\.61 kB \/ 0\.46%/u);

  // 判定不变：超限才失败。这里只要求「余量吃紧」能被点名，否则撞线要等到下一个
  // 人加图表特性时才被发现。
  const tight = tightHeadroomGroups(
    {
      groups: {
        charts: { bytes: 385_990, gzipBytes: 133_480, maxBytes: 400_000, maxGzipBytes: 140_000 },
      },
      aggregate: { bytes: 562_390, gzipBytes: 191_970 },
    },
    BUNDLE_HEADROOM_WARNING_RATIO,
  );
  assert.deepEqual(tight, ['charts raw', 'charts gzip', 'aggregate raw', 'aggregate gzip']);

  const roomy = tightHeadroomGroups(
    {
      groups: { charts: { bytes: 100_000, gzipBytes: 30_000, maxBytes: 400_000, maxGzipBytes: 140_000 } },
      aggregate: { bytes: 100_000, gzipBytes: 30_000 },
    },
    BUNDLE_HEADROOM_WARNING_RATIO,
  );
  assert.deepEqual(roomy, []);

  const reporter = readSource(path.join(process.cwd(), 'scripts', 'check-bundle-budget.mjs'));
  assert.match(reporter, /tightHeadroomGroups\(result\)/);
  assert.match(reporter, /不要顺手调高阈值/);
});

// T10.79 / ADR-ARCH-232：Android 视觉系统。设计验证页删除后（c1af21f），
// 字阶与摆件环境屏两条规则直接钉在 Compose 源码上，不依赖已删原型。
test('Compose 主看板字阶保持 8 个 role 与 11sp 下限，Typography 15 槽填满且全仓不留裸 sp', () => {
  const androidMobileRoot = path.join(
    process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile',
  );
  const theme = readSource(path.join(androidMobileRoot, 'LedgerTheme.kt'));

  const ledgerFont = between(theme, 'internal object LedgerFont', 'internal object AmbientFont');
  const composeRoles = Object.fromEntries(
    [...ledgerFont.matchAll(/val (\w+): TextUnit = (\d+)\.sp/gu)].map(([, role, sp]) => [role, Number(sp)]),
  );
  assert.deepEqual(
    composeRoles,
    {
      caption: 11,
      label: 12,
      body: 14,
      subtitle: 16,
      title: 20,
      headline: 24,
      displaySmall: 32,
      display: 40,
    },
    'Compose 的 LedgerFont 8 档字阶或取值被改动了',
  );
  assert.equal(Math.min(...Object.values(composeRoles)), 11, 'caption 之外出现了更小的档位，11sp 下限被绕开了');

  const activity = readSource(path.join(androidMobileRoot, 'MainActivity.kt'));
  assert.doesNotMatch(activity, /\bTypography\(/u, 'MainActivity.kt 又自建了一套 Typography，主题应只在 LedgerMaterialTheme.kt');

  const materialTheme = readSource(path.join(androidMobileRoot, 'ui', 'foundation', 'LedgerMaterialTheme.kt'));
  const typography = between(materialTheme, 'val LedgerTypography: Typography = Typography(', '\n)');
  const slots = Object.fromEntries(
    [...typography.matchAll(/^ {4}(\w+) = (.+?),?$/gmu)].map(([, slot, value]) => [slot, value]),
  );
  assert.deepEqual(
    Object.keys(slots).sort(),
    ['bodyLarge', 'bodyMedium', 'bodySmall', 'displayLarge', 'displayMedium', 'displaySmall', 'headlineLarge',
      'headlineMedium', 'headlineSmall', 'labelLarge', 'labelMedium', 'labelSmall', 'titleLarge', 'titleMedium', 'titleSmall'],
    'Typography 15 个槽位没填满',
  );

  const ledgerType = between(theme, 'internal object LedgerType', '\n}');
  const typeStyles = new Set(
    [...ledgerType.matchAll(/val (\w+): TextStyle = ledgerTextStyle\(fontSize = LedgerFont\.\w+,/gu)].map(([, name]) => name),
  );
  assert.equal((ledgerType.match(/val \w+: TextStyle = /gu) ?? []).length, typeStyles.size, 'LedgerType 有样式的字号没有经 LedgerFont');
  assert.doesNotMatch(ledgerType, /fontSize = \d/u, 'LedgerType 里出现了裸 sp 字号');

  for (const [slot, value] of Object.entries(slots)) {
    const style = /^LedgerType\.(\w+)$/u.exec(value)?.[1];
    if (style) {
      assert.ok(typeStyles.has(style), `Typography.${slot} 引用的 LedgerType.${style} 不存在`);
    } else {
      assert.match(value, /^TextStyle\([^)]*\bfontSize = LedgerFont\.\w+[^)]*\)$/u, `Typography.${slot} 既不是 LedgerType 样式，字号也没经 LedgerFont：${value}`);
    }
  }
  assert.doesNotMatch(typography, /fontSize = \d/u, 'Typography 里出现了裸 sp 字号');

  // 整个 Android main 源集不得再出现绕开 LedgerFont / AmbientFont 的裸数字 fontSize。
  const bareFontOffenders = [];
  function walkKt(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkKt(full);
      else if (entry.name.endsWith('.kt')) {
        const src = withoutComments(readSource(full));
        if (/\bfontSize\s*=\s*\d/u.test(src)) bareFontOffenders.push(path.relative(androidMobileRoot, full));
      }
    }
  }
  walkKt(androidMobileRoot);
  assert.deepEqual(bareFontOffenders, [], `Android Compose 源码出现裸数字 fontSize：${bareFontOffenders.join('、')}`);
});

test('Compose 摆件环境屏不暴露表单、开关或常规按钮控件', () => {
  const ambientDir = path.join(
    process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile', 'ui', 'ambient',
  );
  const forbiddenControls = /\b(?:Button|OutlinedButton|TextButton|FilledTonalButton|ElevatedButton|IconButton|Switch|Checkbox|RadioButton|Slider|TextField|OutlinedTextField)\s*\(/u;
  const controlOffenders = [];
  const unexpectedClickables = [];

  for (const name of fs.readdirSync(ambientDir).filter((file) => file.endsWith('.kt')).sort()) {
    const src = withoutComments(readSource(path.join(ambientDir, name)));
    if (forbiddenControls.test(src)) controlOffenders.push(name);
    if (/\.clickable\s*\(/u.test(src)) {
      if (name === 'V2AmbientQuotaWall.kt') {
        // 额度墙整面轻点用于切换环形图/条形图视图，必须带显式 Role.Button 与读屏说明。
        assert.match(src, /\.clickable\(\s*role = Role\.Button,\s*onClickLabel =/u);
        assert.match(src, /stateDescription =/u);
      } else {
        unexpectedClickables.push(name);
      }
    }
  }
  assert.deepEqual(controlOffenders, [], `摆件环境屏出现了常规表单/按钮控件：${controlOffenders.join('、')}`);
  assert.deepEqual(unexpectedClickables, [], `摆件环境屏出现了未登记的 clickable 交互：${unexpectedClickables.join('、')}`);
});

test('Compose 侧不把等宽字体套在含中文的文本上，图标尺寸只有两档', () => {
  const androidUi = readAndroidDashboardUi();
  const theme = readSource(path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile', 'LedgerTheme.kt'));

  assert.match(theme, /internal const val TABULAR_NUMERALS = "tnum"/u);

  // T10.143f 拆文件后逐个文件扫（一次 Text() 调用不会跨文件），报出的行号才对得上。
  const offenders = [];
  for (const file of androidDashboardUiFiles()) {
    const lines = readSource(file).split(/\r?\n/u);
    lines.forEach((line, index) => {
      if (!/fontFamily = (?:FontFamily\.Monospace|mono)\b/u.test(line)) return;
      const window = lines.slice(Math.max(0, index - 10), index + 3).join('\n');
      const literals = window.match(/"[^"]*"/gu) ?? [];
      if (literals.some((item) => /[\u4e00-\u9fff]/u.test(item))) offenders.push(`${path.basename(file)}:${index + 1}`);
    });
  }
  assert.deepEqual(offenders, [], `这些行把等宽字体套在了含中文的文本上：${offenders.join('、')}`);

  // 图标尺寸此前是 16/18/19/20/22/24 六个值在管两个角色。
  // 拆分后档位常量移到 ui/foundation，跨文件引用使它们从 private 变成 internal。
  // T10.177（T10.173 §3.5）：三档由 14 / 18 / 22 改为 16 / 20 / 24，值只写在 LedgerTokens.kt 的 LedgerSize，
  // V2_ICON_* 是它的别名——档位仍是三个，各自只有一个值。
  assert.match(androidUi, /(?:private|internal) val V2_ICON_TEXT = LedgerSize\.iconText$/mu);
  assert.match(androidUi, /(?:private|internal) val V2_ICON_INLINE = LedgerSize\.iconInline$/mu);
  assert.match(androidUi, /(?:private|internal) val V2_ICON_ACTION = LedgerSize\.iconAction$/mu);
  assert.match(androidUi, /val iconText: Dp = 16\.dp$/mu);
  assert.match(androidUi, /val iconInline: Dp = 20\.dp$/mu);
  assert.match(androidUi, /val iconAction: Dp = 24\.dp$/mu);
  const rawIconSizes = androidUi.match(/modifier = Modifier\.size\(\d+(?:\.\d+)?\.dp\)/gu) ?? [];
  assert.deepEqual(rawIconSizes, [], `图标写死了尺寸，应改用 V2_ICON_* 档位：${rawIconSizes.join('、')}`);
});

test('Compose 主看板的动效走统一时长，并且墨水屏与系统关动画时退化成 0', () => {
  const theme = readSource(path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile', 'LedgerTheme.kt'));
  const androidUi = readAndroidDashboardUi();

  for (const token of ['FAST_MILLIS', 'STANDARD_MILLIS', 'EMPHASIZED_MILLIS']) {
    assert.match(theme, new RegExp(`const val ${token} = \\d+`, 'u'), `缺少动效时长档位：${token}`);
  }
  // 关掉时不是"跳过动画"，是把时长压到 0：调用方因此不需要为墨水屏各写一条分支。
  // T10.177（T10.173 §3.9）：签名加了 delayMillis 与 easing；关掉时延迟也压成 0，否则错峰入场在墨水屏上
  // 仍要空等一拍才出现。
  assert.match(theme, /fun <T> ledgerTween\(\s*durationMillis: Int,\s*enabled: Boolean = true,\s*delayMillis: Int = 0,\s*easing: Easing = LedgerEasing\.\w+\s*\)/u);
  assert.match(theme, /tween\(\s*durationMillis = if \(enabled\) durationMillis else 0,\s*delayMillis = if \(enabled\) delayMillis else 0,/u);
  assert.match(theme, /fun ledgerMotionEnabled\(isEInk: Boolean\): Boolean = !isEInk && systemAnimationsEnabled\(\)/u);
  // 系统「移除动画」改完切回应用就要生效：只在首次组合读一次，这次会话里补间会照放（设计文档 §5.4）。
  // 只看文本邻近会被变量遮蔽骗过（T10.177 评审 P3-3：观察者里写 `val enabled = …` 照样全绿，外层状态却永远不更新），
  // 所以取出整个函数体：外层状态只许声明一次；ON_RESUME 分支里是对它赋值而不是新声明；返回的就是它。
  const animationStart = theme.indexOf('fun systemAnimationsEnabled(): Boolean {');
  assert.ok(animationStart >= 0, '找不到 systemAnimationsEnabled');
  const animationBody = withoutComments(theme.slice(animationStart, theme.indexOf('\n}\n', animationStart) + 2));
  const enabledDeclarations = animationBody.match(/\b(?:val|var)\s+enabled\b/gu) ?? [];
  assert.equal(enabledDeclarations.length, 1,
    `systemAnimationsEnabled 里 enabled 声明了 ${enabledDeclarations.length} 次：观察者里的新声明会遮蔽外层状态，重读永远不生效`);
  assert.match(animationBody, /^\s*var enabled by remember\(context\) \{ mutableStateOf\(readSystemAnimationsEnabled\(context\)\) \}$/mu,
    '首次组合没有直接读当前值，或状态不是 remember 住的可变状态');
  assert.match(animationBody, /if \(event == Lifecycle\.Event\.ON_RESUME\) \{\s*\n\s*enabled = readSystemAnimationsEnabled\(context\)\s*\n\s*\}/u,
    '关闭动画的系统设置没有在回到前台时重读');
  assert.match(animationBody, /removeObserver\(observer\)/u, '生命周期观察者没有在离开组合时移除');
  assert.match(animationBody, /\n\s*return enabled\n\}$/u, 'systemAnimationsEnabled 返回的不是那份会被重读的状态');

  // 因果需要被看见的四处：按压、模式切换、展开收起、数值/长度变化。
  assert.match(androidUi, /fun Modifier\.pressScale\([\s\S]{0,400}?collectIsPressedAsState\(\)/u, '图标缺少按压反馈');
  // 选中的胶囊各处同一种颜色，换选项时变的是位置。
  assert.match(androidUi, /animateFloatAsState\([\s\S]{0,700}?label = "segmentIndicator"/u, '分段控件选中态缺少过渡');
  assert.match(androidUi, /AnimatedVisibility\([\s\S]{0,300}?expandVertically\(\s*ledgerTween/u, '展开收起缺少动画');
  // 条滑到新读数只有一处写法，行底的数据条、占比与步骤条、额度条同一拍。
  assert.match(androidUi, /animateFloatAsState\([\s\S]{0,300}?label = "fill"/u, '条滑到新读数缺少过渡');
  for (const name of ['Modifier.v2DataBarBackground', 'Modifier.v2FillBar', 'V2QuotaProgressBar']) {
    assert.match(androidUiDeclaration(name), /= rememberV2Fill\(palette, fraction\)/u, `${name} 应使用 rememberV2Fill`);
  }
  for (const name of ['V2KpiCard', 'V2OnboardingProgress']) {
    assert.match(androidUiDeclaration(name), /\.v2FillBar\(/u, `${name} 的条应使用 v2FillBar`);
  }
  // 条的样子也只有一处（v2Bar）。界面库自带的进度条会在填充后面空一截、末端另点一个同色的圆点，
  // 没人知道那个点说的是什么，桌面小组件的真身也没有；只有顶栏那条「还在读」的线用它。
  for (const name of ['Modifier.v2FillBar', 'V2QuotaProgressBar', 'V2AmbientProgressTrack', 'V2AmbientQuotaBarCard', 'V2WidgetQuotaPill']) {
    assert.match(androidUiDeclaration(name), /\.v2Bar\(/u, `${name} 的条应使用 v2Bar`);
  }
  assert.equal((androidUi.match(/\bLinearProgressIndicator\(/gu) ?? []).length, 1, '有读数的条应使用 v2Bar');

  // 每一处动效都必须经过 ledgerTween；直接写 tween(...) 就绕过了墨水屏开关。
  const rawTween = androidUi.match(/(?<!ledger)\btween\(/gu) ?? [];
  assert.deepEqual(rawTween, [], '主看板出现了绕开 ledgerTween 的裸 tween()');
  // animateFloatAsState / animateColorAsState 默认 spec 是 spring，同样绕过开关。
  const animateCalls = androidUi.match(/animate(?:Float|Color)AsState\([\s\S]{0,700}?label = "[^"]*"/gu) ?? [];
  assert.ok(animateCalls.length >= 4, `动效调用点太少：${animateCalls.length}`);
  for (const call of animateCalls) {
    assert.match(call, /animationSpec = ledgerTween\(/u, `这处动效没走 ledgerTween：${call.slice(0, 80)}`);
  }
});

test('安卓展开与收起只有一处实现，收起途中的内容读不到也点不到', () => {
  // 同一种状态变化此前有四种写法：两处各写一份时长、三处一帧跳出，箭头有的旋转有的换图标有的没有。
  // 现在内容走 V2Disclosure、箭头走 V2DisclosureChevron；再有人手写一份，这里会红。
  const androidUi = withoutComments(readAndroidDashboardUi());
  const count = (pattern) => (androidUi.match(pattern) ?? []).length;
  assert.equal(count(/\bexpandVertically\(/gu), 1, '展开应使用 V2Disclosure');
  assert.equal(count(/\bshrinkVertically\(/gu), 1, '收起应使用 V2Disclosure');
  assert.equal(count(/\.ExpandLess\b/gu), 0, '展开箭头应使用 V2DisclosureChevron 转过去，不换图标');

  assert.match(androidUiDeclaration('V2Disclosure'), /\.v2Leaving\(!expanded\)/u, '收起途中的内容没有标成正在离开');
  const leaving = androidUiDeclaration('Modifier.v2Leaving');
  assert.match(leaving, /clearAndSetSemantics \{ \}/u, '正在离开的内容读屏还能读到');
  // 只吃掉按下：连拖动一起吃掉的话，手指落在正在收起的内容上就滚不动列表了。
  assert.match(leaving, /awaitPointerEvent\(PointerEventPass\.Initial\)[\s\S]{0,120}?changedToDown\(\)\) change\.consume\(\)/u);
  // 位子还在、东西收走了的小块（稍后再说、变化胶囊）也走同一条，否则看不见的按钮还能按。
  assert.match(androidUiDeclaration('V2Reserved'), /\.v2Leaving\(!visible\)/u);
});

test('安卓忙的样子只有一处判断：停用当场生效，变灰、转圈、换字晚一步，换字不改宽度', () => {
  const androidUi = withoutComments(readAndroidDashboardUi());
  const count = (pattern) => (androidUi.match(pattern) ?? []).length;
  assert.equal(count(/\bCrossfade\(/gu), 1, '换图标、换状态应使用 V2Swap');
  // 换来换去的几份读屏一份也读不到（淡出的那份还写着上一句）；换的是字时，外层得自己把那句写出来。
  assert.match(androidUiDeclaration('V2Swap'), /modifier = modifier\.clearAndSetSemantics \{ \}/u);
  assert.match(androidUiDeclaration('V2TopBar'),
    /contentDescription = stableStatus[\s\S]*?statusCaption\?\.let \{ text = AnnotatedString\(it\) \}\s*liveRegion = LiveRegionMode\.Assertive/u,
    '顶栏状态槽丢了自己的文字');

  // 停下必须立刻算不忙；等一等只发生在开始的那一头。
  const overdue = androidUiDeclaration('rememberV2Overdue');
  assert.match(overdue, /delay\(LedgerMotion\.GRACE_MILLIS\.toLong\(\)\)/u);
  assert.match(overdue, /return active && overdue/u);
  assert.equal(count(/delay\(LedgerMotion\.GRACE_MILLIS/gu), 1, '「忙了多久才说」只在 rememberV2Overdue 里判断');

  // 能不能按不等那一步：按钮晚停用就会被按出第二次。
  const secondary = androidUiDeclaration('V2SecondaryButton');
  assert.match(secondary, /enabled = enabled && !busy,/u);
  assert.match(secondary, /V2BusyLabel\(/u);
  assert.match(androidUiDeclaration('V2BusyLabel'), /V2StableChoiceText\([\s\S]*?if \(rememberV2Overdue\(active\)\) busy else idle/u);
  // 几种说法共用一个槽、按最宽的定宽；撑满整行的写法会让字靠左，也量不出真正的宽度。
  const slot = androidUiDeclaration('V2StableChoiceText');
  assert.doesNotMatch(slot, /fillMaxWidth/u);
  assert.match(slot, /clearAndSetSemantics \{ \}/u, '看不见的那几句读屏还能读到');
});

test('安卓的面板、按钮、选中态各只有一种样子：面板按按钮关闭也先收下去，调用处不另配颜色和圆角', () => {
  const files = fs.readdirSync(ANDROID_MOBILE_DIR, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.kt'))
    .map((name) => ({
      rel: name.split(path.sep).join('/'),
      code: withoutComments(readSource(path.join(ANDROID_MOBILE_DIR, name)))
    }));
  const usedIn = (pattern) => files.filter(({ code }) => pattern.test(code)).map(({ rel }) => rel).sort();

  // 面板：按钮要关它只能走 close，收完才移走；停在半屏的话，底下那排按钮得先往上拖才看得见。
  assert.deepEqual(usedIn(/\bModalBottomSheet\(/u), ['ui/foundation/V2BottomSheet.kt'], '底部面板应使用 V2BottomSheet');
  const sheet = androidUiDeclaration('V2BottomSheet');
  assert.match(sheet, /rememberModalBottomSheetState\(skipPartiallyExpanded = true\)/u, '面板又会先停在半屏');
  assert.match(sheet, /if \(motion\) sheet\.hide\(\)\s*closed\(\)\s*then\(\)/u, '按按钮关闭面板时没有先收下去');
  // 面板有自己的窗口，状态栏图标的深浅默认按系统而不是按应用外观挑。
  assert.match(sheet, /SystemBarsForSheet\(palette\)/u, '面板打开时状态栏图标又会跟着系统深浅变');
  const screen = androidUiDeclaration('LedgerDashboardV2Screen');
  assert.match(screen, /V2BottomSheet\(palette, onClosed = \{ filterSheet = null \}\) \{ close ->[\s\S]*?onDone = \{ close \{ \} \}/u);
  assert.match(androidUiDeclaration('V2CalendarMonthPanel'), /onSelectDay = \{ date -> close \{ onSelectDay\(date\) \} \}/u);

  // 按钮：填色和描边的各一种，深浅、圆角、忙和停用的样子都由它们定。
  assert.deepEqual(usedIn(/(?<![A-Za-z0-9])(?:Button|OutlinedButton|FilledTonalButton|ElevatedButton)\(/u),
    ['ui/foundation/V2Buttons.kt'], '带边界的按钮应使用 V2PrimaryButton / V2SecondaryButton');
  const primary = androidUiDeclaration('V2PrimaryButton');
  assert.match(primary, /enabled = enabled && !busy,/u);
  assert.match(primary, /V2BusyLabel\(/u);

  // 候选芯片：界面库自己的选中是一帧换掉的；这里底、边、字同一拍换，换了顺序也按名字认。
  assert.deepEqual(usedIn(/\bFilterChip\(/u), ['ui/foundation/V2AtomicComponents.kt'], '一组候选应使用 V2ChoiceChip');
  assert.match(androidUiDeclaration('V2ChoiceChip'), /val lit by rememberV2Lit\(palette, selected\)/u);
  assert.match(androidUiDeclaration('V2ChoiceSection'), /choices\.forEach \{ key\(it\.first\) \{ chip\(it\) \} \}/u);

  // 分段控件的选中只有一种颜色，不再由调用处传。
  assert.doesNotMatch(files.map(({ code }) => code).join('\n'), /\bactiveCont(?:ent|ainer)\b/u, '分段控件又在调用处另配选中色');
});

test('安卓启动窗口、窗口底色都跟着应用外观走，选了浅色的人打开时不先闪一屏深色', () => {
  const main = withoutComments(readSource(path.join(ANDROID_MOBILE_DIR, 'MainActivity.kt')));
  assert.match(main, /LaunchedEffect\(appearance\) \{ keepLaunchWindowIn\(appearance\) \}/u);
  const store = withoutComments(readSource(path.join(ANDROID_MOBILE_DIR, 'AppearanceStore.kt')));
  assert.match(store, /if \(Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.S\) return\s*splashScreen\.setSplashScreenTheme\(/u);
  assert.match(store, /LedgerAppearance\.Light -> R\.style\.Theme_TokenLedger_Light\s*LedgerAppearance\.EInk -> R\.style\.Theme_TokenLedger_EInk/u);
  const theme = withoutComments(readSource(path.join(ANDROID_MOBILE_DIR, 'ui', 'foundation', 'LedgerMaterialTheme.kt')));
  assert.match(theme, /window\.setBackgroundDrawable\(ColorDrawable\(colors\.page\.toArgb\(\)\)\)/u);
});

test('安卓按下的水波纹跟着看得见的形状走：整张卡在裁切里面，分段在胶囊里面，墨水屏不扩散', () => {
  const androidUi = withoutComments(readAndroidDashboardUi());
  // 点按写在 V2Card 的 modifier 上会落在卡片裁切的外面，按下时四个圆角露出直角。
  assert.match(withoutComments(androidUiDeclaration('V2Card')), /\.ledgerCardDepth\(palette\.tokens, shape\)\s*\.then\(action\)/u);
  assert.doesNotMatch(androidUi, /\bV2Card\(\s*(?:palette = )?palette,\s*modifier = Modifier\s*\.(?:clickable|selectable|toggleable)\(/u,
    '整张可点的卡应把点按交给 V2Card 的 action');
  for (const name of ['V2QuotaSummaryCard', 'V2HeatmapCard', 'V2DetailRow']) {
    assert.match(withoutComments(androidUiDeclaration(name)), /\bV2Card\(\s*palette = palette,\s*action = /u, `${name} 的点按不在卡片裁切里面`);
  }

  // 分段和范围轨道：能按的是整格 48dp，亮起来的只有选中胶囊会落到的那一块。
  for (const name of ['V2SegmentedToggle', 'V2RangeOption']) {
    const declaration = withoutComments(androidUiDeclaration(name));
    assert.match(declaration, /\.clickable\(\s*press,\s*indication = null,/u, `${name} 的水波纹又铺满了整格`);
    assert.match(declaration, /\{\s*V2SegmentPress\(press\)/u, `${name} 按下没有反馈`);
  }
  // 页签的一格先裁圆角；年视图里的小月历顶着边，连着裁会切掉四角的日子，水波纹另画一层。
  assert.match(androidUiDeclaration('V2InsightStrip'), /\.clip\(V2_PRESS_SHAPE\)\s*\.clickable\(enabled = enabled, role = Role\.Tab\)/u);
  assert.match(withoutComments(androidUiDeclaration('V2CalendarMonthGrid')),
    /\.clickable\(press, indication = null, role = Role\.Button\)[\s\S]*?V2MiniMonthCanvas\([^\n]*\)\s*\}\s*V2PressLayer\(press\)/u);

  // 水波纹是逐帧扩散的，墨水屏每一帧都要刷新一次；换成按住就在、松手就没的一层。
  const theme = withoutComments(readSource(path.join(ANDROID_MOBILE_DIR, 'ui', 'foundation', 'LedgerMaterialTheme.kt')));
  assert.match(theme, /if \(colors\.isEInk\) V2StillPress\([^\n]*\) else ripple/u);
  assert.match(theme, /LocalIndication provides press,/u);
  // 界面库自己的按钮和芯片不看 LocalIndication：墨水屏上另外关掉它们的水波纹，由共用的几枚按形状补上停住的一层。
  assert.match(theme, /LocalRippleConfiguration provides\s+if \(LedgerPalettes\.of\(appearance\)\.isEInk\) EINK_LIBRARY_RIPPLE else/u);
  assert.match(theme, /EINK_LIBRARY_RIPPLE = RippleConfiguration\([\s\S]*?pressedAlpha = 0f/u);
  for (const name of ['V2PrimaryButton', 'V2SecondaryButton', 'V2TextButton', 'V2IconButton', 'V2ChoiceChip']) {
    assert.match(withoutComments(androidUiDeclaration(name)), /\.v2StillPress\(/u, `${name} 在墨水屏上按下没有反馈`);
  }
  // 直接用界面库的，墨水屏上按下就什么都看不到。
  const direct = fs.readdirSync(ANDROID_MOBILE_DIR, { recursive: true })
    .filter((name) => name.endsWith('.kt') && path.basename(name) !== 'V2Buttons.kt')
    .filter((name) => /(?<![\w`.])(?:Button|OutlinedButton|FilledTonalButton|ElevatedButton|TextButton|IconButton)\s*\(/u
      .test(withoutComments(readSource(path.join(ANDROID_MOBILE_DIR, name)))));
  assert.deepEqual(direct, [], '按钮应使用 V2PrimaryButton、V2SecondaryButton、V2TextButton、V2IconButton');
});

test('安卓换页只有一套写法：离开的一页点不到、不换内容，选中的标记真的从旧的一格滑到新的一格', () => {
  const root = readSource(path.join(ANDROID_MOBILE_DIR, 'MainActivity.kt'));
  const androidUi = withoutComments(`${readAndroidDashboardUi()}\n${root}`);
  const count = (pattern) => (androidUi.match(pattern) ?? []).length;
  // 三处换页：整个应用（恢复会话、登录、待机全屏）、整屏（设置、专属看板）、页内（一级分区与子页）。
  // 自带的进退场只能整页一起动，手指下的页签条会跟着闪；所以两头都传 None，由 rememberV2PageMotion 画。
  assert.equal(count(/\bAnimatedContent\(/gu), 3);
  assert.equal(count(/transitionSpec = \{ EnterTransition\.None togetherWith ExitTransition\.None \}/gu), 3);
  assert.equal(count(/= rememberV2PageMotion\(/gu), 3, '换页应使用 rememberV2PageMotion');
  assert.equal(count(/\bPredictiveBackHandler\(/gu), 1, '返回手势应使用 rememberV2PageBackHandler');

  // 离开途中：读屏读不到、点不到，而且还是人刚才看到的那一页，不会先换成下一页的数再淡出。
  const screen = androidUiDeclaration('LedgerDashboardV2Screen');
  assert.match(screen, /val frame = rememberV2Held\([\s\S]*?keep = leaving\s*\)[\s\S]*?\.v2Leaving\(leaving\)\.v2PageLayer\(motion\)/u);
  const content = androidUiDeclaration('V2DestinationContent');
  assert.match(content, /val liveState = rememberV2Held\(state, keep = leaving\)/u);
  assert.match(content, /val pageShown = rememberV2Held\(shown, keep = leaving\)/u);
  assert.match(root, /val state = rememberV2Held\(state, keep = leaving\)[\s\S]*?\.v2Leaving\(leaving\)\.v2PageLayer\(motion\)/u);

  // 每个子页各有一条页签条，下划线在哪一格由列表外面的同一份说了算，不然换页时它总是直接出现在新位置。
  // 正在离开的那一页停在它离开时的样子，不跟着新的一页滑。
  assert.match(androidUiDeclaration('V2InsightStrip'),
    /val shared = LocalV2InsightStripMotion\.current\s*val motion = when \{[\s\S]*?shared\.selected == selected -> shared\s*else -> remember\(shared\.track, selected\) \{ shared\.parkedAt\(selected\) \}/u);
  assert.match(screen, /LocalV2InsightStripMotion provides/u);
  // 底栏的选中底是整条上的一块，不是每格各亮各的。
  assert.match(androidUiDeclaration('V2NavigationBar'), /rememberV2MarkerSlot\(/u);
  assert.doesNotMatch(androidUiDeclaration('RowScope.V2DockItem'), /v2DockSelectedFill|\.background\(/u);
});

test('安卓用量子页签永远一行：放不下就和范围轨道一样横向滚动，不拆词、不缩字', () => {
  // 英文名比中文长一倍多：等分成六格时「Overview」会被拆成两行。
  assert.match(androidUiDeclaration('V2InsightTabLabel'), /maxLines = 1,\s*softWrap = false,\s*overflow = TextOverflow\.Visible/u);
  const strip = androidUiDeclaration('V2InsightStrip');
  // 宽度按加粗的字量：按眼前的样子量的话，换一次选择各格就要跟着变宽变窄。
  assert.match(strip, /measurer\.measure\(it, INSIGHT_TAB_TYPE\.copy\(fontWeight = FontWeight\.SemiBold\), softWrap = false\)/u);
  assert.match(strip, /\.v2RevealSlot\(track, panes\.indexOf\(selected\), motion\.scroll, fade\)\s*\.horizontalScroll\(motion\.scroll\)/u);
  // 同一件事只有一套手法：首帧直接落位、换选择时同一拍滚过去、溢出侧渐隐随藏着多少变浓。
  const range = androidUiDeclaration('V2GlobalRangeControl');
  assert.match(range, /\.v2RevealSlot\(track, selectedIndex, scrollState, fadePx\)/u);
  assert.match(range, /track\.slideTo\(selectedIndex, scrollState, fadePx, motion\)/u);
  assert.match(androidUiDeclaration('rememberV2InsightStripMotion'), /track\.slideTo\(index, scroll, fade, motion\)/u);
  assert.match(range, /v2EdgeFades\(scrollState\.value, scrollState\.maxValue, fadePx\)/u);
});

test('安卓排名次的行按身份认：换了名次从原处滑过去，条不会从别人的长度滑过来', () => {
  const androidUi = withoutComments(readAndroidDashboardUi());
  const count = (pattern) => (androidUi.match(pattern) ?? []).length;
  // 数据条画在行底、随读数滑动；行若按位置复用，条就会从上一个占这行的人的长度滑过来，说的是假话。
  for (const name of [
    'V2ToolDistributionCard', 'V2UsageSplitCard', 'V2EntityContextCard', 'V2EntityModelsCard', 'V2RhythmRanking',
    'V2CloudSessionsContent', 'V2CloudProvidersContent', 'V2RoutingRecent', 'V2QuotaSummaryCard',
  ]) {
    assert.match(androidUiDeclaration(name), /V2RankedRows\(palette, [\s\S]*?identity = \{/u, `${name} 的行没有按身份认`);
  }
  assert.match(androidUiDeclaration('V2Ranked'), /key\(identity\(item\)\)/u);
  // 路由舞台上最近用过的总排在最前，来一条请求就换位：块从原来那格滑过去，颜色按名字定、不按名次发。
  const stage = androidUiDeclaration('V2RoutingStage');
  assert.equal((stage.match(/V2RankedSpots\([\s\S]*?identity = \{ it\.id \}/gu) ?? []).length, 2, '舞台的 Agent 与成员应按身份认');
  assert.match(androidUiDeclaration('routingAgentColor'), /scene\.agentSlots\[agent\]/u);
  // 请求明细在长列表里：同一件事交给列表自己做，写法只有一处；关掉动画时整个不挂，不然每一行都会空一帧。
  assert.equal(count(/\.animateItem\(/gu), 1, '长列表的行应使用 V2ListRow');
  const listRow = androidUiDeclaration('LazyItemScope.V2ListRow');
  assert.match(listRow, /if \(!ledgerMotionEnabled\(palette\.isEInk\)\) Modifier else Modifier\.animateItem\(/u);
  // 新旧只在数据换了的那一帧认：离开这一页再回来、滚到第一行时，列表会把早就在的行也当新来的，再淡入一遍。
  assert.match(listRow, /fadeInSpec = if \(batch\.fresh\)[^\n]*else null,\s*placementSpec = if \(batch\.fresh\)[^\n]*else null,/u);
  // 行的参数没变就会被跳过，等到下一帧才知道数据换了，那时已经摆好，没有什么可滑的。
  assert.match(androidUi, /@NonSkippableComposable\s+internal fun LazyItemScope\.V2ListRow\(/u);
  assert.equal(count(/V2ListRow\(palette, held, listBatch\) \{\s*V2DetailRow\(/gu), 2);
  assert.equal(count(/val listBatch = rememberV2ListBatch\(/gu), 2);
});

test('安卓换页时旧的一页带着内容淡出：内容没到、读不到、没有数据都是那一页的样子，不换掉整个容器', () => {
  const content = withoutComments(androidUiDeclaration('V2DestinationContent'));
  const switching = anchorIndex(content, 'AnimatedContent(\n        targetState = page,');
  assert.equal((content.match(/V2DestinationStateShell\(/gu) ?? []).length, 1);
  assert.ok(anchorIndex(content, 'V2DestinationStateShell(') > switching, '状态壳回到了换页动画外面，旧的一页会一帧变空');
  // 单日复盘的每一天是单独的一页，滚动位置各记各的：点开从顶上看，退回来时原来的列表没有动过。
  assert.match(content, /if \(page\.day != null\) \{\s*dayListStates\.getOrPut\(/u);
  // 换了范围或筛选，明细从头看；同一个查询的刷新不动。
  assert.match(content, /if \(page\.day == null && detailsBatch\.query != shown\.query\) \{[\s\S]{0,120}?detailsListState\.requestScrollToItem\(0\)/u);
  // 回去的入口只有一个名字、一个位置：内容没到时的状态壳、「请求」与「来源」两页都用同一张卡。
  assert.match(androidUiDeclaration('V2DestinationStateShell'), /V2DayReviewSummary\(palette, day, stats = null, onReturnFromDay\)/u);
  assert.equal((androidUiDeclaration('LazyListScope.v2InsightsItems').match(/v2DaySummaryItem\(/gu) ?? []).length, 2);
});

test('安卓换查询不清空：旧内容留在原位、按它自己的查询解释，过一阵才变淡，新的到了直接换上', () => {
  const content = androidUiDeclaration('V2DestinationContent');
  assert.match(content, /val held = rememberV2HeldFade\(palette, shown\.previous\)/u);
  // 解释这份数（有没有筛选、日历可不可信）按它回答的那个查询；只有控件看人刚换的那个。
  assert.match(content, /liveState\.copy\(query = pageShown\.query, calendarHeatmap = calendar\)/u);
  const items = ['v2OverviewItems', 'v2InsightsItems', 'v2DaySummaryItem']
    .map((name) => androidUiDeclaration(`LazyListScope.${name}`)).join('\n');
  assert.match(items, /V2GlobalRangeControl\(palette, liveQuery,/u);
  assert.match(items, /V2DetailSearch\(palette, liveQuery\.search,/u);
  // 随查询变的卡一张不落地套上，同一拍变淡、同一拍亮回来；漏一张，它就会拿旧范围的数冒充新范围。
  const pages = `${items}\n${androidUiDeclaration('V2EntityContent')}`;
  for (const card of [
    'V2HeroCard', 'V2ToolDistributionCard', 'V2TrendInsightCard', 'V2UsageSplitCard', 'V2InsightCalendarCard',
    'V2DayReviewSummary', 'V2EntityHeroCard', 'V2EntityContextCard', 'V2EntityModelsCard', 'V2HeatmapCard',
  ]) {
    const uses = pages.match(new RegExp(`\\b${card}\\(`, 'gu')) ?? [];
    const wrapped = pages.match(new RegExp(`V2HeldContent\\(\\w+\\) \\{\\s*${card}\\(`, 'gu')) ?? [];
    assert.ok(uses.length > 0, `找不到 ${card} 的使用处`);
    assert.equal(wrapped.length, uses.length, `${card} 有一处没套 V2HeldContent`);
  }
  // 变淡只淡卡片里面的内容：整张卡变半透明会按边界裁掉投影，页面骨架也跟着闪。
  assert.match(androidUiDeclaration('V2Card'), /LocalV2HeldFade\.current/u);

  // 页面自己去读的两块也不先清空：什么时候留、什么时候撤只由 V2Fetched 说了算。
  for (const feed of ['rememberRhythmFeed', 'rememberDimensionsFeed']) {
    const source = androidUiDeclaration(feed);
    assert.match(source, /V2Fetched</u, `${feed} 没有用 V2Fetched`);
    assert.match(source, /\.read\(asked,/u);
    assert.match(source, /\.failed\(asked,/u);
    assert.match(source, /previous = fetched\.isPreviousFor\(asked\)/u);
  }
});

test('安卓趋势图：换了数据旧图盖着淡出，读数跟手而不挡住滚动', () => {
  const chart = androidUiDeclaration('V2TrendChart');
  const androidUi = withoutComments(readAndroidDashboardUi());
  assert.equal((androidUi.match(/= rememberV2Outgoing\(/gu) ?? []).length, 1);
  assert.match(chart, /val outgoing = rememberV2Outgoing\(palette, plot, animateChanges\)/u);
  // 待机屏一亮就是一整天，还要照顾省电与过热：换了数据直接就是新图。小组件预览同理，小组件自己不会动。
  const ambient = androidDashboardUiFiles().filter((file) => file.includes(`${path.sep}ambient${path.sep}`));
  const ambientCharts = ambient.flatMap((file) => withoutComments(readSource(file)).match(/\bV2TrendChart\([\s\S]*?\n\s*\)/gu) ?? []);
  assert.equal(ambientCharts.length, 3);
  for (const call of ambientCharts) assert.match(call, /animateChanges = false/u);

  // 从图上起手竖着划是在滚页面：没分清是横着划之前，一个事件都不许拿走。
  const reading = withoutComments(readSource(path.join(ANDROID_MOBILE_DIR, 'ui', 'charts', 'TrendReading.kt')));
  assert.equal((reading.match(/\.consume\(\)/gu) ?? []).length, 1);
  assert.match(reading, /TrendTouch\.Drag -> \{[\s\S]*?change\.consume\(\)/u);
  assert.match(reading, /if \(change == null \|\| change\.isConsumed\) return TrendTouch\.Scroll/u);
  // 触感只在手指不抬、划过一格又一格时震；点一下不震。
  assert.match(chart, /if \(dragging && next != null\) \{\s*runCatching \{ haptic\.performHapticFeedback\(/u);
  // 同一个查询的后台刷新接着读原来那一格；换了查询或指标才收起来（DESIGN §6）。
  assert.match(chart, /remember\(readingKey, metricMode\) \{ mutableStateOf<TrendReading\?>\(null\) \}/u);
  const card = androidUiDeclaration('V2TrendInsightCard');
  assert.match(card, /readingKey = stats\.meta\?\.query/u);
  // 切指标时眼睛与变化胶囊只隐去、位子还在；藏着费用时胶囊里仍是原来那句，淡出途中不会先露出费用的变化。
  assert.match(card, /V2Reserved\(palette, visible = !showTokens\b/u);
  assert.match(card, /V2Reserved\(palette, visible = !hidden\b[^\n]*\{\s*HeroChangeCapsuleView\(palette, rememberV2Held\([\s\S]*?keep = hidden\)\)/u);
  // 涨跌不论好坏：读数里的变化值和卡头的胶囊一样是中性色，琥珀在这张图上只表示费用。
  assert.match(
    withoutComments(readSource(path.join(ANDROID_MOBILE_DIR, 'ui', 'charts', 'V2TrendReadout.kt'))),
    /R\.string\.trend_vs_previous,[\s\S]{0,160}?color = palette\.muted,/u
  );
});

test('安卓选日期的两个对话框：写得出选中的日子，开着时后台刷新和转屏都不抹掉手上点好的', () => {
  // 界面库自带这些名字，还带着各种语言的翻译：应用里再起一个同名的，中文手机上取到的是库里那句，
  // 「开始：2026-06-01」就成了没有日期的「范围起点」。
  const libraryNames = [
    'autofill', 'close_drawer', 'close_sheet', 'default_error_message', 'default_popup_window_title', 'dropdown_menu',
    'in_progress', 'indeterminate', 'navigation_menu', 'not_selected', 'off', 'on', 'range_end', 'range_start', 'selected',
    'snackbar_pane_title', 'state_empty', 'state_off', 'state_on', 'switch_role', 'tab', 'template_percent',
    'tooltip_description', 'tooltip_label'
  ];
  for (const locale of ['values', 'values-en']) {
    const xml = readSource(path.join(process.cwd(), 'apps/android/app/src/main/res', locale, 'strings.xml'));
    const clashes = libraryNames.filter((name) => xml.includes(`<string name="${name}"`));
    assert.deepEqual(clashes, [], `${locale} 里的字符串与界面库自带的重名：${clashes.join('、')}`);
  }
  // 日历的可选范围来自看板数据，后台一刷新就是一份新的：跟着重建选择器，会把人刚点的那天改回去。
  const day = androidUiDeclaration('V2SingleDayDialog');
  assert.match(day, /val latestAxis = rememberUpdatedState\(axis\)\s*val allowedDates = remember \{/u);
  assert.match(day, /val picker = rememberSaveable\(saver = saver\) \{/u);
  const range = androidUiDeclaration('V2CustomRangeDialog');
  assert.match(range, /rememberSaveable\(initialStart, initialEnd, saver = rangePickerSaver\(locale\)\)/u);
  // 日历下面那一句时有时无，位子一直占着；只点了一头是没选完，不标红。
  assert.match(range, /V2Reserved\(palette, visible = guidance != null\)/u);
  assert.match(range, /V2RangeGuidance\(error, wrong = startDate != null && endDate != null\)/u);
});

test('安卓会话节律的两张图：钟点正对着自己的柱子，星期名再宽也不压到格子上', () => {
  // 五等分摆 0/6/12/18/23，18 会落到 16 点那根柱子下面；标签按柱子的中线放，靠边的往里收。
  assert.match(androidUiDeclaration('V2RhythmHourAxis'), /constraints\.maxWidth \* \(hours\[index\] \+ 0\.5f\) \/ RHYTHM_HOURS/u);
  // 星期那一列取最宽的名字，七行一起量，格子仍上下对齐。
  assert.match(
    androidUiDeclaration('V2RhythmWeekdayRows'),
    /val nameWidth = maxOf\(RHYTHM_WEEKDAY_WIDTH\.roundToPx\(\), names\.maxOf \{ it\.width \}/u
  );
  // 画布里的圆角、线宽和缝都从 dp 换算：直接写像素，密度越高的屏越细，三倍屏上只剩三分之一。
  const rawPixels = androidDashboardUiFiles().flatMap((file) =>
    [...readSource(file).matchAll(/(?:CornerRadius\(|Stroke\((?:width = )?|strokeWidth = |val gap = )\d[\d.]*f/gu)]
      .map((match) => `${path.basename(file)}: ${match[0]}`)
  );
  assert.deepEqual(rawPixels, [], `画布里直接写了像素：${rawPixels.join('；')}`);
});

test('安卓版面对齐：一排数字落在同一条基线上，两栏与卡里的内容从同一处起，同一级的大数与标题一个样子', () => {
  // 数字后面跟着中文单位时，中文字面高，整行会被往下推几个像素；缩了档的字也会浮起来。一律按首选字号的基线摆。
  assert.match(androidUiDeclaration('V2FittedValueText'), /ruler\[FirstBaseline\] - chosen\[FirstBaseline\]/u);
  // 大数写死字号就没有等宽数字：后台刷新时每个数都会左右晃；字距、行高也各处不一样。
  const bareHeadlines = androidDashboardUiFiles().flatMap((file) =>
    [...readSource(file).matchAll(/fontSize = LedgerFont\.display(?:Small)?\b/gu)].map(() => path.basename(file))
  );
  assert.deepEqual(bareHeadlines, [], `大数应使用 LedgerType.numXL / numL：${bareHeadlines.join('；')}`);
  assert.match(androidUiDeclaration('V2FilterSheetContent'), /style = LedgerType\.titleL/u);
  assert.match(
    readSource(path.join(ANDROID_MOBILE_DIR, 'share', 'SharePosterUi.kt')),
    /fun ShareSheetTitle\([\s\S]{0,300}?style = LedgerType\.titleL/u
  );
  // 卡片里的一行指标格第一格与卡里别的字左边对齐；竖线立在这一行的正中，不顶着上沿。
  for (const name of ['V2EntityContextCard', 'V2WidgetPreview']) {
    assert.match(androidUiDeclaration(name), /V2MetricRow \{\s*V2MiniMetric\(/u, `${name} 的指标行应使用 V2MetricRow`);
  }
  assert.match(androidUiDeclaration('RowScope.V2MetricDivider'), /\.align\(Alignment\.CenterVertically\)/u);
  // 行底的条先画、再裁：圆角是给按下的水波纹的，先裁会把条的两头切斜。
  assert.match(
    androidUiDeclaration('Modifier.v2DataBarBackground'),
    /return drawWithCache \{[\s\S]*\}\.clip\(RoundedCornerShape\(LedgerRadius\.sm\)\)/u
  );
  // 双栏：右栏的眉题和左栏的页签条一样高，两栏下面的内容从同一处起。
  assert.match(androidUiDeclaration('V2PaneEyebrow'), /Modifier\.heightIn\(min = V2_TOUCH_TARGET\)/u);
  // 今天的一句和同列别的内容左边对齐；和左右两栏隔开的空只在横屏三栏里有。
  assert.doesNotMatch(androidUiDeclaration('V2LandscapeDailyQuote'), /horizontal = 22\.dp/u);
  assert.match(
    androidUiDeclaration('V2LandscapeWidgetContent'),
    /V2LandscapeDailyQuote\([^\n]*\.padding\(horizontal = 22\.dp\)\)/u
  );
});

test('安卓待机屏：主数的单位一定写得出来，图例有字，额度半环开口朝下', () => {
  // 单行的大数宽度不够会在字中间断行，被 maxLines 丢掉的正好是末位的单位（1.28M 只剩 1.28）。先量再定字号。
  const tokenBlock = androidUiDeclaration('V2AmbientTokenBlock');
  assert.match(tokenBlock, /val tokenSize = ambientHeroFontSize\([\s\S]*?available = maxWidth\.value\s*\)/u);
  assert.match(tokenBlock, /textMeasurer\.measure\(displayedTokenLabel, tokenStyle\(size\), softWrap = false, maxLines = 1\)/u);
  assert.match(tokenBlock, /displayedTokenLabel,\s*style = tokenStyle\(tokenSize\),\s*softWrap = false/u);
  // 趋势图的 modifier 只管画布那一层，在它上面写 weight 不起作用，下面的图例会被挤到零高。
  const weightedCharts = androidDashboardUiFiles().flatMap((file) =>
    [...readSource(file).matchAll(/\bV2TrendChart\(([^{}]*?)\n\s*\)/gu)]
      .filter((match) => /\.weight\(/u.test(match[1]))
      .map(() => path.basename(file))
  );
  assert.deepEqual(weightedCharts, [], `趋势图占多高由外面的一层定：${weightedCharts.join('；')}`);
  assert.match(androidUiDeclaration('V2LandscapeWidgetContent'), /V2TrendLegend\(palette, trendCoverage\(/u);
  // 半环 220°，缺口正对下方：起点按扫过的角度算，两样不会各改各的。
  assert.match(
    readSource(path.join(ANDROID_MOBILE_DIR, 'ui', 'ambient', 'V2AmbientQuotaComponents.kt')),
    /const val GAUGE_START = 270f - GAUGE_SWEEP \/ 2f/u
  );
  // 月面板里「未来」的小点在数字下面；压在数字上，日子看着像被划掉了。
  assert.match(androidUiDeclaration('V2CalendarDayCell'), /drawCircle\(dotColor, radius = dotRadiusPx, center = dotCenter\)/u);
});

/** WCAG 相对亮度；入参是 Kotlin 里 `Color(0xAARRGGBB)` 的八位十六进制。 */
function wcagLuminance(argb) {
  const channel = (hex) => {
    const v = parseInt(hex, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(argb.slice(2, 4)) + 0.7152 * channel(argb.slice(4, 6)) + 0.0722 * channel(argb.slice(6, 8));
}

function wcagContrast(a, b) {
  const [x, y] = [wcagLuminance(a), wcagLuminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `ui/foundation/LedgerTokens.kt` 里三套令牌的单色角色（`名字 = Color(0xAARRGGBB)`），按主题分组。 */
function readAndroidTokenPalettes() {
  const source = readSource(path.join(ANDROID_MOBILE_DIR, 'ui', 'foundation', 'LedgerTokens.kt'));
  const themes = {};
  for (const [, theme, body] of source.matchAll(/val (\w+): LedgerColors = LedgerColors\(([\s\S]*?)\n {4}\)/gu)) {
    themes[theme] = Object.fromEntries(
      [...body.matchAll(/^\s+(\w+) = Color\(0x([0-9A-Fa-f]{8})\)/gmu)].map(([, role, argb]) => [role, argb.toUpperCase()]),
    );
  }
  return themes;
}

/**
 * 从 Kotlin 源码里读出三套配色，避免测试自带一份会过期的副本。
 *
 * T10.177 起色值只写在 LedgerTokens.kt；v2Palette 的旧字段（background、surface、blue、green…）是
 * MobileV2Palette 里 `val x: Color get() = tokens.y` 的别名。两边都从源码读：先取令牌，再按别名展开出旧字段名，
 * 契约检查的因此仍是界面真正拿来写字的那一档（green / amber / danger 指向 *Text，violet 指向 accent）。
 *
 * 每个 `val x: Color get() = …` 都必须是纯别名 `tokens.y`，否则就要原样列进 [MOBILE_V2_PALETTE_NON_ALIASES]：
 * 带变换的写法（`.copy(alpha = …)`、条件、运算）解析不出别名时，旧写法会回落到同名令牌去检查，
 * `faint = tokens.faint.copy(alpha = 0.5f)` 因此照样全绿（T10.177 评审 P3-2）。
 */
const MOBILE_V2_PALETTE_NON_ALIASES = {
  // 墨水屏没有「卡内较深的填充」，退到 raised；两个分支都是令牌，调用方不拿它写字，契约不展开。
  surfaceContainerHigh: 'if (tokens.isEInk) tokens.raised else tokens.surfaceContainerHigh',
};

function readAndroidPalettes() {
  const themes = readAndroidTokenPalettes();
  const palette = readSource(path.join(ANDROID_MOBILE_DIR, 'ui', 'foundation', 'MobileV2Palette.kt'));
  assert.doesNotMatch(palette, /Color\(0x/u, 'MobileV2Palette.kt 又写了色值：色值只许在 LedgerTokens.kt');
  const fields = [...palette.matchAll(/^ {4}val (\w+): Color\b(.*)$/gmu)];
  const aliases = [];
  const irregular = [];
  for (const [, field, rest] of fields) {
    const alias = /^ get\(\) = tokens\.(\w+)$/u.exec(rest);
    if (alias) {
      aliases.push([field, alias[1]]);
    } else if (!(field in MOBILE_V2_PALETTE_NON_ALIASES) || / get\(\) = (.+)$/u.exec(rest)?.[1] !== MOBILE_V2_PALETTE_NON_ALIASES[field]) {
      irregular.push(`${field}:${rest}`);
    }
  }
  assert.deepEqual(irregular, [],
    `MobileV2Palette 的这些颜色字段不是纯别名 tokens.x，也不在豁免表里（带变换的别名会让契约回落到同名令牌、漏检）：\n  ${irregular.join('\n  ')}`);
  for (const field of Object.keys(MOBILE_V2_PALETTE_NON_ALIASES)) {
    assert.ok(fields.some(([, name]) => name === field), `豁免表里的 ${field} 已不在 MobileV2Palette 里，请删掉这一条`);
  }
  assert.ok(aliases.length >= 15, `MobileV2Palette 的别名解析失败：只读到 ${aliases.length} 项`);
  // 下面这条契约拿来检查的旧字段必须都经别名解析：缺了别名就会悄悄改查同名令牌。
  for (const field of ['background', 'surface', 'raised', 'text', 'muted', 'faint', 'blue', 'green', 'amber', 'violet', 'danger']) {
    assert.ok(aliases.some(([name]) => name === field), `MobileV2Palette 缺少别名 ${field}，契约会回落到同名令牌去检查`);
  }
  const palettes = {};
  for (const [theme, roles] of Object.entries(themes)) {
    const resolved = { ...roles };
    for (const [field, role] of aliases) {
      assert.ok(roles[role], `${theme} 的别名 ${field} 指向不存在的令牌 ${role}`);
      resolved[field] = roles[role];
    }
    palettes[theme] = resolved;
  }
  return palettes;
}

test('Android 三套配色的正文色都过 WCAG AA', () => {
  const palettes = readAndroidPalettes();
  assert.deepEqual(Object.keys(palettes).sort(), ['Dark', 'EInk', 'Light']);

  // 全 App 最小的字（11sp caption）用的是 faint，此前它恰好是对比度最低的颜色——
  // 浅色卡片上只有 2.86:1，深色 3.39:1。最小的字最需要对比度，之前正好反了。
  // selected 不在其列：它只承载 palette.text（见 V2SegmentedToggle 的 contentColor）。
  // T10.177：浮层（底部面板、菜单、读数气泡）成为第四档表面 popover，一并检查。
  const surfaces = ['background', 'surface', 'raised', 'popover'];
  const foregrounds = ['text', 'muted', 'faint', 'blue', 'green', 'amber', 'violet', 'danger'];
  for (const [theme, roles] of Object.entries(palettes)) {
    for (const fg of foregrounds) {
      for (const bg of surfaces) {
        const contrast = wcagContrast(roles[fg], roles[bg]);
        assert.ok(contrast >= 4.5,
          `${theme} 的 ${fg} 落在 ${bg} 上只有 ${contrast.toFixed(2)}:1，AA 正文要求 4.5:1`);
      }
    }
  }

  // 三档必须仍然是三档：抬高 faint 之后 muted 也得跟着走，否则次级与三级会糊在一起。
  for (const [theme, roles] of Object.entries(palettes)) {
    const ladder = ['text', 'muted', 'faint'].map((role) => wcagContrast(roles[role], roles.raised));
    assert.ok(ladder[0] > ladder[1] && ladder[1] > ladder[2],
      `${theme} 的三档文字色不再单调递减：${ladder.map((v) => v.toFixed(2)).join(' > ')}`);
    assert.ok(ladder[1] / ladder[2] >= 1.4,
      `${theme} 的 muted 与 faint 挤在一起（${ladder[1].toFixed(2)} vs ${ladder[2].toFixed(2)}）`);
  }
});

/** 安卓主看板源码目录：下面几条契约都在这里取源。 */
const ANDROID_MOBILE_DIR = path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile');

/**
 * Android 的展示逻辑：格式化 / 额度 / 曲线 / 其余编排。
 *
 * ADR-ARCH-075 把这四类拆成四个文件。契约测试关心的是「这套规则还在、只写一次」，
 * 不关心它住在哪个文件——所以这里把四份拼起来读，避免下次再拆时假失败。
 */
/**
 * 读 `src-tauri/src/quota/` 下的全部 Rust 源（含子目录）。
 *
 * 为什么不写死文件清单：这个目录一直在按语义拆分（`claude.rs` → `claude_cli.rs`，
 * ADR-ARCH-041/098），清单写死一次就多一次假失败——而假失败会让人去改断言，不是改代码。
 */
/**
 * 读 `src-tauri/src/commands/` 下的全部 Rust 源（含子目录）。
 *
 * 为什么不写死文件清单：这个目录正在按域拆分（`ledger_export`/`maintenance`/`prices`/`cloud_http`…，
 * 见 `docs/architecture/commands-split-plan.md`），清单写死一次就多一次假失败。
 */
// 读整个后端而不是某个文件：断言守的是「有这句代码」，不是「它住在哪个文件」。
function readBackendSources() {
  const root = path.join(process.cwd(), 'src-tauri', 'src');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(target);
    return entry.name.endsWith('.rs') ? [readSource(target)] : [];
  });
  return walk(root).join('\n');
}

function readQuotaBackendSources() {
  const root = path.join(process.cwd(), 'src-tauri', 'src', 'quota');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(target);
    return entry.name.endsWith('.rs') ? [readSource(target)] : [];
  });
  return walk(root).join('\n');
}

function readAndroidLogicSources() {
  // 读 `Ledger*.kt` 全集而不是一份固定清单：这些文件会继续按语义拆分
  // （ADR-ARCH-075/077），清单写死一次就多一次假失败。
  return fs.readdirSync(ANDROID_MOBILE_DIR)
    .filter((name) => /^Ledger.*\.kt$/.test(name))
    .sort()
    .map((name) => readSource(path.join(ANDROID_MOBILE_DIR, name)))
    .join('\n');
}

/**
 * 去掉整行注释再做「两个片段挨得够近」这类断言。
 *
 * 注入验证时踩到过：`current.isEmpty()` 与 `drawLine(palette.divider` 之间隔着三行
 * 中文注释就超过了 200 字的窗口，于是 bug 注回去契约照样全绿。
 */
const withoutComments = (source) => source.replace(/^\s*\/\/.*$/gmu, '');

/**
 * 安卓看板界面的源码文件。T10.143f（`e491e0e3`）把 8,901 行的 LedgerDashboardV2Ui.kt 按职责拆进
 * `ui/**`，原文件只剩转发门面；跨文件调用又把这些声明从 private 改成了 internal。此后仍按
 * 「LedgerDashboardV2Ui.kt 里的 private fun X」取源的契约全部落空——`indexOf` 返回 -1，切出来的
 * 不是空串就是跨文件的错段，这批断言因此常红、被当成基线噪声（T10.166 逐条核对）。
 * 熵治理 261 把门面本身也删了（ADR-ARCH-236），现在只剩 `ui/**` 一份源码。
 * 这些契约守的是「看板界面有没有这段语义」，与它落在哪个文件、写成哪种可见性无关：
 * 整体断言读门面 + `ui/**` 的全部源码，函数级断言按声明名只取那一个声明。
 */
function androidDashboardUiFiles() {
  // §熵治理 261（ADR-ARCH-236）：316 行的一行转发门面已删，符号都在 `ui/**` 里，
  // 所以这里不再把门面排在第一位，`androidUiDeclaration` 也不用再 `slice(1)` 跳它。
  const files = [];
  (function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const child = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.name.endsWith('.kt')) files.push(child);
    }
  })(path.join(ANDROID_MOBILE_DIR, 'ui'));
  return files;
}

function readAndroidDashboardUi() {
  return androidDashboardUiFiles().map((file) => readSource(file)).join('\n');
}

/**
 * 按名字取 `ui/**` 里的顶层函数声明全文（到下一处顶格的声明、注解或注释为止），不看可见性修饰符。
 * 只在实现里找（不再有门面里的同名一行转发）。找不到或声明了不止一处
 * 都直接失败，不会像 `indexOf` 落空那样悄悄切出空串。传多个名字时按顺序拼接，对应旧切片
 * 一并跨过的那几个相邻声明。
 */
function androidUiDeclaration(...names) {
  const sources = androidDashboardUiFiles().map((file) => readSource(file));
  return names.map((name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const header = new RegExp(`^(?:(?:private|internal|public) )?fun (?:<[^>\\n]+> )?${escaped}\\(`, 'gmu');
    const hits = sources.flatMap((source) => [...source.matchAll(header)].map((match) => [source, match.index]));
    assert.equal(hits.length, 1, `${name} 应当在 ui/** 里恰好声明一次，实际 ${hits.length} 处`);
    const [source, start] = hits[0];
    // 块体函数以顶格 `}` 收尾、多行参数表以顶格 `)` 收尾，这两种顶格行仍属本声明。
    const next = /\n(?=[^\s)}])/gu;
    next.lastIndex = start;
    const end = next.exec(source)?.index ?? source.length;
    return source.slice(start, end);
  }).join('\n');
}

test('Android 排版间距落在 2px 栅格上', () => {
  const dir = path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile');
  const files = [];
  (function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const child = path.join(current, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.name.endsWith('.kt')) files.push(child);
    }
  })(dir);
  assert.ok(files.length >= 5, `安卓源码扫描到的文件太少：${files.length}`);
  const relative = (file) => path.relative(dir, file).split(path.sep).join('/');

  // T10.173 §3.6 / T10.177：改为 4dp 基础栅格，2dp 半格只能经 LedgerSpace.hairline（标题沿用旧名，便于按名定位）。
  // 新规则按路径逐步生效：A0 先管 ui/foundation/**；A1–A10 各自完成后把自己的路径加进 STRICT_GRID_PATHS，
  // A10 覆盖全部 mobile/** 后删掉下面的过渡期旧规则与 PENDING。
  const STRICT_GRID_PATHS = ['ui/foundation/'];
  const isStrict = (file) => STRICT_GRID_PATHS.some((prefix) => relative(file).startsWith(prefix));
  assert.ok(files.some(isStrict), `新规则的路径一个文件都没扫到：${STRICT_GRID_PATHS.join('、')}`);

  // ——新规则——间距（padding / spacedBy / Spacer / offset）与尺寸（size / width / height 系列）的 dp 字面量
  // 只能是 0 或 4 的倍数，其余写 LedgerSpace / LedgerSize 常量；厚度（border / BorderStroke / Stroke / drawLine /
  // strokeWidth / thickness）一律不许写 dp 字面量，只能用 LedgerStroke。字面量按「最内层还没闭合的调用」归类，
  // 跨行的调用同样认得出；旧规则那种「附近几行有没有 divider 字样就放行」的启发式在这里不用——
  // 同一个 1dp 放在不同位置结果不同，守不住。
  const SPACING_CALLS = new Set(['padding', 'absolutePadding', 'paddingFromBaseline', 'PaddingValues', 'spacedBy', 'Spacer', 'offset', 'absoluteOffset']);
  const SIZE_CALLS = new Set(['size', 'width', 'height', 'widthIn', 'heightIn', 'sizeIn', 'requiredSize', 'requiredWidth',
    'requiredHeight', 'requiredSizeIn', 'requiredWidthIn', 'requiredHeightIn', 'defaultMinSize']);
  const THICKNESS_CALLS = new Set(['border', 'BorderStroke', 'Stroke', 'drawLine']);
  const THICKNESS_KEYS = new Set(['strokeWidth', 'thickness']);
  // T10.177 评审 P3-4：圆角与绘制代码里的 `.dp.toPx()` 同样只能走令牌（LedgerRadius / LedgerSpace / LedgerSize / LedgerStroke）。
  const RADIUS_CALLS = new Set(['RoundedCornerShape', 'AbsoluteRoundedCornerShape', 'CutCornerShape', 'CornerRadius']);
  const RADIUS_KEYS = new Set(['cornerRadius', 'topStart', 'topEnd', 'bottomStart', 'bottomEnd']);
  // 注释与字符串换成空格（保留换行，行号不变），括号配对才不会被注释或字符串里的括号带偏。
  const codeOnly = (source) => {
    const out = [];
    let i = 0;
    const blank = (stop) => {
      out.push(source.slice(i, stop).replace(/[^\n]/gu, ' '));
      i = stop;
    };
    while (i < source.length) {
      if (source.startsWith('//', i)) blank(source.indexOf('\n', i) < 0 ? source.length : source.indexOf('\n', i));
      else if (source.startsWith('/*', i)) blank(source.indexOf('*/', i + 2) < 0 ? source.length : source.indexOf('*/', i + 2) + 2);
      else if (source.startsWith('"""', i)) blank(source.indexOf('"""', i + 3) < 0 ? source.length : source.indexOf('"""', i + 3) + 3);
      else if (source[i] === '"' || source[i] === "'") {
        let j = i + 1;
        while (j < source.length && source[j] !== source[i] && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
        blank(Math.min(j + 1, source.length));
      } else {
        out.push(source[i]);
        i += 1;
      }
    }
    return out.join('');
  };
  const enclosingCall = (code, index) => {
    let depth = 0;
    for (let i = index - 1; i >= 0; i -= 1) {
      if (code[i] === ')') depth += 1;
      else if (code[i] === '(') {
        if (depth === 0) return /(\w+)\s*$/u.exec(code.slice(Math.max(0, i - 80), i))?.[1] ?? '';
        depth -= 1;
      }
    }
    return '';
  };
  const strictOffenders = [];
  for (const file of files.filter(isStrict)) {
    const code = codeOnly(readSource(file));
    for (const match of code.matchAll(/(?<![\w.])(\d+(?:\.\d+)?)\.dp\b/gu)) {
      const value = Number(match[1]);
      const call = enclosingCall(code, match.index);
      const lineStart = code.lastIndexOf('\n', match.index) + 1;
      const key = /(\w+)\s*=(?![=>])[^=]*$/u.exec(code.slice(lineStart, match.index))?.[1];
      const where = `${relative(file)}:${code.slice(0, match.index).split('\n').length} ${match[0]}（${call || key || '?'}）`;
      if (THICKNESS_CALLS.has(call) || THICKNESS_KEYS.has(key)) {
        strictOffenders.push(`${where} — 厚度只能用 LedgerStroke.*`);
      } else if (RADIUS_CALLS.has(call) || RADIUS_KEYS.has(key)) {
        strictOffenders.push(`${where} — 圆角只能用 LedgerRadius.*`);
      } else if (code.startsWith('.toPx()', match.index + match[0].length)) {
        strictOffenders.push(`${where} — 绘制里的尺寸也要走令牌（LedgerSpace / LedgerSize / LedgerStroke / LedgerRadius）`);
      } else if ((SPACING_CALLS.has(call) || SIZE_CALLS.has(call)) && value % 4 !== 0) {
        strictOffenders.push(`${where} — 不在 4dp 栅格上（2dp 半格用 LedgerSpace.hairline）`);
      }
    }
  }
  assert.deepEqual(strictOffenders, [], `间距与尺寸不在 4dp 栅格上，或厚度、圆角、绘制尺寸没走令牌：\n  ${strictOffenders.join('\n  ')}`);

  // ——过渡期旧规则（尚未迁入新规则的路径）——原样保留：
  // T10.79 原型立了 --space-05..--space-8（2/4/8/12/16/20/24/32），Compose 这边一度是
  // 1/1.5/3/5/7/9/13/21 的临时值——同一种间隙在不同卡片里能写成 3dp、5dp、7dp 三个样子。
  // 奇数值一律视为"随手写的"，除非它是元件厚度（分隔线、进度条），那要在同一行自证。
  const spacingCall = /\b(?:padding|spacedBy|width|height|size)\s*\(\s*(?:[A-Za-z]+\s*=\s*)?(\d+(?:\.\d+)?)\.dp/gu;
  const shapeish = /RoundedCornerShape|cornerRadius|\.border\(|strokeWidth|blurRadius|elevation|CircleShape/u;
  const thickness = /divider|LinearProgressIndicator|正在刷新数据/u;
  // 已知越格、方案已定值、归属别的任务的，逐条列出；修掉（或该路径迁入新规则）后必须一并删掉这里的条目，
  // 下面会检查每条仍恰好命中一处，过期的条目不会悄悄留着变成豁免。
  const PENDING = [];
  const pendingHits = new Map(PENDING.map((item) => [item, 0]));

  const offGrid = [];
  for (const file of files.filter((candidate) => !isStrict(candidate))) {
    const lines = readSource(file).split(/\r?\n/u);
    lines.forEach((line, index) => {
      if (shapeish.test(line)) return;
      for (const match of line.matchAll(spacingCall)) {
        const value = Number(match[1]);
        if (value % 2 === 0) continue;
        // 元件厚度可以是奇数，但必须自证：要么同行画的就是分隔线，
        // 要么前后几行是进度条。1dp 的发丝线、3dp 的刷新条都属此列。
        const context = lines.slice(Math.max(0, index - 5), index + 3).join('\n');
        if (thickness.test(context)) continue;
        const pending = PENDING.find((item) => item.file === relative(file) && line.includes(item.code));
        if (pending) {
          pendingHits.set(pending, pendingHits.get(pending) + 1);
          continue;
        }
        offGrid.push(`${relative(file)}:${index + 1} ${value}dp — ${line.trim().slice(0, 70)}`);
      }
    });
  }
  assert.deepEqual(offGrid, [], `排版间距不在 2px 栅格上：\n  ${offGrid.join('\n  ')}`);
  for (const [item, hits] of pendingHits) {
    assert.notEqual(hits, 0, `PENDING 的 ${item.file} ${item.code}（归 ${item.owner}）已经不在了：修掉了（或该路径迁入了新规则）就请删除这一条`);
    assert.equal(hits, 1, `PENDING 的 ${item.file} ${item.code}（归 ${item.owner}）命中 ${hits} 处：多出来的是新写的越格值，PENDING 只豁免登记时那一处，请把新的改到栅格上`);
  }
});

test('Android 错误横幅用 onErrorContainer，三套主题成对定义', () => {
  const main = readSource(path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java',
    'com', 'jeidorf', 'tokenledger', 'mobile', 'MainActivity.kt'));

  // 会话过期那一屏，横幅底是 errorContainer，字却用了 error（本意是画在 surface 上的强调色）。
  // 真机实测 #FF6B7A on #8C1D18 只有 3.31:1——唯一说明出了什么事的那行字最不可读。
  // 坐在 container 上的文字必须用 onContainer。
  assert.match(main, /containerColor = MaterialTheme\.colorScheme\.errorContainer[\s\S]{0,600}?color = MaterialTheme\.colorScheme\.onErrorContainer/u,
    '错误横幅的文字没有用 onErrorContainer');
  assert.doesNotMatch(main, /Text\([^)]*color = MaterialTheme\.colorScheme\.error\)/u,
    'error 又被当成正文色用了；它是画在 surface 上的强调色');

  // 自定义了 error 却让容器落回 M3 默认值，两者就不再是一对，对比度无人负责。
  // T10.177（T10.173 §3.2）：三套配色移到 ui/foundation/LedgerTokens.kt，M3 ColorScheme 由
  // LedgerMaterialTheme.kt 的 ledgerColorScheme 逐槽从令牌取值。「成对」因此分两处守：三套令牌各自写了
  // errorContainer 与 onErrorContainer，且这一对过 AA；ColorScheme 把 error 一族四个槽都显式接上令牌。
  assert.doesNotMatch(main, /(?:darkColorScheme|lightColorScheme)\(|\bColorScheme\(/u, 'MainActivity.kt 又自建了一套配色，应只在 LedgerMaterialTheme.kt');
  const tokens = readAndroidTokenPalettes();
  assert.deepEqual(Object.keys(tokens).sort(), ['Dark', 'EInk', 'Light'], `应有深色/浅色/墨水屏三套配色，实际 ${Object.keys(tokens).join('、')}`);
  for (const [theme, roles] of Object.entries(tokens)) {
    assert.ok(roles.errorContainer, `${theme} 没有定义 errorContainer`);
    assert.ok(roles.onErrorContainer, `${theme} 没有定义 onErrorContainer`);
    const ratio = wcagContrast(roles.onErrorContainer, roles.errorContainer);
    assert.ok(ratio >= 4.5, `${theme} 的 onErrorContainer 落在 errorContainer 上只有 ${ratio.toFixed(2)}:1`);
  }
  const materialTheme = readSource(path.join(ANDROID_MOBILE_DIR, 'ui', 'foundation', 'LedgerMaterialTheme.kt'));
  const schemeStart = materialTheme.indexOf('fun ledgerColorScheme(c: LedgerColors): ColorScheme = ColorScheme(');
  assert.ok(schemeStart >= 0, '找不到 ledgerColorScheme');
  const scheme = materialTheme.slice(schemeStart, materialTheme.indexOf('\n)', schemeStart));
  for (const slot of ['error', 'onError', 'errorContainer', 'onErrorContainer']) {
    assert.match(scheme, new RegExp(`\\n {4}${slot} = c\\.${slot === 'error' ? 'danger' : slot},?\\n`, 'u'), `ColorScheme 的 ${slot} 没有接上对应令牌`);
  }
  assert.match(materialTheme, /colorScheme = ledgerColorScheme\(LedgerPalettes\.of\(appearance\)\)/u, '三套外观没有都经 ledgerColorScheme');
});

test('Android 挂件与正文共用同一套配色', () => {
  const p = (...parts) => path.join(process.cwd(), 'apps', 'android', 'app', 'src', ...parts);
  const MOBILE = ['main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile'];
  const widgetTheme = readSource(p(...MOBILE, 'widget', 'WidgetTheme.kt'));
  const widgetUi = readSource(p(...MOBILE, 'widget', 'TokenLedgerWidget.kt'));

  // 挂件是同一套色的另一份实现。改正文而漏掉挂件，两边就会分叉——
  // 对比度整改时正好踩到：faint 在正文改了，挂件还留着旧值。
  // T10.177（T10.173 §3.1「规则」）：挂件不再有自己的色值，深浅两套直接取 LedgerTokens 的 LedgerPalettes，
  // 与正文是同一个对象。原先「两份拷贝逐项相等」的比对随之删除（已没有第二份可比），改为守住「没有第二份」：
  // WidgetTheme.kt 里不许出现任何 0x 色值字面量，每个 *Color 都直接取令牌。
  assert.doesNotMatch(widgetTheme, /0x[0-9A-Fa-f]{6}/u, 'WidgetTheme.kt 又出现了色值字面量，色值只许写在 LedgerTokens.kt');
  assert.doesNotMatch(widgetTheme, /\bpick\(/u, '挂件又出现了自己的 pick(day, night) 色板');
  assert.match(widgetTheme, /private val tokens: LedgerColors = if \(night\) LedgerPalettes\.Dark else LedgerPalettes\.Light/u,
    '挂件没有从 LedgerPalettes 取色');
  const colors = [...widgetTheme.matchAll(/^ {4}val (\w+Color): Color = (.+)$/gmu)];
  assert.ok(colors.length >= 10, `挂件配色解析失败：只读到 ${colors.length} 项`);
  for (const [, name, source] of colors) {
    assert.match(source, /^tokens\.\w+$/u, `挂件的 ${name} 没有直接取令牌：${source}`);
  }

  // 色值每个角色只许写一处：ColorProvider 与 Argb 都必须从 *Color 派生。
  const providers = [...widgetTheme.matchAll(/^ {4}val (\w+): ColorProvider = (.+)$/gmu)];
  assert.ok(providers.length >= 10, `挂件 ColorProvider 解析失败：只读到 ${providers.length} 项`);
  for (const [, name, source] of providers) {
    assert.match(source, /^ColorProvider\(\w+Color\)$/u, `挂件 ColorProvider ${name} 不是从单一色源派生：${source}`);
  }
  const argbs = [...widgetTheme.matchAll(/^ {4}val (\w+Argb): Int = (.+)$/gmu)];
  assert.ok(argbs.length >= 5, `挂件圆环位图色解析失败：只读到 ${argbs.length} 项`);
  for (const [, name, source] of argbs) {
    assert.match(source, /^\w+Color\.toArgb\(\)$/u, `挂件 ${name} 不是从 *Color 派生（圆环与进度条会分色）：${source}`);
  }
  assert.match(widgetUi, /faintArgb\(\): Int = faintColor\.toArgb\(\)/u, 'faintArgb 又抄了一份色值');

  // A0 验收（T10.173 §8.1）：除墨水屏灰阶与海报渲染器的艺术色外，色值只出现在 LedgerTokens.kt。
  // 墨水屏灰阶必须是不透明、无色相（R = G = B）的灰，并且就在「墨水屏为真」的分支里。
  // T10.177 评审 P3-1 收紧了两处：
  // ① 旧写法只看前两行有没有 EInk 字样，`if (palette.isEInk) Color(0xFF000000) else Color(0xFF9E9E9E)` 的
  //    非墨水屏灰因此被放行。现在只认 `if (…isEInk[ && …]) <这里>`、`if (…isEInk) {` 块内、`isEInk -> <这里>`（同一行）：
  //    isEInk 被取反，或它与字面量之间隔着 else、}、||、另一个 ->，都不算；
  // ② 命名色（Color.White / Color.Black 等、Color(red = …)、Color(0.5f, …)、android.graphics.Color）一并扫描，
  //    墨水屏分支之外刻意保留的逐条登记在 NAMED_COLOR_ALLOWED，写明理由或归属。
  const mobileFiles = [];
  (function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const child = path.join(current, entry.name);
      if (entry.isDirectory()) walk(child);
      else if (entry.name.endsWith('.kt')) mobileFiles.push(child);
    }
  })(ANDROID_MOBILE_DIR);
  // 海报渲染器有自己的一套「印刷」配色（纸/墨/印金），与 App 主题无关；
  // ADR-ARCH-080 把它的画布原语拆到 SharePosterCanvasPrimitives.kt，豁免要跟着扩。
  const COLOR_SOURCE_EXEMPT = new Set([
    'ui/foundation/LedgerTokens.kt',
    'share/SharePosterRenderer.kt',
    'share/SharePosterCanvasPrimitives.kt',
  ]);
  const stripComments = (source) => source
    .replace(/\/\*[\s\S]*?\*\//gu, (block) => block.replace(/[^\n]/gu, ' '))
    .replace(/\/\/[^\n]*/gu, (line) => ' '.repeat(line.length));
  const einkTrueBranch = (code, at) => {
    const window = code.slice(Math.max(0, at - 240), at);
    const marker = window.lastIndexOf('isEInk');
    if (marker < 0 || /!\s*(?:[\w.]+\.)?$/u.test(window.slice(0, marker))) return false;
    const between = window.slice(marker + 'isEInk'.length);
    if (/\belse\b|\}|\|\|/u.test(between)) return false;
    if (/^\s*->/u.test(between)) return !between.includes('\n');
    const condition = /^\s*(?:&&[^\n]*?)?\)\s*(\{)?/u.exec(between);
    if (!condition) return false;
    const rest = between.slice(condition[0].length);
    if (rest.includes('->')) return false;
    return condition[1] ? (rest.match(/\n/gu) ?? []).length <= 3 : !between.includes('\n');
  };
  const GREY_NAMED = new Set(['White', 'Black', 'Gray', 'Grey', 'DarkGray', 'LightGray']);
  const COLOR_USE = /\bColor\(0x([0-9A-Fa-f]+)\)|\bColor\.(White|Black|Red|Green|Blue|Gray|Grey|DarkGray|LightGray|Yellow|Cyan|Magenta)\b|\bColor\(\s*(?:red|green|blue|alpha)\s*=|\bColor\(\s*(?!0x)\d|\bColor\.(?:parseColor|rgb|argb|valueOf)\(|\bandroid\.graphics\.Color\.\w+/gu;
  const strayColors = [];
  for (const file of mobileFiles) {
    const rel = path.relative(ANDROID_MOBILE_DIR, file).split(path.sep).join('/');
    if (COLOR_SOURCE_EXEMPT.has(rel)) continue;
    const raw = readSource(file);
    const code = stripComments(raw);
    const lines = raw.split('\n');
    for (const match of code.matchAll(COLOR_USE)) {
      const [literal, argb, named] = match;
      const channels = argb?.length === 8 ? [0, 2, 4, 6].map((at) => argb.slice(at, at + 2).toUpperCase()) : null;
      const grey = channels
        ? channels[0] === 'FF' && channels[1] === channels[2] && channels[2] === channels[3]
        : GREY_NAMED.has(named);
      if (grey && einkTrueBranch(code, match.index)) continue;
      const line = code.slice(0, match.index).split('\n').length;
      strayColors.push({ rel, line, text: lines[line - 1].trim(), literal });
    }
  }
  // 墨水屏分支之外刻意保留的命名色：按声明或按原样代码登记，每条必须恰好命中登记的处数——
  // 多了是新写的色值，少了说明已经修掉，请删除这一条。
  const NAMED_COLOR_ALLOWED = [
    { file: 'share/SharePosterUi.kt', declaration: 'SharePosterFullscreenPreview', hits: 6, why: '海报全屏看图：黑底、白字、白图标、按下时的白底，是看图器惯例，与外观无关' },
    { file: 'ui/ambient/LowPowerDisplayScreen.kt', code: 'if (appearance == LedgerAppearance.Dark) Color.White else Color.Black', hits: 2, owner: 'A7（息屏刷新闪屏的反色块）' },
    { file: 'ui/charts/TrendChartCanvas.kt', code: 'if (palette.isEInk) Color.Black else Color.White', hits: 1, owner: 'A3（读数点内芯的白色改取令牌）' },
  ];
  const declarationRange = (rel, name) => {
    const lines = readSource(path.join(ANDROID_MOBILE_DIR, rel)).split('\n');
    const start = lines.findIndex((line) => new RegExp(`^(?:(?:private|internal|public) )?fun ${name}\\(`, 'u').test(line));
    if (start < 0) return null;
    const end = lines.findIndex((line, index) => index > start && /^[^\s)}]/u.test(line));
    return [start + 1, end < 0 ? lines.length + 1 : end + 1];
  };
  let unexplained = strayColors;
  for (const entry of NAMED_COLOR_ALLOWED) {
    const range = entry.declaration ? declarationRange(entry.file, entry.declaration) : null;
    assert.ok(!entry.declaration || range, `NAMED_COLOR_ALLOWED：${entry.file} 里找不到 ${entry.declaration}，请更新这一条`);
    const covered = unexplained.filter((item) => item.rel === entry.file
      && (range ? item.line >= range[0] && item.line < range[1] : item.text.includes(entry.code)));
    const label = `${entry.file} ${entry.declaration ?? entry.code}（${entry.why ?? `归 ${entry.owner}`}）`;
    assert.notEqual(covered.length, 0, `登记的命名色 ${label} 已经不在了：修掉了就请删除这一条`);
    assert.equal(covered.length, entry.hits, `登记的命名色 ${label} 应命中 ${entry.hits} 处，实际 ${covered.length}：多出来的是新写的色值，请改取令牌`);
    unexplained = unexplained.filter((item) => !covered.includes(item));
  }
  assert.deepEqual(unexplained.map((item) => `${item.rel}:${item.line} ${item.literal}`), [],
    `色值只许写在 LedgerTokens.kt（墨水屏灰阶只许在墨水屏为真的分支里）：\n  ${unexplained.map((item) => `${item.rel}:${item.line} ${item.literal}`).join('\n  ')}`);

  // 预览与截图夹具曾各自手抄一份，而且已经漂移过（夹具的 error 是 #D93025，
  // 挂件真身画的是 #B3261E）——那些截图验的是夹具自己的颜色，真身回归照样绿。
  // 两处都必须从 WidgetColors 取色。
  const fixtures = [
    ['挂件设计预览', p('debug', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile', 'widget', 'WidgetDesignPreview.kt')],
    ['挂件截图夹具', p('screenshotTest', 'kotlin', 'com', 'jeidorf', 'tokenledger', 'mobile', 'widget', 'WidgetLauncherScreenshotTest.kt')],
  ];
  for (const [label, file] of fixtures) {
    const source = readSource(file);
    assert.match(source, /WidgetColors\(/u, `${label}没有从 WidgetColors 取色`);
    for (const role of ['muted', 'faint', 'text', 'danger', 'amber', 'blue', 'ink', 'accent']) {
      assert.doesNotMatch(source, new RegExp(`\\b${role}\\s*=\\s*(?:if\\s*\\([^)]*\\)\\s*)?Color\\(0x`, 'u'),
        `${label}又把 ${role} 写成了自己的色值字面量`);
    }
  }
  // T10.177 评审 P2-2：上面只查八个角色，截图夹具的容器底色因此停在旧值（#08090C / #F4F4F7），
  // 75 张 Launcher 参考图都不是生产外观。夹具里不许再有任何色值字面量，容器底色取 WidgetColors。
  const launcherFixture = readSource(fixtures[1][1]);
  assert.doesNotMatch(launcherFixture, /Color\(0x/u, '挂件截图夹具又写了色值字面量，应从 WidgetColors 取');
  assert.match(launcherFixture, /\.background\(palette\.backgroundColor,/u, '挂件截图夹具的容器底色没有取 WidgetColors 的 backgroundColor');
});

test('Android 额度条按剩余量着色，与原型同一套阈值', () => {
  const logic = readAndroidLogicSources();
  const androidUi = readAndroidDashboardUi();

  // 原型 T10.79 就改成按剩余量分档了，Compose 一直停在厂商状态色：
  // `if (healthy) palette.blue else palette.amber`——healthy 说的是「这个来源能不能
  // 读到数」，于是 3% 和 95% 同样是蓝色。
  // T10.152（D4）把阈值从与 T10.79 原型逐字一致的 15/40 统一改为与桌面
  // `quotaOverview.ts`/Android 小组件 `widgetAvailabilityBand` 一致的 20/50；
  // 原型 `AndroidDashboardPrototype.tsx` 与其上方 `quotaSeverity(...)` 断言
  // 已由 T10.161（a6f6d8cb）同步为 20/50，四端阈值一致。
  assert.match(logic, /remainingPercent < 20\.0 -> QuotaSeverity\.Critical/u, '严重度阈值与三端统一值分叉');
  assert.match(logic, /remainingPercent < 50\.0 -> QuotaSeverity\.Warning/u, '严重度阈值与三端统一值分叉');

  // 旧切片从 v2SeverityColor 切到 v2RelativeReset，正好覆盖配色函数与 V2QuotaProgressBar 两个声明。
  const bar = androidUiDeclaration('v2SeverityColor', 'V2QuotaProgressBar');
  assert.ok(bar.length > 0, '找不到额度进度条实现');
  assert.match(bar, /val severity = quotaSeverityForFraction\(fraction\)/u, '进度条没有按剩余量分档');
  // 分档算出来还得真的用上：颜色必须来自 v2SeverityColor，且条身不许再出现厂商色。
  assert.match(bar, /else v2SeverityColor\(palette, severity\)/u, '进度条算了档位却没拿它着色');
  assert.doesNotMatch(bar, /palette\.(?:blue|violet)\b/u, '进度条又用回了厂商色');
  assert.doesNotMatch(bar, /QuotaProviderStatus|QuotaWindowStatus/u, '进度条又开始看供应商状态着色');
  assert.match(bar, /animateColorAsState\([\s\S]{0,300}?label = "quotaProgressColor"/u, '档位切换缺少过渡');

  // 颜色不是唯一线索：墨水屏无色相，色觉障碍读不出红——见底那一档另外描边。
  assert.match(bar, /palette\.isEInk -> palette\.text/u, '墨水屏仍在用色相表达档位');
  assert.match(bar, /severity == QuotaSeverity\.Critical && !degraded[\s\S]{0,160}?Modifier\.border/u,
    '见底档缺少非颜色线索');
  // 读屏也要听得到同一件事。
  // 档位名走资源（ADR-ARCH-375）：整句模板是 `%1$s（%2$s）`。
  assert.match(androidUi, /severity[\s\S]{0,200}?R\.string\.quota_value_with_severity[\s\S]{0,120}?it\.labelRes/u, '读屏描述里没有档位名');
  // 档位名进了资源（ADR-ARCH-375），锚点改成资源 id 的顺序。
  assert.match(
    logic,
    /Healthy\(R\.string\.quota_severity_healthy\),\s*Warning\(R\.string\.quota_severity_warning\),\s*Critical\(R\.string\.quota_severity_critical\)/u
  );
});

test('Claude 接入方式给出完整可粘贴的 statusLine 对象与目标文件路径', () => {
  const quota = readQuotaSectionWithCopy();
  const commands = readBackendSources();

  // 后端必须能产出带 statusLine 外层与 type 的完整对象，而不只是 "command" 片段。
  assert.match(commands, /fn statusline_settings_block/u);
  assert.match(commands, /"statusLine": \{ "type": "command", "command": shell_command \}/u);
  // 目标文件路径要算出来给用户，而不是让他猜 ~ 在哪。
  assert.match(commands, /fn claude_settings_file_path/u);
  assert.match(commands, /\.join\("\.claude"\)\.join\("settings\.json"\)/u);

  // 前端复制的必须是完整对象。
  assert.match(quota, /const claudeStatuslineBlock = claudeSetup\?\.settingsBlock/u);
  assert.match(quota, /navigator\.clipboard\.writeText\(claudeStatuslineBlock\)/u);
  assert.match(quota, /复制完整配置/u);
  assert.match(quota, /t\('qs\.claude\.manualMergeInto', \{ path: claudeSetup\.settingsPath \}\)/u);
  assert.match(quota, /'qs\.claude\.manualMergeInto': '把下面这段合并进 \{path\}/u);
});

test('额度来源状态卡五种状态各有文案与色调，Claude 没接上时直说（T10.283）', () => {
  const quota = readQuotaSectionWithCopy();
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));

  assert.match(quota, /statusLineWired/u);
  for (const [state, tone] of [['not-installed', 'pending'], ['needs-authorization', 'waiting'], ['connected', 'ready'], ['login-required', 'waiting'], ['read-failed', 'blocked']]) {
    assert.ok(quota.includes(`'${state}': '${tone}'`) || quota.includes(`${state}: '${tone}'`), `状态缺少色调：${state}`);
    assert.ok(css.includes(`.quota-setup-stage-${tone}`), `样式缺少档位：${tone}`);
  }
  // 颜色不能是唯一线索：文案本身已经把状态说清。
  for (const label of ['未安装', '待授权', '已连接', '需在原应用登录', '读取失败（保留旧值）']) {
    assert.ok(quota.includes(label), `状态缺少文案：${label}`);
  }
  // 没接上时必须直说，而不是让用户对着陈旧值干等。
  assert.match(quota, /还没接入 Claude Code，用下方「一键接入」完成。/u);
});

test('内置 /usage 探针在 Windows 上认得 npm 生成的 shim 并列出实际候选', () => {
  const rust = readQuotaBackendSources();
  const quota = readQuotaSectionWithCopy();

  // npm 在 Windows 上只生成 claude / claude.cmd / claude.ps1，没有 .exe；
  // 此前只找 .exe，等于把用户 PATH 里真正在用的 CLI 整个跳过。
  assert.match(rust, /&\["claude\.exe", "claude\.cmd", "claude\.bat", "claude\.ps1"\]/u);
  // 批处理与 PowerShell 脚本不能直接 CreateProcess，必须由解释器调起。
  assert.match(rust, /fn claude_pty_launch/u);
  assert.match(rust, /"cmd" \| "bat" =>/u);
  assert.match(rust, /"ps1" =>/u);
  assert.match(rust, /fn claude_pty_command/u);
  // 候选要能透出到界面，否则用户看到失败也不知道探针在找什么。
  assert.match(rust, /pub\(crate\) fn claude_cli_candidate_paths/u);
  assert.match(quota, /cliCandidates/u);
  assert.match(quota, /本机找不到 Claude CLI，内置 \/usage 无法工作/u);
});

test('Prompt 缓存概览与节省头部保持单行两端对齐，避免副标题掉入第二行', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  assert.match(css, /\.cache-flow-panel \.panel-header\s*\{[\s\S]*display:\s*flex;[\s\S]*align-items:\s*center;[\s\S]*justify-content:\s*space-between;/);
  assert.match(css, /\.cache-flow-panel \.panel-title\s*\{[\s\S]*margin-bottom:\s*0;/);
});

test('弹窗与模态遮罩使用 Portal 挂载至根节点并保持最高层级，防止被侧边栏遮挡', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'index.css'));
  const modelsDevSource = readSource(path.join(process.cwd(), 'src', 'components', 'ModelsDevImportDialog.tsx'));
  const dashboardPrefSource = readSource(path.join(process.cwd(), 'src', 'components', 'DashboardDisplayPreferencesDialog.tsx'));
  const confirmSource = readSource(path.join(process.cwd(), 'src', 'components', 'ConfirmDialog.tsx'));

  // 模态遮罩用对话框层，确认框再高一档。
  assert.match(css, /\.modal-overlay\s*\{[\s\S]*z-index:\s*var\(--z-modal\);/);
  assert.match(css, /\.confirm-overlay\s*\{[\s\S]*z-index:\s*calc\(var\(--z-modal\) \+ 2\);/);
  // macOS app-main 不人为限定在低层叠上下文（z-index: 1）
  assert.doesNotMatch(css, /:root\[data-platform='macos'\] \.app-main\s*\{[^}]*z-index:/);

  // 设置页与首页弹窗均使用 createPortal 挂载至 document.body
  assert.match(modelsDevSource, /createPortal\(dialog,\s*document\.body\)/);
  assert.match(dashboardPrefSource, /createPortal\(dialog,\s*document\.body\)/);
  assert.match(confirmSource, /createPortal\(dialog,\s*document\.body\)/);
});
// T10.115 replaces the long-page scrollspy with one visible settings destination.
// Rendering, focus, history and retained form state are exercised in SettingsTab.test.tsx.
test('settings destinations stay reachable through user language and unique stable hashes', () => {
  // 评审 I11：「备份与同步」从「数据与帮助」里拆出来独立成区，共十个分区。
  assert.equal(new Set(SETTINGS_DESTINATIONS.map((item) => item.id)).size, 10);
  assert.equal(findSettingsDestinations('WebDAV')[0].id, 'settings-backup');
  assert.equal(findSettingsDestinations('')[0].id, 'settings-scan');
  assert.equal(findSettingsDestinations('壁纸')[0].id, 'settings-wallpaper');
  assert.equal(findSettingsDestinations('不存在的设置关键词').length, 0);
  // T10.123：两块挂件此前没有目录条目，用户搜「挂件」什么都搜不到，
  // 只能靠翻「扫描与启动」碰运气；壁纸这种更边缘的功能反而有独立分区。
  assert.equal(findSettingsDestinations('挂件')[0].id, 'settings-widget');
  assert.equal(findSettingsDestinations('小组件')[0].id, 'settings-widget');
  // U-112：模型接入总开关有独立分区，搜「网关」直达。
  assert.equal(findSettingsDestinations('网关')[0].id, 'settings-model-access');
  // 预算与超支提醒有独立分区，搜「预算」「超支」直达。
  assert.equal(findSettingsDestinations('预算')[0].id, 'settings-budget');
  assert.equal(findSettingsDestinations('超支')[0].id, 'settings-budget');
  // T10.272（U-99）：旧「API 配置」分区已下线，由侧栏模型接入四页取代。
  assert.equal(findSettingsDestinations('API endpoint').length, 0);
  assert.ok(!SETTINGS_DESTINATIONS.some((item) => item.id === 'settings-api-profiles'));
});

test('两块桌面挂件有唯一的名字，侧栏不再重复托盘的点击入口', () => {
  const sidebar = readSource(path.join(process.cwd(), 'src', 'components', 'Sidebar.tsx'));
  const app = readSource(path.join(process.cwd(), 'src', 'App.tsx'));
  const widgetSection = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'WidgetSection.tsx'));
  const scanSection = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'ScanStartupSection.tsx'));
  const nativeSource = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'tray.rs'));

  // 侧栏那个按钮只调 show_widget_window，与单击托盘图标完全等价，且方向是反的：
  // 挂件的用处是主窗口没开时扫一眼，从开着的主窗口里召唤它没有意义。
  assert.doesNotMatch(sidebar, /onOpenWidget/);
  assert.doesNotMatch(app, /show_widget_window/);

  // 三个开关全部迁到独立分区，「扫描与启动」只留托盘图标自身的菜单栏文字。
  for (const key of ['tray_hover_widget_enabled', 'widget_open_at_startup', 'desktop_widget_enabled']) {
    assert.match(widgetSection, new RegExp(key));
    assert.doesNotMatch(scanSection, new RegExp(key));
  }
  assert.match(scanSection, /tray_text_enabled/);

  // 命名收口：弹层一律叫「托盘挂件」，常驻那块一律叫「桌面小组件」。
  // widget_open_at_startup 打开的是前者，旧文案「启动时显示桌面挂件」指错了对象。
  // 文案归 i18n（ADR-ARCH-115）：断言用的是哪条键。
  assert.match(widgetSection, /widgetSection\.popover\.cardTitle/);
  assert.match(widgetSection, /widgetSection\.desktop\.cardTitle/);
  assert.match(widgetSection, /widgetSection\.popover\.pinOnLaunch\.label/);
  // 只禁 JSX 上的旧标签；正文注释里为了说明这次改名，仍要允许提到旧文案。
  assert.doesNotMatch(widgetSection, /label="启动时显示桌面挂件"/);
  assert.match(nativeSource, /"显示 \/ 隐藏托盘挂件"/);
  assert.match(nativeSource, /const DESKTOP_WIDGET: Text = Text::new\(\s*"桌面小组件（长驻桌面）",/);
  assert.match(nativeSource, /CheckMenuItemBuilder::with_id\(\s*"desktop-widget",\s*DESKTOP_WIDGET\.get\(\),?\s*\)/);
});

test('两块挂件各存一份内容配置，取值与 Rust 侧的闭合集合逐字对齐', () => {
  const rust = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'settings.rs'));
  const rustWindow = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'widget_window.rs'));
  const types = readSource(path.join(process.cwd(), 'src', 'types.ts'));
  const config = readSource(path.join(process.cwd(), 'src', 'utils', 'widgetConfig.ts'));
  const widgetView = readSource(path.join(process.cwd(), 'src', 'components', 'WidgetView.tsx'));
  // 四种板式的渲染分支在 LedgerCard.tsx（T10.192 起），WidgetView.tsx 只传 layout 下去（P3-6）。
  const ledgerCard = readSource(
    path.join(process.cwd(), 'src', 'components', 'widget', 'LedgerCard.tsx'));
  const widgetSection = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'WidgetSection.tsx'));

  // 前后端用同一组字符串；任一边加了取值而另一边没加，这里就红。
  assert.ok(rust.includes('pub const WIDGET_LAYOUTS: [&str; 6] = ["usage", "combo", "quota", "compact", "routing", "panel"];'));
  // 托盘挂件默认「托盘面板」，两端同一个值；托盘数字的两种取值同样逐字对齐。
  assert.ok(rust.includes('pub const DEFAULT_POPOVER_LAYOUT: &str = "panel";'));
  assert.ok(config.includes("const DEFAULT_POPOVER_LAYOUT: WidgetLayout = 'panel';"));
  assert.ok(rust.includes('pub const TRAY_TEXT_METRICS: [&str; 2] = ["cost", "quota"];'));
  assert.ok(rust.includes('pub const WIDGET_THEMES: [&str; 3] = ["system", "light", "dark"];'));
  assert.ok(rust.includes('pub const WIDGET_RANGES: [&str; 3] = ["today", "week", "month"];'));
  assert.deepEqual(WIDGET_LAYOUTS.map((item) => item.id), ['usage', 'combo', 'quota', 'compact', 'routing', 'panel']);
  assert.deepEqual(WIDGET_THEMES.map((item) => item.id), ['system', 'light', 'dark']);
  assert.deepEqual(WIDGET_RANGES.map((item) => item.id), ['today', 'week', 'month']);
  // 写盘的是自由字符串（旧版本、手改文件、未来新取值都可能出现），
  // 必须在 sanitized() 一次性收敛，而不是到四处渲染点各写一遍兑底。
  assert.ok(rust.includes('fn sanitize_enum(value: &str, allowed: &[&str], fallback: &str) -> String'));

  for (const surface of ['popover', 'desktop']) {
    for (const field of ['layout', 'theme', 'range', 'provider']) {
      const key = `widget_${surface}_${field}`;
      assert.ok(rust.includes(`pub ${key}:`), `settings.rs 缺字段 ${key}`);
      assert.ok(types.includes(`${key}:`), `types.ts 缺字段 ${key}`);
      assert.ok(config.includes(`'${key}'`), `widgetConfig.ts 缺键 ${key}`);
    }
  }

  // 托盘挂件与桌面小组件各读各的：一块改板式不能拖动另一块。
  assert.equal(
    widgetConfigFromSettings({ widget_popover_layout: 'compact', widget_desktop_layout: 'quota' }, 'popover').layout,
    'compact');
  assert.equal(
    widgetConfigFromSettings({ widget_popover_layout: 'compact', widget_desktop_layout: 'quota' }, 'desktop').layout,
    'quota');
  // 未知取值回落各自的默认，不能渲染成空白：托盘挂件是「托盘面板」，桌面小组件是「用量详情」。
  assert.equal(widgetConfigFromSettings({ widget_popover_layout: 'multi_ring' }, 'popover').layout, 'panel');
  assert.equal(widgetConfigFromSettings({ widget_desktop_layout: 'multi_ring' }, 'desktop').layout, 'usage');

  // 钉住的来源读不到时给空集合并报缺。Android 的 widgetLayoutProviders
  // 用 `?: providers` 兜底，结果钉在单一来源上的小组件在该来源掉线后
  // 开始显示别人的额度，用户完全看不出换了对象。
  const readable = [{ providerId: 'anthropic-claude-consumer', remaining: 13 }];
  assert.deepEqual(selectWidgetQuota(readable, 'openai-codex-local'),
    { highlights: [], pinnedMissing: true });
  assert.deepEqual(selectWidgetQuota(readable, null),
    { highlights: readable, pinnedMissing: false });

  // 旧实现把范围写进 localStorage，两块挂件共用一个键：
  // 在托盘挂件里切到本周，桌面小组件下次打开也跟着变。
  assert.ok(!widgetView.includes('tokenledger:widget-range'));
  assert.ok(widgetView.includes("widgetConfigFromSettings(await invoke<AppSettings>('get_settings'), mode)"));
  assert.ok(widgetView.includes("listen('settings-updated'"));
  // 窗口按板式定尺寸（T10.193）：Rust `widget_card_size` 与 cardModel.ts `widgetCardSize` 同一张表，
  // 两边一致由 Rust 单测 widget_card_size_matches_cardmodel_ts_widget_card_size 守着；换板式时贴着最近的角缩放。
  assert.ok(rustWindow.includes('pub fn widget_card_size(surface: &str, layout: &str) -> (f64, f64)'));
  assert.ok(rustWindow.includes('pub fn resize_anchored_to_nearest_corner('));
  for (const layout of WIDGET_LAYOUTS) {
    // 真正的板式分支在 LedgerCard.tsx；这里查 WidgetView.tsx 曾经空转过一轮，删分支也不会变红（P3-6）。
    // 「实时路由」「托盘面板」不是账本卡片，分支在 WidgetView.tsx 与设置页预览里，画的是 RoutingCard / PanelCard。
    if (layout.id === 'routing' || layout.id === 'panel') continue;
    assert.ok(ledgerCard.includes(`layout === '${layout.id}'`) || layout.id === 'usage',
      `LedgerCard 没有渲染分支 ${layout.id}`);
  }
  assert.ok(widgetView.includes("layout === 'routing' ? (") && widgetView.includes('<RoutingCard'), 'WidgetView 没有渲染「实时路由」分支');
  const widgetPreview = readSource(path.join(process.cwd(), 'src', 'components', 'widget', 'WidgetPreview.tsx'));
  assert.ok(widgetPreview.includes("config.layout === 'routing'") && widgetPreview.includes('<RoutingCard'), '设置页预览没有「实时路由」分支');
  assert.ok(widgetView.includes("layout === 'panel' ? (") && widgetView.includes('<PanelCard'), 'WidgetView 没有渲染「托盘面板」分支');
  assert.ok(widgetPreview.includes("config.layout === 'panel'") && widgetPreview.includes('<PanelCard'), '设置页预览没有「托盘面板」分支');

  // T10.123 的「暂不可自定义」占位卡已经兑现，不能再留在页上。
  assert.ok(!widgetSection.includes('暂不可自定义'));
  assert.ok(widgetSection.includes('widgetSettingKeys'));
});

test('托盘悬停要先停留才弹出，停留时长两端同源', () => {
  const settingsRs = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'settings.rs'));
  const widgetRs = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'widget_window.rs'));
  const trayRs = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'tray.rs'));
  const types = readSource(path.join(process.cwd(), 'src', 'types.ts'));
  const widgetSection = readSource(
    path.join(process.cwd(), 'src', 'components', 'settings', 'WidgetSection.tsx'));

  // T10.125：Enter 事件此前直接 show，托盘图标只有十几像素宽，鼠标去点旁边的图标
  // 或滑向右下角都会扫过它，于是「路过」被当成「想看」，一块 340x440 的窗口就弹了出来。
  assert.ok(widgetRs.includes('pub fn popover_should_show(tray_hovered: bool, visible: bool) -> bool'));
  assert.ok(widgetRs.includes('dwell_ms: u64,'));
  assert.ok(widgetRs.includes('std::thread::sleep(Duration::from_millis(dwell_ms));'));
  // 离开图标与显式关闭都必须作废还没到点的弹出，否则鼠标划走后它还会自己冒出来。
  assert.ok(widgetRs.includes('state.cancel_pending_show();'));

  // 默认值与上限只写一处（settings.rs），前端与托盘回退路径都引用它。
  assert.ok(settingsRs.includes('pub const DEFAULT_TRAY_HOVER_DELAY_MS: u64 = 450;'));
  assert.ok(settingsRs.includes('pub const TRAY_HOVER_DELAY_MAX_MS: u64 = 2000;'));
  assert.ok(trayRs.includes('.unwrap_or((true, settings::DEFAULT_TRAY_HOVER_DELAY_MS));'));
  assert.equal(DEFAULT_TRAY_HOVER_DELAY_MS, 450);
  assert.equal(TRAY_HOVER_DELAY_MAX_MS, 2000);
  assert.ok(types.includes('tray_hover_delay_ms: 450,'));

  // 手改过的设置文件可能写出任意数字；夹回区间而不是渲染空白或无限等待。
  assert.equal(parseTrayHoverDelay(-1), 0);
  assert.equal(parseTrayHoverDelay(99999), TRAY_HOVER_DELAY_MAX_MS);
  assert.equal(parseTrayHoverDelay('450'), DEFAULT_TRAY_HOVER_DELAY_MS);
  // 默认值必须落在给出的选项里，否则下拉框一打开就是「自定义」。
  assert.ok(TRAY_HOVER_DELAY_CHOICES.some((item) => item.ms === DEFAULT_TRAY_HOVER_DELAY_MS));
  assert.deepEqual(TRAY_HOVER_DELAY_CHOICES.map((item) => item.ms), [0, 250, 450, 900]);
  assert.ok(widgetSection.includes("widgetSection.popoverDelay.aria"));
});

test('Android 空图表说人话，不画占位横线', () => {
  const chart = withoutComments(androidUiDeclaration('V2TrendChart'));
  assert.ok(chart.length > 0, '找不到趋势图实现');

  // 真机首屏抓到的：没有数据时这张图在正中横一条 divider 色的线，其余 82dp 全空。
  // 看上去不是「暂无数据」，是「这里渲染坏了」。而且零基线在底部，画在正中也不对。
  assert.doesNotMatch(chart, /current\.isEmpty\(\)[\s\S]{0,200}?drawLine\(palette\.divider/u,
    '空图表又开始画占位横线');

  // 空态说明不许再跟 honestEmptyState 绑定：七个调用点里只有洞察页那一个传 true，
  // 于是概览与摆件的同一张图什么都不写。有没有数据是图自己的事，与调用点无关。
  assert.match(chart, /if \(emptyMessage != null && current\.isEmpty\(\)\) \{/u,
    '空态说明仍绑在 honestEmptyState 上');
  assert.doesNotMatch(chart, /honestEmptyState && emptyMessage/u, '空态说明仍绑在 honestEmptyState 上');
  // 空图表右侧也不该悬着 paddedChartMaximum(空集) 推出来的假量程。
  assert.match(chart, /if \(!compact && current\.isNotEmpty\(\)\) \{/u, '空图表仍在画数值轴');
});

test('Android 金额千分位与整数一致，只有一份金额格式化', () => {
  const logic = readAndroidLogicSources();

  // 首屏同一张卡里并排出现 `4,321` 和 `¥128640.34`——App 里两个金额格式化器分叉了：
  // dailyAmountLabel 走 %,.2f，CurrencyUnit.format 走 %.2f。
  // T10.207：应用、摆件、小组件与海报收成一个出口 formatCurrencyAmount（T10.154 §4.1 Android 行）。
  const amount = between(logic, 'internal fun formatCurrencyAmount(', 'internal fun formatSignedCurrencyAmount(');
  assert.match(amount, /String\.format\(Locale\.US, "%s%,\.2f", symbol, twoDecimalValue\)/u, '唯一的金额格式化丢了千分位');
  assert.doesNotMatch(logic, /String\.format\(Locale\.US, "%s%\.2f"/u, '又出现了不带千分位的金额格式化');
  assert.equal((logic.match(/"%s%,\.2f"/gu) || []).length, 1, '金额格式化又分叉成了多份');
  // 两位小数只有一个出口：别的写法（`%,.2f` 配字符串拼接、不带符号的 `%.2f`）同样算第二份。
  const magnitude = withoutComments(
    between(logic, 'internal fun formatCurrencyMagnitudeOrNull(', 'internal fun formatSignedCurrencyAmount(')
  );
  assert.equal((magnitude.match(/String\.format\(/gu) || []).length, 2, '金额数字部分应只有 4 位与 2 位两处格式化');
  assert.equal((magnitude.match(/%,?\.2f/gu) || []).length, 1, '两位小数的金额又有了第二个出口');
  // 单条记录按 4 位舍入达到 1 时（0.99995）交给同一个两位出口，不就地另写一份。
  assert.match(
    magnitude,
    /val rounded4 = String\.format\(Locale\.US, "%\.4f", value\)\s+if \(rounded4\.toDouble\(\) < 1\.0\) return symbol \+ rounded4\s+twoDecimalValue = rounded4\.toDouble\(\)/u,
    '0.99995 的进位没有交给共用的两位出口'
  );
  assert.match(magnitude, /return String\.format\(Locale\.US, "%s%,\.2f", symbol, twoDecimalValue\)\s*\}/u);
  // 不可得与遮罩都不经过格式串：读不到返回 null（由调用点写「不可得」），遮罩在换算之前就返回。
  assert.match(magnitude, /if \(!isKnownCost\(amount\)\) return null/u, '读不到的金额没有在格式化之前返回');
  assert.match(
    logic,
    /if \(masked\) return "\$\{currency\.symbol\}\*\*\*\.\*"\s+return formatCurrencyAmountOrNull\(value\?\.let \{ currency\.convertFromUsd\(it, exchangeRate\) \}, currency, precision\)/u,
    '遮罩应在换算与格式化之前返回'
  );
  // 上面几条的实际输出（0.99995、千分位、不可得、遮罩）由 JVM 单测逐条断言。
  const boundaryTest = readSource(path.join(
    process.cwd(), 'apps', 'android', 'app', 'src', 'test', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile',
    'FormatLayerBoundaryTest.kt'
  ));
  assert.match(boundaryTest, /fun recordCarryAndSummaryShareTheSameTwoDecimalOutput\(\)/u);
  assert.match(boundaryTest, /assertEquals\("≈¥1\.00", formatCurrencyAmount\(0\.99995, CurrencyUnit\.CNY, CostPrecision\.Record\)\)/u);
  assert.match(boundaryTest, /assertEquals\("≈\$1,234\.50", formatCurrencyAmount\(1_234\.5, CurrencyUnit\.USD, CostPrecision\.Record\)\)/u);
  assert.match(
    logic,
    /fun format\([\s\S]{0,200}?\): String\? = formatCostForDisplayOrNull\(usdAmount, exchangeRate, masked, this\)/u,
    'CurrencyUnit.format 没走共用出口'
  );
  const daily = between(logic, 'internal fun dailyAmountLabel(', 'internal data class RecentDailyActivityRow(');
  // ADR-ARCH-321 起不可得走 `...OrNull`，出口仍然是同一个 formatCurrencyAmountOrNull。
  assert.match(
    daily,
    /val text = formatCurrencyAmountOrNull\(amount, currency\) \?: return unavailable/u,
    'dailyAmountLabel 没走共用出口'
  );
  assert.doesNotMatch(daily, /String\.format/u, 'dailyAmountLabel 又自己格式化金额');
  // 小组件与海报不再各写一份不带千分位的 ¥%.2f。
  const widgetModel = readSource(path.join(ANDROID_MOBILE_DIR, 'widget', 'WidgetModel.kt'));
  // ADR-ARCH-321 起不可得走 `...OrNull`，出口仍是同一个 formatCurrencyAmountOrNull。
  assert.match(
    widgetModel,
    /internal fun formatWidgetCostOrNull\(value: Double\?, currency: CurrencyUnit, masked: Boolean = false\): String\? =\s*if \(masked\) "\$\{currency\.symbol\}\*\*\*\.\*" else formatCurrencyAmountOrNull\(value, currency\)/u,
    '小组件金额没走共用出口'
  );
  // 海报的文案/格式化按 ADR-ARCH-080 拆到 SharePosterCopyFormatting.kt：读 SharePoster*.kt 全集，
  // 免得下次再拆一次就假失败。
  const shareDir = path.join(ANDROID_MOBILE_DIR, 'share');
  const poster = fs.readdirSync(shareDir)
    .filter((name) => /^SharePoster.*\.kt$/.test(name))
    .sort()
    .map((name) => readSource(path.join(shareDir, name)))
    .join('\n');
  // ADR-ARCH-321 起不可得走 `...OrNull`，出口仍是同一个 formatCurrencyAmountOrNull。
  assert.match(
    poster,
    /internal fun formatNetSavedOrNull\(value: Double, currency: CurrencyUnit\): String\? =\s*formatCurrencyAmountOrNull\(value, currency\)/u,
    '海报金额没走共用出口'
  );
  // 币种跟随应用之后，小组件与海报不得再把人民币写死，也不得自己拼币种符号加格式串。
  assert.doesNotMatch(
    withoutComments(widgetModel + poster), /String\.format\([^)]*"(?:≈|¥|\$|%s)+%,?\.\d+f/u,
    '小组件或海报又自己格式化金额'
  );
  assert.doesNotMatch(
    withoutComments(widgetModel + poster), /formatCurrencyAmount(?:OrNull)?\([^)]*CurrencyUnit\.(?:CNY|USD)/u,
    '小组件或海报的金额写死了币种'
  );
});

test('Android 额度行副标题写窗口，不复述状态词', () => {
  // T10.143f 起在 ui/quota/V2QuotaSummaryCard.kt 且改为 internal；旧切片（到 observeChoiceBounds）恰好就是这一个函数。
  const row = androidUiDeclaration('V2QuotaSummaryRow');
  assert.ok(row.length > 0, '找不到额度摘要行实现');

  // 元数据行是「$statusText · 更新于 …」，副标题此前非 Ok 时也写 statusText，
  // 于是同一个词在三行之内出现两次（四种非 Ok 状态都如此），窗口标签反被挤掉——
  // 数据一转历史，就再也看不出这个百分比说的是 5 小时还是每周。
  // 熵治理 260（ADR-ARCH-235）：渲染 API 换成 `renderCompactWindowLabel(res, providerName)`，守的语义不变。
  assert.match(row, /Text\(\s*window\.renderCompactWindowLabel\(res, providerName\),\s*color = palette\.faint,/u,
    '额度行副标题没有固定写窗口标签');
  assert.doesNotMatch(row, /\} else \{\s*statusText\s*\},/u, '额度行副标题又开始复述状态词');
  // 状态词只许出现在语义描述与元数据行；副标题那一段里不许有。
  const subtitle = withoutComments(
    between(row, 'Column(Modifier.weight(1f))', 'if (remainingFraction != null)'));
  assert.ok(subtitle.length > 0, '找不到额度行副标题那一段');
  assert.doesNotMatch(subtitle, /statusText/u, '额度行副标题又开始复述状态词');
});

test('Android 分段控件按最宽文案定宽，调用点不写死', () => {
  // T10.143f 起 V2SegmentedToggle 在 ui/foundation/V2AtomicComponents.kt，三个调用点在
  // ui/controls/V2SegmentedControls.kt，均改为 internal；按声明取，查的内容不变。
  const toggle = androidUiDeclaration('V2SegmentedToggle');
  assert.ok(toggle.length > 0, '找不到分段控件实现');

  // 调用点写死 136dp 时，两段均分只剩 62dp，「Token 消耗」被截成「Token …」；
  // 更糟的是那个宽度还乘了 fontScale，200% 时两个两字标签要吃掉 390dp 屏的 272dp，
  // 把同排的标题挤成「有效 / Toke / n」三行。宽度必须由内容推出。
  assert.match(toggle, /\.width\(IntrinsicSize\.Max\)\s*\n\s*\.widthIn\(min = minTrackWidth\)/u,
    '分段控件不再按最宽文案定宽');
  // 触达下限与 helper 同源，别再各写一份公式。
  assert.match(toggle, /val minTrackWidth = v2SegmentedToggleWidth\(widestRow\)/u,
    '分段控件又自己抄了一份最小宽度公式');

  // 三个调用点都不许再写死宽度。
  for (const fn of ['V2MetricModeToggle', 'V2CurrencyToggle', 'V2TokenModeToggle']) {
    const body = androidUiDeclaration(fn);
    assert.ok(body.length > 0, `找不到 ${fn}`);
    assert.doesNotMatch(body, /Modifier\.width\(/u, `${fn} 又写死了宽度，文案会被截断`);
    assert.doesNotMatch(body, /136f/u, `${fn} 又出现了写死的 136dp`);
  }
});

test('Android 截图夹具钉死「现在」，参考图不随时钟漂移', () => {
  const fixture = readSource(path.join(
    process.cwd(), 'apps', 'android', 'app', 'src', 'screenshotTest', 'kotlin',
    'com', 'jeidorf', 'tokenledger', 'mobile', 'ChartQuotaTestfixScreenshotTest.kt'));
  const theme = readSource(path.join(ANDROID_MOBILE_DIR, 'LedgerTheme.kt'));

  // 额度重置渲染的是相对时间，夹具钉的是绝对时间戳，两者一相减就随真实时钟漂移：
  // 2026-09-08 实测 `重置 4 小时后` → `3 小时后`，三张参考图无缘无故变红。
  // 会自己变红的门禁只会教人闭着眼睛去 update 参考图。
  assert.match(theme, /internal val LocalLedgerNow = staticCompositionLocalOf<\(\) -> Instant>/u,
    '缺少可注入的「现在」');
  assert.match(fixture, /private val FIXED_NOW: Instant = Instant\.parse\(/u, '截图夹具没有钉死「现在」');
  assert.match(fixture, /CompositionLocalProvider\(LocalLedgerNow provides \{ FIXED_NOW \}\)/u,
    '截图夹具没有把「现在」注入进渲染');
});

test('Android 额度页外层只写到分钟，完整时间戳留在详情', () => {
  // 额度页编排自 T10.143f 起在 ui/quota/V2QuotaSection.kt 的 v2QuotaItems。结束锚点是顶栏之后
  // 取来源列表的那一句：T10.143e（11cdb603）把待处理来源并入分组，调用从
  // orderedQuotaProvidersWithWindowsForFullDisplay() 改为 orderedQuotaProvidersForFullDisplay()，
  // 旧锚点从此找不到（-1），切片一路切到文件尾，把详情抽屉也算成了"外层"。
  const quotaItems = androidUiDeclaration('LazyListScope.v2QuotaItems');
  const headerStart = quotaItems.indexOf('V2QuotaTransportLine(');
  const headerEnd = quotaItems.indexOf('orderedQuotaProvidersForFullDisplay()');
  assert.ok(headerStart >= 0 && headerEnd > headerStart, '额度页顶栏切片锚点缺失或写反了');

  // 打开额度页第一眼是 `本机历史快照 · 2026-09-07 20:29:30 +00:00`——带秒和时区偏移的
  // 完整时间戳，大字体下还会被截成 `2026-07-28 03:59:…`。这种排障用的写法属于详情抽屉，
  // 那里已经有三份（云端投影 / 观测 / 抓取）。
  const header = withoutComments(quotaItems.slice(headerStart, headerEnd));
  assert.ok(header.length > 0, '找不到额度页顶栏');
  // ADR-ARCH-281 起 `v2ShortDateTime` 解析不出来时返回 null，要多传 `Resources` 才拿到一句话。
  assert.match(header, /timestamp = v2ShortDateTime\(quota\.snapshot\.generatedAt, LocalContext\.current\.resources\)/u,
    '额度页外层又用回了完整时间戳');
  assert.doesNotMatch(header, /quotaFullTimestamp/u, '额度页外层又用回了完整时间戳');

  // 详情抽屉那三处必须还在，别把「挪进详情」做成「两处都删」。
  // 详情抽屉自 T10.143f 起是 ui/quota/V2ProviderCard.kt 的 V2QuotaProviderDetails。
  const detailsSource = androidUiDeclaration('V2QuotaProviderDetails');
  // 文案已进资源（ADR-ARCH-244），锚点跟着换成资源引用本身。
  const details = between(detailsSource, 'quota_cloud_projection', 'if (provider.windows.isEmpty())');
  assert.equal((details.match(/quotaFullTimestamp\(/gu) || []).length, 4,
    '详情抽屉里的完整时间戳数量变了');
});

test('Android 额度窗口的重置与状态合成一行', () => {
  // T10.143f 起额度页窗口行由 V2ProviderCard 调用的 V2ProviderWindowRow 画。先钉住调用链再查实现。
  assert.match(androidUiDeclaration('V2ProviderCard'), /V2ProviderWindowRow\(palette, provider, window\)/u,
    '额度卡不再由 V2ProviderWindowRow 画窗口行，契约需要跟着真正渲染的那一份走');
  const win = withoutComments(androidUiDeclaration('V2ProviderWindowRow'));
  assert.ok(win.length > 0, '找不到额度窗口行实现');

  // 「重置 23 小时后」与「历史数据」是同一个窗口的两句注脚，此前各占一行；
  // 一张三窗口的卡片就多出三行 11sp 小字。合成一行，窄屏或大字体由 FlowRow 自己折。
  // T10.217 在同一 FlowRow 前置档位词，顺序为「档位 · 重置 · 状态」；窄屏或大字体由
  // FlowRow 自己折行，不能重新拆成彼此独立的固定行。
  assert.match(win,
    /FlowRow\([\s\S]{0,240}?severity\?\.let[\s\S]{0,520}?Text\(\s*if \(severity == null\) resetText\.atLineStart\(\) else resetText[\s\S]{0,800}?presentation\.status\.renderLabel\(androidRes\)/u,
    '档位、重置与状态又拆回不同布局');
  assert.match(win, /Text\(\s*if \(presentation\.status == QuotaWindowStatus\.Stale\)[\s\S]{0,320}?quota_history_observed[\s\S]{0,180}?presentation\.status\.renderLabel\(androidRes\)[\s\S]{0,120}?color = statusColor/u,
    '窗口状态不见了');
  // 两句仍分开着色：状态是琥珀色信号，不能被并进灰色注脚。
  assert.match(win, /resetText\.atLineStart\(\) else resetText, color = palette\.faint/u, '重置时间不该用状态色');
});

test('Android 空态不把「没有数据」说成「你条件设错了」', () => {
  // T10.143f 起洞察编排在 ui/LedgerDashboardV2Screen.kt 的 v2InsightsItems；在函数内按原锚点切。
  const insightsItems = androidUiDeclaration('LazyListScope.v2InsightsItems');
  const emptyStart = insightsItems.indexOf('item(key = "insights-detail-empty"');
  const emptyEnd = insightsItems.indexOf('items(details, key =');
  assert.ok(emptyStart >= 0 && emptyEnd > emptyStart, '明细空态切片锚点缺失或写反了');
  const empty = withoutComments(insightsItems.slice(emptyStart, emptyEnd));
  assert.ok(empty.length > 0, '找不到明细空态');

  // 一条筛选都没设却让人「调整筛选或搜索词」，说的是两件不同的事：
  // 「这段时间没有用量」的下一步是换范围，「条件太窄」的下一步才是放宽条件。
  assert.match(empty, /val narrowed = !state\.query\.search\.isNullOrBlank\(\)/u, '明细空态没有区分是否设了筛选');
  assert.match(empty, /state\.query\.machines\.isNotEmpty\(\)/u, '明细空态漏了设备筛选');
  assert.match(empty, /state\.query\.tools\.isNotEmpty\(\)/u, '明细空态漏了工具筛选');
  assert.match(empty, /state\.query\.models\.isNotEmpty\(\)/u, '明细空态漏了模型筛选');
  // ADR-ARCH-311 起空态文案进资源，断言跟着断「取哪一个键」——分支结构没变。
  assert.match(
    empty,
    /if \(narrowed\) stringResource\(R\.string\.dashboard_no_details\) else stringResource\(R\.string\.dashboard_no_details_range\)/u,
    '明细空态标题没有分支'
  );
  assert.match(
    empty,
    /if \(narrowed\) stringResource\(R\.string\.dashboard_no_details_hint\) else/u,
    '明细空态提示没有分支'
  );
});

test('Android 洞察共用范围栏，日历明确区分高亮范围与全局覆盖', () => {
  // T10.143f 起洞察编排在 ui/LedgerDashboardV2Screen.kt 的 v2InsightsItems；在函数内按原锚点切。
  const insightsItems = androidUiDeclaration('LazyListScope.v2InsightsItems');
  const insightsStart = insightsItems.indexOf('item(key = "insights-tabs"');
  // 结束锚点必须真的排在起点之后：`InsightPane.Details ->` 在文件第 229 行就出现过一次，
  // 用它会切出一段空字符串，契约就变成了永远通过。
  const insightsEnd = insightsItems.indexOf('item(key = "insights-detail-search"');
  assert.ok(insightsStart >= 0 && insightsEnd > insightsStart, '洞察页面板编排切片锚点缺失或写反了');
  const insights = withoutComments(insightsItems.slice(insightsStart, insightsEnd));
  assert.ok(insights.length > 0, '找不到洞察页面板编排');

  // 日历自 T10.130 起画全局热力图，与所选范围无关；那一行顶在上面就成了假话
  // ——写着「当前范围：今日」，下面是整年的格子。
  // T10.137（fcba190b，审计 R1/R8 修复）删掉了洞察页自己那行 `insights-range`：范围改由顶栏下的
  // 查询摘要 V2QueryContext 统一呈现（概览、洞察四页与下钻共用，额度不继承），"高亮 vs 全局"改由
  // 日历卡自己说清。DESIGN「T10.137 查询上下文收束」：「统计页顶栏下保留紧凑查询摘要，长内容可展开
  // 且读屏读出全文」；日历保留自描述的色阶与描边键，移除重复解释句，保留全年视角。
  // T10.208（A1 导航壳，root 决定 V-Q3「筛选入口并入顶栏副标题」）把这行摘要从独立一行
  // V2QueryContext 并进了 V2TopBar 的 subtitle 参数，取值逻辑抽成纯函数 v2TopBarSubtitle
  // （ui/navigation/V2TopBar.kt）方便单测，调用点（LedgerDashboardV2Screen）只传参、不重复
  // 写分支。V2QueryContext 整份文件已删除（ADR-ARCH-408：它是被替代的旧实现，不是未接线的零件），
  // 断言跟着并入后的新落点走，「概览/洞察/下钻共用、额度不继承」这条不变量本身没有变。
  const topBarSubtitle = androidUiDeclaration('v2TopBarSubtitle');
  assert.match(topBarSubtitle,
    /destination == MobileDestination\.Quota -> ""[\s\S]*?else -> querySummary/u,
    '洞察各页不再共用顶栏副标题里的查询摘要，或额度页又长出了摘要');
  const screen = androidUiDeclaration('LedgerDashboardV2Screen');
  assert.match(screen, /subtitle = v2TopBarSubtitle\(/u,
    '顶栏副标题不再调用 v2TopBarSubtitle（或摘要改读了别的查询）');
  // ADR-ARCH-303 起摘要函数收 `TextLookup`（纯逻辑层拿不到 `Resources`），锚点跟着换成带通道的调用。
  // 「摘要显示当前查询」这条原先锚在 V2QueryContext 上；它删除后锚到真正渲染摘要的调用点。
  assert.match(
    screen,
    /dashboardQuerySummary\(state\.query, ResourceTextLookup\(/u,
    '查询摘要不再显示当前查询'
  );
  const auditPresentation = readSource(path.join(ANDROID_MOBILE_DIR, 'AuditPresentation.kt'));
  assert.match(
    auditPresentation,
    /dashboardQuerySummary\(query: DashboardQuery, look: TextLookup\): String = buildList \{\s*add\(dashboardRangeLabel\(query, look\)\)/u,
    '查询摘要不再以日期范围开头'
  );
  const calendarCard = androidUiDeclaration('V2InsightCalendarCard');
  // ADR-ARCH-332 起标题进资源，顺序契约（标题 → 色阶 → 月历）不变。
  assert.match(
    calendarCard,
    /R\.string\.calendar_global_title[\s\S]*?V2HeatmapScaleLegend\(palette\)[\s\S]*?V2CalendarMonthGrid\(/u,
    '全局日历必须在月历前保留色阶与当前查询描边图例'
  );
  assert.doesNotMatch(calendarCard, /颜色深浅表示有效 Token 用量|点击月份选日，查看用量与费用/u,
    '全局日历不应在图例和可点击月份之外重复解释同一操作');
  assert.doesNotMatch(insights, /dashboardRangeLabel\(state\.dayReviewReturn/u,
    '复盘范围不得使用返回快照冒充当前日期');

  // 覆盖区间由「按日复盘」卡写（那里还带时区）。此前紧挨着的两张卡各写一遍。
  assert.doesNotMatch(insights, /V2CalendarTable\(/u, '日历不得堆叠重复的金额表');
  // 「按日复盘」那一份必须还在，别把「只写一次」做成「一次都不写」。
  // ADR-ARCH-326 起覆盖区间进了 `heatmap_year_summary` 模板，断言跟着断「五个占位符都在」。
  assert.match(
    calendarCard,
    /R\.plurals\.heatmap_year_summary,[\s\S]{0,240}?axis\.selectableStart\.toString\(\)[\s\S]{0,120}?axis\.selectableEnd\.toString\(\)[\s\S]{0,120}?axis\.timezone\.orEmpty\(\)/u,
    '按日复盘卡丢了覆盖区间'
  );
});

test('Android 大号额度数值按语义拆分次级标签，不嗅探渲染后的中文', () => {
  // ADR-ARCH-256：以前是 `raw.startsWith("可用 ")` / `raw.removePrefix("可用 ")`，英文界面
  // （`5 h available`）下整个失效。现在判断只看 `QuotaValueText.Available`，词从资源取。
  const card = readSource(path.join(
    process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile',
    'ui', 'quota', 'V2ProviderCard.kt'));
  const headline = between(card, 'internal fun quotaHeadlinePresentation(', 'private fun V2QuotaHeadlineWithQualifier');
  assert.match(headline, /text is QuotaValueText\.Available/u, '没有按语义判断「可用」');
  assert.match(headline, /R\.string\.quota_value_available_word/u, '「可用」这个词没有走资源');
  assert.doesNotMatch(headline, /startsWith\("可用|removePrefix\("可用/u, '又在嗅探渲染好的中文');
});

test('Android 明细点击提示按身份派生标题，两种身份指向不同资源', () => {
  // 每晚评审 P1-4：两条 JVM 用例原本都只断「身份枚举」，把标题传错、或把动作名整个丢掉仍然绿。
  // JVM 里拿不到 Resources（资源桩所有 id 都是 0），所以「两种身份指向不同标题」改在这里读源码守。
  const row = readSource(path.join(
    process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile',
    'ui', 'details', 'V2DetailRow.kt'));
  const resolver = between(row, 'internal fun v2DetailDialogTitleRes(', 'internal fun v2DetailDialogTitle(');
  assert.match(resolver, /V2DetailDialogKind\.CloudAggregate -> R\.string\.detail_dialog_aggregate/u);
  assert.match(resolver, /V2DetailDialogKind\.Session -> R\.string\.detail_dialog_session/u);
  // 点击提示必须由「模板 + 标题」组成，而不是自己再写一句。
  assert.match(row, /res\.getString\(R\.string\.detail_open\), v2DetailDialogTitle\(kind, res\)/u,
    '点击提示没有从弹窗标题派生');
});

test('Android 设置页不替别的屏改口：断网时不写「已连接／已同步」', () => {
  // T10.143f 起在 ui/settings/V2SettingsSections.kt；旧切片（到 V2WidgetSettings）恰好就是这一个函数。
  const settings = withoutComments(androidUiDeclaration('V2DataSettings'));
  assert.ok(settings.length > 0, '找不到数据与契约设置卡');

  // 断网走查时这两行写着「已连接 / 已同步」，而顶栏正写着「网络不可用」、
  // 额度页正写着「本机历史快照」。同一个 App 的三屏不能互相打脸。
  assert.doesNotMatch(settings, /"已连接"/u, '设置页又断言起了连接状态');
  // 文案已进资源（ADR-ARCH-239），断言跟着看「走哪个键」：契约版本与连接状态仍是两件事，
  // 历史快照与已同步仍是两种说法。
  assert.match(settings, /contractVersion \?: 1\) >= 2\) res\.getString\(R\.string\.me_contract_enabled\) else res\.getString\(R\.string\.me_contract_compat\)/u,
    'Stats v2 那行说的是契约版本，不是连接');
  assert.match(settings, /is QuotaUiState\.Available -> if \(quota\.showingCachedData\) res\.getString\(R\.string\.me_quota_local_snapshot\) else res\.getString\(R\.string\.me_quota_synced\)/u,
    '额度快照那行没有区分历史快照与已同步');
});

test('Android 自定义区间按钮随选中状态换底色与图标色，不铺旧版的透明/surface 底', () => {
  // T10.208（A1 导航壳，design §4.2/§4.3）把范围行从「V2SegmentedToggle 均分宽度 + 自定义区间
  // 按钮透明底」改成「按内容取宽、整行横向滚动，五个常规选项背后共用一枚滑动胶囊；自定义挪到
  // 轨道右侧独立的 48dp 方形按钮」。旧版「自定义」按钮靠 `palette.selected`/`Color.Transparent`
  // 表达选中，新版按 design 原文「按钮切为 primaryContainer + primary 图标」：未选中 raised、
  // 选中 primaryContainer，图标未选中 muted、选中 primary——旧的 `RangeKey.entries.chunked(columns)`
  // 均分逻辑已经整段删掉，找不到就是找错了地方，不是契约本身该改的信号。
  const rangeSources = androidUiDeclaration('V2GlobalRangeControl');
  assert.doesNotMatch(rangeSources, /RangeKey\.entries\.chunked\(columns\)/u,
    '范围行不该再等分宽度切列（那是旧版实现，design 已改成按内容取宽整行滚动）');
  // 选中在轨道与按钮之间换手时两边同一拍淡过去：底、描边、图标都按同一个量在两种样子之间取。
  assert.match(rangeSources, /val customLit = rememberV2Lit\(palette, on = customActive\)/u,
    '自定义区间按钮的样子不再跟着 customActive 走');
  assert.match(rangeSources, /\.background\(v2Blend\(tokens\.raised, tokens\.primaryContainer, custom\)\)/u,
    '自定义区间按钮底色不再随选中状态在 primaryContainer / raised 间切换');
  assert.match(rangeSources, /tint = v2Blend\(tokens\.muted, tokens\.primary, custom\)/u,
    '自定义区间按钮图标色不再随选中状态在 primary / muted 间切换');
  assert.doesNotMatch(rangeSources, /palette\.surface/u,
    '自定义区间按钮又铺回了旧版的 palette.surface 底');

  // R-18（T10.177 修复轮 FI-1b 实测：JVM 与契约都不拦，只有截图会红）：旧版 IconButton 选中时
  // 额外挂一圈 1dp palette.blue 描边，是不靠底色的选中线索。自定义按钮挪成独立方块后底色换了
  // 语汇（surface/selected → raised/primaryContainer），但这条非颜色线索本身不能跟着丢——
  // 五个常规选项的同款描边现画在共享滑动胶囊上（同一文件 `drawBehind` 块），这里单独钉住
  // 自定义按钮自己的那一圈。
  assert.match(rangeSources, /custom > 0f -> Modifier\.border\(LedgerStroke\.hairline, tokens\.primary\.copy\(alpha = custom\), customShape\)/u,
    '自定义区间按钮选中时丢了 R-18 的 1dp primary 描边（非颜色选中线索）');

  // R-67（评审 P1-3、FI-R3：删掉常规选项胶囊上的 R-18 描边后契约与截图全绿）：常规五项与分段控件
  // 共用一个胶囊绘制函数 drawV2SelectionPill，描边只写在那里。钉两头：函数里真的画了非墨水屏的
  // 1dp primary 描边；范围轨道与分段轨道都经它画胶囊，不另画一份没有描边的。
  const selectionPill = withoutComments(androidUiDeclaration('DrawScope.drawV2SelectionPill'));
  assert.match(selectionPill, /val hairline = LedgerStroke\.hairline\.toPx\(\)/u, '选中胶囊的描边不再取 1dp 发丝线令牌');
  assert.match(selectionPill,
    /if \(!colors\.isEInk\) \{[\s\S]*?drawRoundRect\(\s*color = colors\.primary,[\s\S]*?style = Stroke\(width = hairline\)/u,
    '选中胶囊丢了 R-18 的 1dp primary 描边（常规范围选项与分段控件的非颜色选中线索）');
  assert.match(withoutComments(rangeSources), /drawV2SelectionPill\(tokens, [^\n]*tokens\.selected\)/u,
    '范围轨道不再经共享的 drawV2SelectionPill 画选中胶囊（R-18 描边会跟着丢）');
  assert.match(withoutComments(androidUiDeclaration('Modifier.v2SegmentTrack')), /drawV2SelectionPill\(/u,
    '分段轨道不再经共享的 drawV2SelectionPill 画选中胶囊（R-18 描边会跟着丢）');

  // 五个常规选项靠父级共享的滑动胶囊表达选中（drawBehind 画在 V2GlobalRangeControl 里），
  // 不再各自持有 containerColor——两套「选中」视觉语言（胶囊 vs 逐项底色）混在一起才是真正的分叉。
  const option = withoutComments(androidUiDeclaration('V2RangeOption'));
  assert.doesNotMatch(option, /containerColor/u,
    '范围选项不该再有独立的 containerColor：选中视觉已经统一由父级共享滑动胶囊呈现');
});

test('Android 挂件预览按挂件的尺上色，不另立一套', () => {
  const cycling = readSource(path.join(ANDROID_MOBILE_DIR, 'widget', 'WidgetCycling.kt'));
  const widget = readSource(path.join(ANDROID_MOBILE_DIR, 'widget', 'TokenLedgerWidget.kt'));
  // T10.143f 起在 ui/ambient/V2WidgetPreviewCard.kt；旧切片（到 V2SettingsPage）恰好就是这一个函数。
  const pill = withoutComments(androidUiDeclaration('V2WidgetQuotaPill'));
  assert.ok(pill.length > 0, '找不到挂件预览胶囊');

  // 摆件页那块是**挂件预览**。此前它的条身写的是 `if (Ok) blue else amber`
  // ——说的是"读不读得到数"，不是"还剩多少"，于是 3% 与 95% 在预览里一模一样，
  // 而真身挂件是按剩余量分档的（providerAccentColor → widgetProgressColor）。
  // 预览与真身分叉时，用户照着预览挑板式，装到桌面才发现不是那个样子。
  assert.match(widget, /QuotaProviderStatus\.Ok -> provider\?\.primary\?\.availableFraction\?\.let \{ widgetProgressColor/u,
    '挂件真身不再按剩余量分档了，预览的参照也就没了');
  assert.match(pill, /when \(widgetAvailabilityBand\(remainingFraction\)\)/u, '挂件预览没按挂件的档位上色');
  assert.doesNotMatch(pill, /color = if \(status == QuotaProviderStatus\.Ok\) palette\.blue else palette\.amber/u,
    '挂件预览又用回了"能不能读到数"的配色');

  // 听到的与看到的必须是同一把尺：读屏档位名也走挂件那把。
  assert.match(pill, /val severity = remainingFraction\?\.let \{\s*when \(widgetAvailabilityBand\(it\)\)/u,
    '挂件预览的读屏档位与它画出来的颜色用了两把尺');
  assert.doesNotMatch(pill, /quotaSeverityForFraction/u, '挂件预览又混用了正文那把尺');

  // 两把尺各自的取值也钉住；T10.152（D4）把它们真的"顺手统一"到同一对边界
  // （20% / 50%，严格小于），两处一起改，而不是只改一边。
  assert.match(cycling, /availableFraction < 0\.20f -> WidgetThresholdBand\.Danger/u, '挂件档位阈值变了');
  assert.match(cycling, /availableFraction < 0\.50f -> WidgetThresholdBand\.Warn/u, '挂件档位阈值变了');
});

test('Android 摆件节奏图空手时不画那条假线，并把空态说出来', () => {
  // T10.143f 起节奏图在 ui/ambient/V2AmbientComponents.kt，预览卡在 ui/ambient/V2WidgetPreviewCard.kt。
  // 旧切片分别是「V2AmbientRhythmChart 这一个函数」与「V2AmbientModePreviewCard + V2EInkPreviewToggle」，
  // 按声明原样取；androidUiDeclaration 自己会确认每个声明恰好一处，替代原先的锚点先后检查。
  const chart = withoutComments(androidUiDeclaration('V2AmbientRhythmChart'));

  // 空态分支里不能再画线。在一张图表里，一条横线的意思是"数据平在这个高度"，
  // 不是"没有数据"——全屏节奏档这张图占竖屏近七成，那条假线就横跨了大半个息屏。
  // 只在空态分支里查：有数据时 drawLine(palette.divider,…) 是合法的底轴。
  const emptyBranchStart = chart.indexOf('if (series.current.isEmpty()) {');
  assert.ok(emptyBranchStart > 0, '找不到节奏图的空态分支');
  const emptyBranch = chart.slice(emptyBranchStart, chart.indexOf('} else {', emptyBranchStart));
  assert.ok(emptyBranch.length > 0, '空态分支切片为空');
  assert.doesNotMatch(emptyBranch, /drawLine\(/u, '节奏图空态又开始画线了');

  // 空态文案是入参而不是写死的：全屏一瞥与墨水日报那三个调用点在外面就把整块收掉了，
  // 那里再写一遍空态只是多一行噪声。
  assert.match(chart, /emptyMessage: String\? = null/u, '节奏图丢了空态文案入参');
  assert.match(
    chart,
    /if \(emptyMessage != null && series\.current\.isEmpty\(\)\)/u,
    '节奏图不再渲染空态文案',
  );

  // 摆件页的预览卡是应用内界面不是息屏：空着不说话，用户只会以为还没加载完。
  const preview = withoutComments(androidUiDeclaration('V2AmbientModePreviewCard', 'V2EInkPreviewToggle'));
  assert.match(
    preview,
    /AmbientElement\.RhythmChart -> V2AmbientRhythmChart\([\s\S]{0,400}?emptyMessage = trendAvailabilityMessage\(/u,
    '摆件预览卡的节奏图不再显示空态文案',
  );
});

test('Android 全屏节奏档的图例与时刻轴不替不存在的曲线背书', () => {
  // T10.143f 起节奏档在 ui/ambient/V2AmbientPulse.kt（旧切片到 V2AmbientConsole 恰好就是这一个函数）；
  // 下面"恰好 3 处"的全局计数按门面加 ui/** 全量数。
  const androidUi = readAndroidDashboardUi();
  const pulse = withoutComments(androidUiDeclaration('V2AmbientPulse'));

  assert.match(
    pulse,
    /emptyMessage = trendAvailabilityMessage\(/u,
    '全屏节奏档不再把"当前范围暂无 Token 趋势"说出来；这一档整屏就是这张图，空着不解释等于给一块占近七成屏幕的黑',
  );

  // 一块蓝色图例等于在说"本期那条线就在上面"。曲线没画出来时它必须一起收起，
  // 时刻轴同理——它们是给曲线用的脚手架，不是独立信息。
  const guard = pulse.indexOf('if (series.current.isNotEmpty()) {');
  assert.ok(guard > 0, '全屏节奏档的图例/时刻轴没有空态保护');
  assert.ok(
    pulse.indexOf('V2LineLegend(palette.blue, false, stringResource(R.string.ambient_legend_current)') > guard,
    '本期图例跑到了空态保护之外',
  );
  assert.ok(
    pulse.indexOf('listOf("00", "06", "12", "18")') > guard,
    '时刻轴跑到了空态保护之外',
  );

  // 息屏那三档（一瞥、墨水日报竖版与横版）反过来：整块收掉，不显示空态文案。
  // 数量钉死，省得哪天有人"统一空态处理"把节奏档也一并收掉——收掉了那片空白还在，
  // 只是连解释都没有了。
  const guards = withoutComments(androidUi).match(/if \(series\.hasData\)/gu) || [];
  assert.equal(
    guards.length,
    3,
    `息屏"整块收掉"的调用点应当恰好 3 处（一瞥 / 墨水日报竖版 / 墨水日报横版），实际 ${guards.length} 处`,
  );
});

test('Android 额度新鲜度不读墙上时钟，参考图不随日历漂移', () => {
  // T10.143f 把看板拆进 ui/**，门面只剩转发；「看板 UI」按门面加 ui/** 全量查，
  // 否则挪进 ui/quota/QuotaGrouping.kt 的 `now: Instant = Instant.now()` 默认参数就漏网了。
  const androidUi = readAndroidDashboardUi();
  const preview = readSource(path.join(
    process.cwd(), 'apps', 'android', 'app', 'src', 'debug', 'java', 'com', 'jeidorf',
    'tokenledger', 'mobile', 'LedgerDashboardPreview.kt'));

  // 额度的"新鲜 / 过期"完全由 now 裁决。组合里直接读 Instant.now() 会让同一份夹具随日历
  // 漂移：名叫「Quota fresh」的参考图上四个窗口全写「重置 已到期」，而按夹具自带时钟断言的
  // JVM 用例照样绿——图与单测各说各话，且重出一次参考图就把漂移固化进去。
  assert.doesNotMatch(withoutComments(androidUi), /Instant\.now\(\)/u,
    '看板 UI 里又出现了 Instant.now()；额度时钟必须走 LocalLedgerNow');
  const clockReads = withoutComments(androidUi).match(/LocalLedgerNow\.current\(\)/gu) || [];
  assert.ok(clockReads.length >= 6,
    `走 LocalLedgerNow 的取时点少于 6 处（实际 ${clockReads.length}），有调用点被改回墙上时钟了`);

  // 预览宿主统一钉一个"此刻"，且新鲜夹具的时间戳由同一个常量推出来。
  assert.match(preview, /internal val LEDGER_PREVIEW_NOW: Instant = Instant\.parse\("2026-07-28T04:00:00Z"\)/u,
    '预览固定时钟没了或改了取值');
  assert.match(preview, /internal fun ledgerFreshQuotaSnapshotFixture[\s\S]{0,400}?val now = LEDGER_PREVIEW_NOW/u,
    '新鲜额度夹具又用回了自己的日历字面量');
  const providers = preview.match(/CompositionLocalProvider\(\s*LocalLedgerNow provides \{ LEDGER_PREVIEW_NOW \}(?:,|\))/gu) || [];
  assert.equal(providers.length, 2,
    `看板与息屏两个预览宿主都必须钉时钟，实际 ${providers.length} 处`);
});

test('R-30 (T10.177 + T10.187): Android LedgerTokens.kt 的图表 8 槽与「其他」逐值等于共享夹具 palette-b.json（深浅两套）', () => {
  const source = readSource(path.join(ANDROID_MOBILE_DIR, 'ui', 'foundation', 'LedgerTokens.kt'));
  const fixture = readPaletteBFixture();
  const argbToHex = (literal) => {
    assert.match(literal, /^0xFF[0-9A-Fa-f]{6}$/u, `图表色必须不透明：${literal}`);
    return `#${literal.slice(4).toLowerCase()}`;
  };
  const chartList = (name) => {
    const match = source.match(new RegExp(`private val ${name}: List<Color> = listOf\\(([\\s\\S]*?)\\n\\s*\\)`, 'u'));
    assert.ok(match, `LedgerTokens.kt 找不到 ${name}`);
    return [...match[1].matchAll(/Color\((0x[0-9A-Fa-f]{8})\)/gu)].map((m) => argbToHex(m[1]));
  };
  const otherAfter = (marker) => {
    const at = source.indexOf(marker);
    assert.ok(at > 0, `LedgerTokens.kt 找不到 ${marker}`);
    const rest = source.slice(at + marker.length);
    const next = rest.indexOf('chart = ');
    const match = (next >= 0 ? rest.slice(0, next) : rest).match(/chartOther = Color\((0x[0-9A-Fa-f]{8})\)/u);
    assert.ok(match, `${marker} 所在配色没有 chartOther`);
    return argbToHex(match[1]);
  };
  assert.deepEqual(chartList('DarkChart'), fixture.dark.slots.map((c) => c.toLowerCase()), 'Android DarkChart 与 fixture.dark.slots 不一致');
  assert.deepEqual(chartList('LightChart'), fixture.light.slots.map((c) => c.toLowerCase()), 'Android LightChart 与 fixture.light.slots 不一致');
  assert.equal(otherAfter('chart = DarkChart,'), fixture.dark.other.toLowerCase(), 'Android 深色 chartOther 与 fixture.dark.other 不一致');
  assert.equal(otherAfter('chart = LightChart,'), fixture.light.other.toLowerCase(), 'Android 浅色 chartOther 与 fixture.light.other 不一致');
});

test('settings pages draw compact controls inside a 44px target (GLB-03)', () => {
  const css = readSource(path.join(process.cwd(), 'src', 'styles', 'settings-pages.css'));
  const appCss = readSource(path.join(process.cwd(), 'src', 'styles', 'app.css'));
  // Loaded after the shared surfaces so it wins over index.css and the lazy section sheets.
  assert.match(appCss, /@import '\.\/surfaces\.css';\n@import '\.\/settings-pages\.css';/);
  assert.match(css, /\.settings-directory-search \{[^}]*height: 44px;/);
  assert.match(css, /\.settings-directory-list > button \{[^}]*min-height: 44px;/);
  assert.match(css, /:is\(\.settings-input, \.settings-number, \.settings-select\) \{[^}]*height: 44px;[^}]*border: 6px solid transparent;/);
  assert.match(css, /:is\(\.primary-inline, \.secondary-inline, \.ghost-inline, \.danger-inline\) \{[^}]*min-height: 44px;/);
  assert.match(css, /:is\(\.primary-inline, \.secondary-inline, \.ghost-inline, \.danger-inline\)::before \{[^}]*inset: 6px 0;/);
  assert.match(css, /\.settings-input-affix \{[^}]*width: 44px;[^}]*height: 44px;/);
  // 分享弹窗的紧凑控件已随它的样式表迁走（ADR-ARCH-016），触控下限仍要 44px。
  const shareCard = readSource(path.join(process.cwd(), 'src', 'styles', 'shareCardModal.css'));
  assert.match(readSource(path.join(process.cwd(), 'src', 'index.css')), /\n\.modal-close \{[^}]*width: 44px;[^}]*height: 44px;/);
  assert.match(shareCard, /\.share-privacy-toggle \{[^}]*min-height: 44px;/);
});

test('安卓 KPI 占比的中英文模板都把同一个分母说在正确的位置', () => {
  // 调用点是 `getString(kpi_share_of, 口径名, 百分比)`（V2KpiGrid.kt）。中文语序是「占<口径> <百分比>」，
  // 英文语序是「<百分比> of <口径>」——两条模板的参数顺序因此不同，**任何一个漏改都会显示成
  // 「Effective of 50%」而不是「50% of Effective」**。这里按位置替换后直接比对最终文案，
  // 只断言模板里有没有 `%1$s` 是抓不到这种错的。
  const androidRoot = path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'res');
  const readTemplate = (locale, key) => {
    const xml = readSource(path.join(androidRoot, locale, 'strings.xml'));
    const match = new RegExp(`<string name="${key}">([^<]*)</string>`, 'u').exec(xml);
    assert.ok(match, `${locale} 缺少 ${key}`);
    return match[1];
  };
  const render = (template, args) => template.replace(/%(\d)\$s/gu, (_, index) => args[Number(index) - 1]);
  const denominator = '有效';
  const percent = '50%';
  const enDenominator = 'Effective';
  assert.equal(render(readTemplate('values', 'kpi_share_of'), [denominator, percent]), '占有效 50%');
  assert.equal(render(readTemplate('values-en', 'kpi_share_of'), [enDenominator, percent]), '50% of Effective');
  assert.equal(render(readTemplate('values-en', 'kpi_share_of_all'), [percent]), '50% of all');
});

test('Android 摆件每一档的墨水屏摘要与彩色摘要不得雷同', () => {
  // ADR-ARCH-288 起文案进资源，`AmbientModeTest` 在 JVM 里拿不到 Resources（离线 R 桩的 id 全是 0），
  // 所以「五档各有各的墨水屏说明」这条改由资源文本守：五个 `*_eink` 必须两两不同，
  // 且每一档的 eink 文案不能与它自己的彩色摘要一模一样（那样打开墨水屏开关等于没变化）。
  const resDir = path.join(process.cwd(), 'apps', 'android', 'app', 'src', 'main', 'res');
  const xml = fs.readFileSync(path.join(resDir, 'values', 'strings.xml'), 'utf8');
  const values = new Map();
  for (const m of xml.matchAll(/<string name="([a-z0-9_]+)"[^>]*>([\s\S]*?)<\/string>/gu)) {
    values.set(m[1], m[2].trim());
  }
  const modes = ['glance', 'pulse', 'console', 'quota_wall', 'ledger'];
  const eink = modes.map((mode) => values.get(`ambient_mode_${mode}_eink`));
  assert.equal(eink.filter(Boolean).length, modes.length, '五档都要有墨水屏摘要资源');
  assert.equal(new Set(eink).size, modes.length, '五档的墨水屏摘要必须两两不同');
  for (const mode of modes) {
    assert.notEqual(
      values.get(`ambient_mode_${mode}_eink`),
      values.get(`ambient_mode_${mode}_summary`),
      `${mode} 的墨水屏摘要与彩色摘要雷同`
    );
  }
});

test('路由权重的上限与未知 Agent 的兜底名在跨端必须一致', () => {
  // MAX_WEIGHT：TS 侧做输入框 max 限制，Rust 侧校验同一份权重。
  // 漂开时用户能填 150、前端放行，后端拒绝——表现为「保存路由时报权重超范围」。
  const rustRouting = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'gateway', 'routing.rs'));
  const tsHelpers = readSource(path.join(process.cwd(), 'src', 'features', 'gateway', 'helpers.ts'));
  const rustWeight = /const MAX_WEIGHT: u32 = (\d+);/.exec(rustRouting)?.[1];
  const tsWeight = /export const MAX_WEIGHT = (\d+);/.exec(tsHelpers)?.[1];
  assert.ok(rustWeight && tsWeight, 'MAX_WEIGHT 两端都要有');
  assert.equal(rustWeight, tsWeight, 'MAX_WEIGHT 两端不一致');

  // UNKNOWN_AGENT：Rust 发布快照时填这个兜底名，安卓读快照时用它判断
  // 「这条 flow 的 agent 未知」并改显示为「请求」。漂开时安卓会把正常 agent
  // 误判为未知（或把未知当成正常 agent 显示）。
  const rustPublish = readSource(path.join(process.cwd(), 'src-tauri', 'src', 'routing_publish.rs'));
  const kotlinSnapshots = readSource(path.join(
    process.cwd(),
    'apps', 'android', 'app', 'src', 'main', 'java', 'com', 'jeidorf', 'tokenledger', 'mobile', 'routing', 'RoutingSnapshots.kt',
  ));
  const rustAgent = /const UNKNOWN_AGENT: &str = "([^"]+)";/.exec(rustPublish)?.[1];
  const kotlinAgent = /const val UNKNOWN_AGENT = "([^"]+)"/.exec(kotlinSnapshots)?.[1];
  assert.ok(rustAgent && kotlinAgent, 'UNKNOWN_AGENT 两端都要有');
  assert.equal(rustAgent, kotlinAgent, 'UNKNOWN_AGENT 两端不一致');
});

/** 迁移按文件名顺序执行；返回每个有匹配的迁移各自的全部匹配。 */
function migrationMatches(pattern) {
  const dir = path.join(process.cwd(), 'supabase', 'migrations');
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => [...readSource(path.join(dir, name)).matchAll(pattern)])
    .filter((matches) => matches.length > 0);
}

const sqlLiterals = (text) => [...text.matchAll(/'([^']+)'/gu)].map((match) => match[1]);

test('quota-reason-codes-v1：服务端白名单等于登记表的 cloud 加 serverReserved', () => {
  const registry = JSON.parse(readSource(path.join(process.cwd(), 'fixtures/quota-reason-codes-v1/codes.json')));
  // 后来的迁移可以整份重写，也可以把旧函数留作 base 再追加。
  let accepted = [];
  for (const [, codes, appendsToBase] of migrationMatches(
    /function private\.quota_snapshot_reason_valid_v1\(p_reason text\)[\s\S]*?array\[([\s\S]*?)\]::text\[\]\)( or private\.quota_snapshot_reason_base_v1)?/gu,
  ).flat()) {
    accepted = appendsToBase ? [...accepted, ...sqlLiterals(codes)] : sqlLiterals(codes);
  }
  const cloud = registry.cloud.map((code) => code.replace('{bridge}', FALLBACK_CLI_NAME.toLowerCase()));
  assert.deepEqual(accepted.sort(), [...cloud, ...registry.serverReserved].sort());
});

test('usage-dimension-providers-v1：服务端表约束与写入校验都是同一份账号名白名单', () => {
  const { names } = JSON.parse(readSource(path.join(process.cwd(), 'fixtures/usage-dimension-providers-v1/names.json')));
  const found = migrationMatches(/provider(?:'\))? (?:not )?in \(([^)]*'anthropic'[^)]*)\)/gu).at(-1) ?? [];
  assert.equal(found.length, 2);
  for (const match of found) assert.deepEqual(sqlLiterals(match[1]).sort(), [...names].sort());
});

test('前端构建只编入 VITE_ 开头的环境变量，更新签名私钥进不了安装包', () => {
  const config = readSource(path.join(process.cwd(), 'vite.config.ts'));
  assert.deepEqual([...config.matchAll(/envPrefix: (.+),$/gmu)].map((match) => match[1]), ["['VITE_']"]);
  assert.doesNotMatch(config, /process\.env\.TAURI_(?!ENV_)/u, 'Tauri 2 只设置 TAURI_ENV_ 开头的变量');
});
