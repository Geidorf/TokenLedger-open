import { useRef, type ReactNode } from 'react';
import type { WidgetLayout } from '../../utils/widgetConfig';
import type { MetricChange } from '../../utils/metricChange';
import {
  QUOTA_OVERVIEW_LIMIT,
  TIER_WORDS,
  describeQuotaItem,
  quotaItemBlock,
  hiddenQuotaHint,
  quotaStateTail,
  type CardModel,
  type CardQuota,
  type CardQuotaItem,
  type CardStatus,
} from './cardModel';
import { LedgerRing } from './LedgerRing';
import { ToolComposition } from './ToolComposition';
import { TrendSpark } from './TrendSpark';
import { useAwaited } from '../../hooks/useAwaited';
import { useMovedItems } from '../../hooks/useMovedItems';
import { t } from '../../i18n';

/**
 * 「账本圆环」卡片的四种板式（T10.192，方案 §6.4）。尺寸与内容：
 * - 用量详情 364×388：标题行；44px 大数字 + 较昨日同期胶囊，右侧预估费用与记录数；74px 走势；
 *   输入 / 输出 / 缓存（单列）；8px 工具构成条 + 图例；两枚 44px 迷你圆环（最紧两个窗口）。
 * - 额度与用量 364×172：左 92px 圆环（最紧窗口）；右有效 Token + 胶囊、预估费用、「更新于 · 另有 N 个窗口」。
 * - 额度总览 364×272：2 行 × 3 个 64px 圆环，标题行写窗口总数，超过 6 个写「+N」。
 * - 单行消耗 364×104：有效 Token + 胶囊 │ 预估费用。
 * 托盘挂件在卡片上方多一条 26px 的顶栏（`WidgetChrome`），卡片本身不变。
 * DOM 顺序即视觉顺序（读屏按看到的顺序读）；桌面悬停工具条插在它要盖住的那一行后面。
 */

export interface QuotaNoticeActions {
  openSettings: () => void;
  openMain: () => void;
}

interface LedgerCardProps {
  layout: WidgetLayout;
  model: CardModel;
  now: number;
  /** 额度提示里的按钮：只有托盘挂件给；桌面小组件平时不显示任何按钮，设置页预览是静态的。 */
  noticeActions?: QuotaNoticeActions | null;
  /** 桌面小组件的悬停工具条。 */
  toolbar?: ReactNode;
  /** 换了范围、新的一段还没读到：画的仍是上一段（标题写它自己的范围），等得久了变淡。 */
  held?: boolean;
}

/** 四种板式共用的来去：`entry` 给第一次读到的统计，`quotaEntry` 给第一次读到的额度，`held` 给跟着范围走的部分。 */
interface LayoutProps extends Omit<LedgerCardProps, 'layout' | 'held'> {
  entry: string;
  quotaEntry: string;
  held: { 'data-held'?: true };
}

export function Status({ status, className = '' }: { status: CardStatus; className?: string }) {
  if (status.error) {
    return (
      <span className={`wl-meta is-error ${className}`} role="alert" title={status.description ?? status.text}>
        <span aria-hidden={status.description ? true : undefined}>{status.text}</span>
        {status.description && <span className="sr-only">{status.description}</span>}
      </span>
    );
  }
  return <span className={`wl-meta ${className}`}>{status.text}</span>;
}

/** 较上期同期胶囊：中性色，不用红绿表达好坏；读屏读完整句子（与看板 KPI 同一个 description）。 */
export function ChangeChip({ change, short = false, className = '' }: { change: MetricChange | null; short?: boolean; className?: string }) {
  if (!change) return null;
  return (
    <span className={`wl-chip${className}`} data-direction={change.direction ?? 'none'}>
      <span aria-hidden="true">{short ? change.headline : `${change.headline} ${change.period}`}</span>
      <span className="sr-only">{change.description}</span>
    </span>
  );
}

/** 档位词；此刻用不了时改写「已用完」或是哪个更长的窗口用完了，颜色仍是告急那一档。 */
function TierWord({ item, now }: { item: CardQuotaItem; now: number }) {
  const block = quotaItemBlock(item, now);
  const level = block ? 'critical' : item.level;
  return <span className="wl-tier" data-level={level}>{block?.state ?? TIER_WORDS[level]}</span>;
}

/**
 * 窗口名：「来源 · 分组 窗口」或「分组 窗口」。窄格子里只截前半（来源与分组），
 * 窗口短名永远写全——同一来源的两个「每周」靠它分开。
 */
function WindowName({ item, withProvider }: { item: CardQuotaItem; withProvider: boolean }) {
  const head = withProvider ? `${item.provider}${item.group ? ` · ${item.group}` : ''}` : item.group;
  const tail = head ? `${withProvider && !item.group ? ' · ' : ' '}${item.label}` : item.label;
  return (
    <span className="wl-wname" title={`${head}${tail}`}>
      {head && <span className="wl-wname-head">{head}</span>}
      <span className="wl-wname-tail">{tail}</span>
    </span>
  );
}

export function QuotaNotice({ quota, actions, ringSize }: {
  quota: Exclude<CardQuota, { kind: 'ready' }>;
  actions?: QuotaNoticeActions | null;
  /** 只有「读取失败」用得到：虚线空槽按所在板式平时画的环尺寸给，其余状态不画环（P2-1）。 */
  ringSize: 44 | 64 | 92;
}) {
  if (quota.kind === 'loading') {
    return <div className="wl-notice tl-late" role="status"><span>{t('widgetCard.quotaReading')}</span></div>;
  }
  if (quota.kind === 'failed') {
    // 整次读取失败：虚线空槽 + 「不可用」，与「没有来源」分开，不给「去授权」按钮
    // （P2-1，方案 §5、DESIGN §6.4）。环心仍写「—」，「不可用」写在环外，与其余状态词同一位置。
    return (
      <div className="wl-notice">
        <LedgerRing size={ringSize} available={null} level={null} unavailable />
        <span>{t('widgetCard.quotaUnavailable')}</span>
      </div>
    );
  }
  if (quota.kind === 'pinned-missing') {
    return (
      <div className="wl-notice">
        <span>{t('widgetCard.quotaPinnedEmpty', { name: quota.name })}</span>
        {actions && <button type="button" className="wl-link" onClick={actions.openSettings}>{t('widgetCard.goSettings')}</button>}
      </div>
    );
  }
  return (
    <div className="wl-notice">
      <span>{t('widgetCard.quotaEmpty')}</span>
      {actions && <button type="button" className="wl-link" onClick={actions.openMain}>{t('widgetCard.goAuthorize')}</button>}
    </div>
  );
}

/** 按吃紧程度排的一组额度：读数变了、次序跟着变时，各自滑到新位置。 */
export function QuotaItems({ items, className, label, children }: {
  items: readonly CardQuotaItem[];
  className: string;
  label?: string;
  children: (item: CardQuotaItem) => ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  useMovedItems(list, items.map((item) => item.key).join());
  return <ul ref={list} className={className} aria-label={label}>{items.map(children)}</ul>;
}

// ── 用量详情 ──────────────────────────────────────────────────────────────────

function MiniRing({ item, now }: { item: CardQuotaItem; now: number }) {
  const tail = quotaStateTail(item, now);
  return (
    <li className="wl-mini">
      <span className="sr-only">{describeQuotaItem(item, now)}</span>
      <LedgerRing size={44} available={item.available} level={item.level} stale={item.stale} />
      <span className="wl-mini-text" aria-hidden="true">
        <span className="wl-who" title={`${item.provider} · ${item.window}`}>{item.provider}<span className="wl-dot"> </span>{item.window}</span>
        <span className="wl-st"><TierWord item={item} now={now} />{tail && ` · ${tail}`}</span>
      </span>
    </li>
  );
}

function UsageLayout({ model, now, noticeActions, toolbar, entry, quotaEntry, held }: LayoutProps) {
  const quota = model.quota;
  return (
    <>
      <div className="wl-row wl-title tl-held" {...held}>
        <span className="wl-cap">{t('widgetCard.capEffective', { range: model.rangeLabel })}</span>
        <Status status={model.status} className={`wl-under-toolbar${entry}`} />
      </div>
      {toolbar}
      <div className="wl-hero tl-held" {...held}>
        <div className="wl-hero-main">
          <span className={`wl-num wl-hero-num${entry}`}>{model.tokens}</span>
          <ChangeChip change={model.change} className={entry} />
        </div>
        <div className="wl-hero-side">
          <span className="wl-meta">{t('widget.estimatedCost')}</span>
          <span className={`wl-num wl-hero-cost${entry}`}>{model.cost}</span>
          <span className={`wl-meta${entry}`}>{t('widgetCard.records', { count: model.records })}</span>
        </div>
      </div>
      <TrendSpark trend={model.trend} rangeLabel={model.rangeLabel} loading={model.loading} entry={entry} held={held} />
      <dl className="wl-kv tl-held" {...held}>
        <div><dt>{t('widgetCard.input')}</dt><dd className={entry || undefined}>{model.input}</dd></div>
        <div><dt>{t('widgetCard.output')}</dt><dd className={entry || undefined}>{model.output}</dd></div>
        <div><dt>{t('widgetCard.cache')}</dt><dd className={entry || undefined}>{model.cache}</dd></div>
      </dl>
      <ToolComposition tools={model.tools} loading={model.loading} entry={entry} held={held} />
      <hr className="wl-hr" />
      {quota.kind === 'ready' ? (
        <QuotaItems items={quota.items.slice(0, 2)} className={`wl-minis${quotaEntry}`} label={t('widgetCard.tightestAria')}>
          {(item) => <MiniRing key={item.key} item={item} now={now} />}
        </QuotaItems>
      ) : (
        <div className="wl-minis is-notice"><QuotaNotice quota={quota} actions={noticeActions} ringSize={44} /></div>
      )}
    </>
  );
}

// ── 额度与用量 ────────────────────────────────────────────────────────────────

function ComboLayout({ model, now, noticeActions, toolbar, entry, quotaEntry, held }: LayoutProps) {
  const quota = model.quota;
  const top = quota.kind === 'ready' ? quota.items[0] : null;
  const hidden = quota.kind === 'ready' ? quota.items.length - 1 : 0;
  const tail = top ? quotaStateTail(top, now) : null;
  return (
    <>
      <div className={`wl-combo-ring${top ? quotaEntry : ''}`}>
        {top ? (
          <>
            <span className="sr-only">{describeQuotaItem(top, now)}</span>
            <LedgerRing key={top.key} size={92} available={top.available} level={top.level} stale={top.stale} sub={t('widgetCard.available')} />
            <span className="wl-who" aria-hidden="true"><WindowName item={top} withProvider /></span>
            <span className="wl-st" aria-hidden="true"><TierWord item={top} now={now} />{tail && ` · ${tail}`}</span>
          </>
        ) : (
          <QuotaNotice quota={quota as Exclude<CardQuota, { kind: 'ready' }>} actions={noticeActions} ringSize={92} />
        )}
      </div>
      <span className="wl-vr" aria-hidden="true" />
      <div className="wl-combo-main tl-held" {...held}>
        <div>
          <span className="wl-cap">{t('widgetCard.capEffective', { range: model.rangeLabel })}</span>
          <div className="wl-num-row">
            <span className={`wl-num wl-combo-num${entry}`}>{model.tokens}</span>
            <ChangeChip change={model.change} className={entry} short />
          </div>
        </div>
        <hr className="wl-hr" />
        <div>
          <span className="wl-cap">{t('widget.estimatedCost')}</span>
          <span className={`wl-num wl-combo-cost${entry}`}>{model.cost}</span>
        </div>
        <p className={`wl-meta wl-combo-meta wl-under-toolbar${entry}`}>
          <Status status={model.status} />
          {hidden > 0 && (
            <>
              {t('widgetCard.moreWindows', { count: hidden })}
              <span className="sr-only">{t('widgetCard.separator')}{hiddenQuotaHint(hidden + 1)}</span>
            </>
          )}
        </p>
        {toolbar}
      </div>
    </>
  );
}

// ── 额度总览 ──────────────────────────────────────────────────────────────────

function QuotaCell({ item, now }: { item: CardQuotaItem; now: number }) {
  // 用完的格子第二行要写几点恢复，窗口名并到第一行。
  const usedUp = quotaItemBlock(item, now)?.self;
  const tail = quotaStateTail(item, now);
  return (
    <li className="wl-cell">
      <span className="sr-only">{describeQuotaItem(item, now)}</span>
      <LedgerRing size={64} available={item.available} level={item.level} stale={item.stale} />
      {usedUp ? (
        <>
          <span className="wl-who" aria-hidden="true"><WindowName item={item} withProvider /></span>
          <span className="wl-st" aria-hidden="true"><TierWord item={item} now={now} />{tail && ` · ${tail}`}</span>
        </>
      ) : (
        <>
          <span className="wl-who" aria-hidden="true" title={item.provider}>{item.provider}</span>
          <span className="wl-st" aria-hidden="true">
            <WindowName item={item} withProvider={false} />
            <span className="wl-st-tier">{' · '}<TierWord item={item} now={now} /></span>
          </span>
        </>
      )}
    </li>
  );
}

function QuotaLayout({ model, now, noticeActions, toolbar, entry, quotaEntry }: LayoutProps) {
  const quota = model.quota;
  const items = quota.kind === 'ready' ? quota.items : [];
  const shown = items.slice(0, QUOTA_OVERVIEW_LIMIT);
  const more = items.length - shown.length;
  return (
    <>
      <div className="wl-row wl-title">
        <span className="wl-cap">{t('widgetCard.quotaByTightness')}</span>
        <span className={`wl-meta wl-under-toolbar${entry}`}>
          {quota.kind === 'ready' && (
            <>
              {t('widgetCard.windowCount', { count: items.length })}
              {more > 0 && (
                <>
                  {` · +${more}`}
                  <span className="sr-only">{t('widgetCard.hiddenSuffix', { count: more, hint: hiddenQuotaHint(items.length) })}</span>
                </>
              )}
              {' · '}
            </>
          )}
          <Status status={model.status} />
        </span>
      </div>
      {toolbar}
      {quota.kind === 'ready' ? (
        <QuotaItems items={shown} className={`wl-quota-grid${quotaEntry}`} label={t('widgetCard.quotaGridAria')}>
          {(item) => <QuotaCell key={item.key} item={item} now={now} />}
        </QuotaItems>
      ) : (
        <div className="wl-quota-grid is-notice"><QuotaNotice quota={quota} actions={noticeActions} ringSize={64} /></div>
      )}
    </>
  );
}

// ── 单行消耗 ──────────────────────────────────────────────────────────────────

function CompactLayout({ model, toolbar, entry, held }: LayoutProps) {
  return (
    <>
      <div className="wl-compact-main tl-held" {...held}>
        <span className="wl-cap">{t('widgetCard.capEffective', { range: model.rangeLabel })}</span>
        <div className="wl-num-row">
          <span className={`wl-num wl-compact-num${entry}`}>{model.tokens}</span>
          <ChangeChip change={model.change} className={entry} short />
        </div>
        {/* 视觉稿里这块没有「更新于」：正常时只给读屏，读取中、历史快照与失败才写出来。 */}
        {model.status.notable ? <Status status={model.status} /> : <span className="sr-only">{model.status.text}</span>}
      </div>
      <span className="wl-vr" aria-hidden="true" />
      <div className="wl-compact-side tl-held" {...held}>
        <span className="wl-cap wl-under-toolbar">{t('widget.estimatedCost')}</span>
        {toolbar}
        <span className={`wl-num wl-compact-cost${entry}`}>{model.cost}</span>
      </div>
    </>
  );
}

export function LedgerCard({ layout, held = false, ...rest }: LedgerCardProps) {
  const { loading, status, quota } = rest.model;
  const waiting = loading && !status.error;
  const props: LayoutProps = {
    ...rest,
    entry: useAwaited(waiting) ? ' tl-arrive' : '',
    quotaEntry: useAwaited(quota.kind === 'loading') ? ' tl-arrive' : '',
    held: { 'data-held': held || undefined },
  };
  return (
    <div className={waiting ? 'wl-card tl-late' : 'wl-card'} data-layout={layout} aria-busy={held || undefined}>
      {layout === 'combo' ? <ComboLayout {...props} />
        : layout === 'quota' ? <QuotaLayout {...props} />
          : layout === 'compact' ? <CompactLayout {...props} />
            : <UsageLayout {...props} />}
    </div>
  );
}
