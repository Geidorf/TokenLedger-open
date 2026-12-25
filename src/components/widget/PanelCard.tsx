import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { CloudUpload, Power, ScanLine } from 'lucide-react';
import { RoutingStage, RoutingStageEmpty } from '../../features/gateway/RoutingStage';
import type { RoutingScene, SceneFlow } from '../../features/gateway/routingScene';
import { describeQuotaItem, quotaItemBlock, quotaStateTail, type CardModel, type CardQuotaItem } from './cardModel';
import { ChangeChip, QuotaNotice, Status, type QuotaNoticeActions } from './LedgerCard';
import { meterFillTransform } from '../../utils/motion';
import { t } from '../../i18n';

/**
 * 「托盘面板」板式 364×560（菜单栏 / 托盘增强）。从上到下：
 * - 今日：预估费用大数字 + 有效 Token、记录数与较昨日同期；
 * - 额度：每个窗口一条横条，写「可用 N%」与重置倒计时（与 Android「额度条」小组件同一口径）；
 * - 网关：运行状态 + 紧凑路由舞台（与路由页、「实时路由」板式同一个组件）+ 最近三条路由；
 * - 快捷开关：网关（模型接入）、后台同步、后台扫描。
 * 数据都由 `WidgetView` 读好传进来：挂件窗口能调哪些命令只看 `WidgetView` 里字面写出的 invoke。
 */

/** 面板里最多画几条额度横条；再多写「另有 N 条」。 */
const PANEL_QUOTA_LIMIT = 4;
/** 最近路由最多列几条。 */
const PANEL_RECENT_LIMIT = 3;

export type PanelToggleTarget = 'gateway' | 'sync' | 'scan';

/** `tray_panel_status` / `tray_panel_toggle` 的返回（Rust `TrayPanelStatus`）。 */
export interface TrayPanelStatus {
  gatewayEnabled: boolean;
  gatewayRunning: boolean;
  gatewayPort: number;
  gatewayFailed: boolean;
  /** 网关开着但没有启用的供应商：不会启动。 */
  gatewayNoProvider: boolean;
  syncPaused: boolean;
  scanPaused: boolean;
  scanIntervalSecs: number;
}

export interface PanelControls {
  /** null = 还在读，或设置页预览。 */
  status: TrayPanelStatus | null;
  /** 正在切换的那一项：按钮转圈、禁用，避免连点。 */
  pending: PanelToggleTarget | null;
  error: string;
  onToggle: (target: PanelToggleTarget, enabled: boolean) => void;
  /** 网关开着时点它：去主窗口「模型接入」关（那里会先检查仍指向网关的 Agent）。 */
  onCloseGateway: () => void;
}

export function gatewayState(status: TrayPanelStatus | null): { text: string; tone: 'ok' | 'off' | 'warn' | 'unknown' } {
  if (!status) return { text: '—', tone: 'unknown' };
  if (!status.gatewayEnabled) return { text: t('widgetPanel.gateway.off'), tone: 'off' };
  if (status.gatewayRunning) return { text: t('widgetPanel.gateway.running', { port: status.gatewayPort }), tone: 'ok' };
  if (status.gatewayFailed) return { text: t('widgetPanel.gateway.failed'), tone: 'warn' };
  if (status.gatewayNoProvider) return { text: t('widgetPanel.gateway.noProvider'), tone: 'warn' };
  return { text: t('widgetPanel.gateway.starting'), tone: 'warn' };
}

function formatAgo(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return t('widgetPanel.ago.seconds', { count: seconds });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('widgetPanel.ago.minutes', { count: minutes });
  return t('widgetPanel.ago.hours', { count: Math.round(minutes / 60) });
}

/** 一条最近路由的短句：「claude → anthropic」，切换过写「relay ✕ → anthropic」。 */
export function describeRecentRoute(flow: SceneFlow): { path: string; outcome: 'ok' | 'failed' | 'pending' } {
  const hops = flow.hops.map((hop, index) => (
    index < flow.hops.length - 1 || hop.outcome === 'failed' || hop.outcome === 'rejected' ? `${hop.target} ✕` : hop.target
  ));
  const path = hops.length > 0 ? `${flow.agent} → ${hops.join(' → ')}` : t('widgetPanel.route.picking', { agent: flow.agent });
  const outcome = flow.phase === 'failed' ? 'failed' : flow.phase === 'inflight' ? 'pending' : 'ok';
  return { path, outcome };
}

function QuotaBar({ item, now }: { item: CardQuotaItem; now: number }) {
  const block = quotaItemBlock(item, now);
  const tail = block ? (block.self ? block.recovery : block.text) : quotaStateTail(item, now);
  const source = `${item.provider}${item.group ? ` · ${item.group}` : ''}`;
  return (
    <li className="wl-qbar" data-level={item.level} data-stale={item.stale ? 'true' : undefined} aria-label={describeQuotaItem(item, now)}>
      <div className="wl-qbar-head" aria-hidden="true">
        <span className="wl-qbar-name" title={`${source} ${item.label}`}>
          <span className="wl-wname-head">{source}</span>
          <span className="wl-wname-tail">{` ${item.label}`}</span>
        </span>
        {tail && <span className="wl-qbar-tail">{tail}</span>}
        <span className="wl-qbar-value">{block?.self ? block.state : t('widgetPanel.quotaAvailable', { percent: item.available })}</span>
      </div>
      <div className="wl-qbar-track" aria-hidden="true">
        <i style={{ transform: meterFillTransform(item.available) }} />
      </div>
    </li>
  );
}

/** 按钮上写短名，读屏与悬停提示用全名。 */
const TOGGLES: ReadonlyArray<{ id: PanelToggleTarget; label: string; name: string; icon: LucideIcon; hint: string }> = [
  { id: 'gateway', get label() { return t('widgetPanel.toggle.gateway'); }, get name() { return t('widgetPanel.toggle.gatewayName'); }, icon: Power, get hint() { return t('widgetPanel.toggle.gatewayHint'); } },
  { id: 'sync', get label() { return t('widgetPanel.toggle.sync'); }, get name() { return t('widgetPanel.toggle.syncName'); }, icon: CloudUpload, get hint() { return t('widgetPanel.toggle.syncHint'); } },
  { id: 'scan', get label() { return t('widgetPanel.toggle.scan'); }, get name() { return t('widgetPanel.toggle.scanName'); }, icon: ScanLine, get hint() { return t('widgetPanel.toggle.scanHint'); } },
];

function toggleOn(status: TrayPanelStatus, id: PanelToggleTarget): boolean {
  if (id === 'gateway') return status.gatewayEnabled;
  if (id === 'sync') return !status.syncPaused;
  return !status.scanPaused;
}

function Toggles({
  controls,
  staticPreview,
  showGateway,
}: {
  controls: PanelControls | null;
  staticPreview: boolean;
  showGateway: boolean;
}) {
  const status = controls?.status ?? null;
  const visibleToggles = showGateway ? TOGGLES : TOGGLES.filter((toggle) => toggle.id !== 'gateway');
  return (
    <div className="wl-toggles" role="group" aria-label={t('widgetPanel.togglesAria')}>
      {visibleToggles.map((toggle) => {
        const on = status ? toggleOn(status, toggle.id) : toggle.id !== 'gateway';
        const glyph = <toggle.icon size={15} strokeWidth={2} aria-hidden="true" />;
        const body = (
          <>
            {glyph}
            <span className="wl-toggle-label">{toggle.label}</span>
            <span className="wl-toggle-state" aria-hidden="true">{t(on ? 'widgetPanel.on' : 'widgetPanel.off')}</span>
          </>
        );
        if (staticPreview || !controls || !status) {
          return <span key={toggle.id} className="wl-toggle" data-on={on ? 'true' : undefined} title={toggle.hint}>{body}</span>;
        }
        const pending = controls.pending === toggle.id;
        return (
          <button
            key={toggle.id}
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={toggle.name}
            className="wl-toggle"
            data-on={on ? 'true' : undefined}
            data-pending={pending ? 'true' : undefined}
            disabled={controls.pending !== null}
            title={toggle.hint}
            onClick={() => (toggle.id === 'gateway' && on ? controls.onCloseGateway() : controls.onToggle(toggle.id, !on))}
          >
            {body}
          </button>
        );
      })}
    </div>
  );
}

export function PanelCard({ model, now, scene, loaded, controls, noticeActions, toolbar, staticPreview = false }: {
  model: CardModel;
  now: number;
  /** null = 设置页预览：不读网关，只画示意。 */
  scene: RoutingScene | null;
  loaded: boolean;
  controls: PanelControls | null;
  noticeActions?: QuotaNoticeActions | null;
  /** 桌面小组件的悬停工具条（盖在「更新于」上）。 */
  toolbar?: ReactNode;
  staticPreview?: boolean;
}) {
  const quota = model.quota;
  const items = quota.kind === 'ready' ? quota.items.slice(0, PANEL_QUOTA_LIMIT) : [];
  const hidden = quota.kind === 'ready' ? quota.items.length - items.length : 0;
  const showGateway = Boolean(controls?.status?.gatewayEnabled) || Boolean(scene && !scene.empty);
  const gateway = gatewayState(controls?.status ?? null);
  const recent = scene && !scene.empty ? scene.flows.slice(0, PANEL_RECENT_LIMIT) : [];
  return (
    <div className="wl-card" data-layout="panel">
      <section className="wl-panel-usage" aria-label={t('widgetPanel.usageAria')}>
        <div className="wl-row wl-title">
          <span className="wl-cap">{t('widgetPanel.today')}</span>
          <Status status={model.status} className="wl-under-toolbar" />
        </div>
        {toolbar}
        <div className="wl-panel-hero">
          <div className="wl-panel-hero-main">
            <span className="wl-num wl-panel-cost">{model.cost}</span>
            <span className="wl-meta">{t('widget.estimatedCost')}</span>
          </div>
          <div className="wl-panel-hero-side">
            <span className="wl-panel-tokens"><b>{model.tokens}</b> {t('widget.effectiveTokens')}</span>
            <span className="wl-meta">{t('widgetPanel.records', { count: model.records })}</span>
            <ChangeChip change={model.change} short />
          </div>
        </div>
      </section>
      <hr className="wl-hr" />
      <section className="wl-panel-quota" aria-label={t('widgetPanel.quotaAria')}>
        <div className="wl-row wl-title">
          <span className="wl-cap">{t('widgetPanel.quotaCap')}</span>
          <span className="wl-meta">
            {quota.kind !== 'ready' ? '' : hidden > 0
              ? t('widgetPanel.quotaHidden', { shown: items.length, hidden })
              : t('widgetPanel.quotaSorted', { count: quota.items.length })}
          </span>
        </div>
        {quota.kind === 'ready' ? (
          <ul className="wl-qbars">
            {items.map((item) => <QuotaBar key={item.key} item={item} now={now} />)}
          </ul>
        ) : (
          <QuotaNotice quota={quota} actions={noticeActions} ringSize={44} />
        )}
      </section>
      {showGateway && (
        <>
          <hr className="wl-hr" />
          <section className="wl-panel-gateway" aria-label={t('widgetPanel.gatewayAria')}>
            <div className="wl-row wl-title">
              <span className="wl-cap">{t('widgetPanel.gatewayCap')}</span>
              <span className="wl-gw-state" data-tone={gateway.tone}><i aria-hidden="true" />{gateway.text}</span>
            </div>
            <div className="wl-panel-stage">
              {!scene ? (
                <div className="rs-empty is-compact" role="note">
                  <b>{t('widgetPanel.stageEmptyTitle')}</b>
                  <span>{t('widgetPanel.stageEmptyBody')}</span>
                </div>
              ) : !loaded ? null : scene.empty ? (
                <RoutingStageEmpty scene={scene} variant="compact" />
              ) : (
                <RoutingStage scene={scene} variant="compact" title={t('widgetPanel.stageAria')} />
              )}
            </div>
            {recent.length > 0 && (
              <ol className="wl-recent" aria-label={t('widgetPanel.recentAria')}>
                {recent.map((flow) => {
                  const route = describeRecentRoute(flow);
                  return (
                    <li key={flow.id} data-outcome={route.outcome}>
                      <i aria-hidden="true" />
                      <span className="wl-recent-path">{route.path}</span>
                      <span className="wl-meta">{route.outcome === 'pending' ? t('widgetPanel.pending') : formatAgo(flow.at, Date.now())}</span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </>
      )}
      <Toggles controls={controls} staticPreview={staticPreview} showGateway={showGateway} />
      {controls?.error && <span className="wl-meta is-error wl-panel-error" role="alert">{controls.error}</span>}
    </div>
  );
}
