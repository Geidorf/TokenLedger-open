import { memo, useId, useRef, useState, type CSSProperties, type FocusEvent, type MouseEvent } from 'react';
import { CalendarDays, Clock } from 'lucide-react';
import { formatEstimatedUsd, formatNum, formatTokens } from '../utils/format';
import { describeRhythmDelta, rhythmLevel, type Rhythm, type RhythmCell } from '../utils/insightRules';
import { InfoTip } from './InfoTip';
import { useLang, t } from '../i18n';

interface UsageRhythmPanelProps {
  rhythm: Rhythm;
}

interface ActiveCell {
  index: number;
  /** 相对 `.rhythm-strip-wrap` 的锚点（格子顶部中点），像素。 */
  left: number;
  top: number;
}

const TOOLTIP_HALF_WIDTH = 104;

function percent(share: number): string {
  return `${Math.round(share * 100)}%`;
}

/** 悬浮详情卡（T10.111）：只渲染有数据的行，缺来源的行不占位、不写 0。 */
function RhythmTooltip({ cell, id, mode }: { cell: RhythmCell; id: string; mode: Rhythm['mode'] }) {
  const detail = cell.detail ?? null;
  const delta = detail ? describeRhythmDelta(detail.tokens, detail.previousTokens) : null;
  const trend = delta?.trend ?? null;
  return (
    <div className="rhythm-tooltip" role="tooltip" id={id}>
      <div className="rhythm-tooltip-head">
        <strong>{detail?.range ?? cell.key}</strong>
        {cell.state === 'in-progress' && <span className="rhythm-tooltip-flag">{t('rhythmPanel.inProgress')}</span>}
        {cell.state === 'future' && <span className="rhythm-tooltip-flag is-muted">{t('rhythmPanel.notStarted')}</span>}
      </div>
      {detail ? (
        <>
          <div className="rhythm-tooltip-value">
            <b>{formatTokens(detail.tokens)}</b>
            <span>{t(mode === 'hour' ? 'rhythmPanel.tokens' : 'rhythmPanel.dailyTokens')}</span>
          </div>
          <dl className="rhythm-tooltip-grid">
            {detail.share !== null && (<><dt>{detail.shareLabel}</dt><dd>{percent(detail.share)}</dd></>)}
            {detail.cost !== null && (<><dt>{t('rhythmPanel.cost')}</dt><dd>{formatEstimatedUsd(detail.cost)}</dd></>)}
            {detail.requests !== null && (<><dt>{t('rhythmPanel.requests')}</dt><dd>{t('rhythmPanel.requestsUnit', { count: formatNum(detail.requests) })}</dd></>)}
            {detail.previousTokens !== null && (
              <>
                <dt>{detail.previousLabel}</dt>
                <dd>
                  {formatTokens(detail.previousTokens)}
                  {delta && <em data-trend={trend ?? 'flat'}>{delta.text}</em>}
                </dd>
              </>
            )}
            {detail.topTool && (<><dt>{t('rhythmPanel.topTool')}</dt><dd>{detail.topTool.name} · {percent(detail.topTool.share)}</dd></>)}
            {detail.note && (<><dt>{t('rhythmPanel.note')}</dt><dd>{detail.note}</dd></>)}
          </dl>
        </>
      ) : (
        <p className="rhythm-tooltip-empty">
          {t(cell.state === 'future' ? 'rhythmPanel.futureHint' : 'rhythmPanel.noDataHint')}
        </p>
      )}
    </div>
  );
}

function UsageRhythmPanelComponent({ rhythm }: UsageRhythmPanelProps) {
  // 订阅语言：文案走模块级 `t()`，组件本身要靠这里在切换语言时重渲染。
  useLang();
  const [active, setActive] = useState<ActiveCell | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const tooltipId = useId();
  const max = rhythm.cells.reduce((best, cell) => (cell.state === 'future' ? best : Math.max(best, cell.value)), 0);
  const activeCell = active ? rhythm.cells[active.index] : null;

  const activate = (index: number, target: HTMLElement) => {
    const wrap = wrapRef.current?.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    const width = wrap?.width ?? 0;
    const rawLeft = wrap ? rect.left - wrap.left + rect.width / 2 : 0;
    const left = width > TOOLTIP_HALF_WIDTH * 2
      ? Math.min(width - TOOLTIP_HALF_WIDTH, Math.max(TOOLTIP_HALF_WIDTH, rawLeft))
      : rawLeft;
    setActive({ index, left, top: wrap ? rect.top - wrap.top : 0 });
  };
  const onEnter = (index: number) => (event: MouseEvent<HTMLDivElement>) => activate(index, event.currentTarget);
  const onFocus = (index: number) => (event: FocusEvent<HTMLDivElement>) => activate(index, event.currentTarget);
  const onBlur = (index: number) => () => setActive((current) => (current?.index === index ? null : current));
  const anchorStyle: CSSProperties | undefined = active ? { left: `${active.left}px`, top: `${active.top}px` } : undefined;

  const header = (
    <div className="panel-header">
      <div className="panel-title">
        <span className="panel-icon tone-warning" aria-hidden="true">
          {rhythm.mode === 'hour' ? <Clock className="h-4 w-4" /> : <CalendarDays className="h-4 w-4" />}
        </span>
        <span>{t(rhythm.mode === 'hour' ? 'rhythmPanel.title.hour' : 'rhythmPanel.title.weekday')}</span>
        <InfoTip label={t('rhythmPanel.infoLabel')}>
          {rhythm.mode === 'hour'
            ? t('rhythmPanel.info.hour')
            : t('rhythmPanel.info.weekday')}
        </InfoTip>
      </div>
    </div>
  );

  if (rhythm.withheld) {
    // 观测不足（某个星期几少于 2 个完整日）：不画色阶，只说明原因（T10.159，审计 Q4）。
    return (
      <section className="panel usage-rhythm-panel" aria-label={t(rhythm.mode === 'hour' ? 'rhythmPanel.aria.hour' : 'rhythmPanel.aria.weekday')}>
        {header}
        <div className="rhythm-foot">
          <div className="rhythm-summary" role="status">{rhythm.summary}</div>
        </div>
      </section>
    );
  }

  return (
    <section className="panel usage-rhythm-panel" aria-label={t(rhythm.mode === 'hour' ? 'rhythmPanel.aria.hour' : 'rhythmPanel.aria.weekday')}>
      {header}

      <div className="rhythm-strip-wrap" ref={wrapRef} onMouseLeave={() => setActive(null)}>
        <div className={`rhythm-strip ${rhythm.mode === 'hour' ? 'is-hour' : 'is-weekday'}`}>
          {rhythm.cells.map((cell, index) => (
            <div
              key={cell.key}
              className={`rhythm-cell is-${cell.state}`}
              data-level={rhythmLevel(cell.state === 'future' ? 0 : cell.value, max)}
              role="img"
              aria-label={cell.title}
              aria-describedby={active?.index === index ? tooltipId : undefined}
              tabIndex={cell.state === 'future' ? -1 : 0}
              onMouseEnter={onEnter(index)}
              onFocus={onFocus(index)}
              onBlur={onBlur(index)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setActive(null);
              }}
            />
          ))}
        </div>
        {activeCell && (
          <div className="rhythm-tooltip-anchor" style={anchorStyle}>
            <RhythmTooltip cell={activeCell} id={tooltipId} mode={rhythm.mode} />
          </div>
        )}
      </div>
      <div className={`rhythm-axis ${rhythm.mode === 'hour' ? 'is-hour' : 'is-weekday'}`} aria-hidden="true">
        {rhythm.cells.map((cell) => (
          <span key={cell.key} className="rhythm-axis-label">{cell.label}</span>
        ))}
      </div>

      <div className="rhythm-foot">
        <div className="rhythm-summary" role="status">{rhythm.summary}</div>
        <div className="rhythm-legend" role="img" aria-label={t('rhythmPanel.legendAria')}>
          <span>{t('rhythmPanel.legendLow')}</span>
          {[1, 2, 3, 4, 5].map((level) => <i key={level} data-level={level} />)}
          <span>{t('rhythmPanel.legendHigh')}</span>
        </div>
      </div>
    </section>
  );
}

export const UsageRhythmPanel = memo(UsageRhythmPanelComponent);
export default UsageRhythmPanel;
