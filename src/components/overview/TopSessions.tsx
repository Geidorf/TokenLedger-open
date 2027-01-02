import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useBehaviorAnalysis } from '../../hooks/useBehaviorAnalysis';
import { useMovedItems } from '../../hooks/useMovedItems';
import { openSessionDetail, isRealSessionId } from '../../features/sessionDetail/sessionDetailRoute';
import type { CustomDateRange, RangeKey } from '../../types';
import { MAX_CUSTOM_RANGE_DAYS } from '../../utils/contracts/statsQuery';
import { formatEstimatedUsd, formatTokens } from '../../utils/format';
import { toolDisplayName } from '../../utils/toolDisplayName';
import { t, useLang } from '../../i18n';
import { ActionLabel } from '../ActionLabel';
import { BrandIcon } from '../brand/BrandIcon';
import { Disclosure, DisclosureNote } from '../Disclosure';

const SHOWN = 5;

/** 首尾时间：同一天只写一次日期；看单日时连日期也省掉。 */
function when(firstAt: string | undefined, lastAt: string | undefined, oneDay: boolean): string {
  if (!firstAt) return '';
  const [day, time] = [firstAt.slice(5, 10).replace(/^0/, '').replace(/-0?/, '/'), firstAt.slice(11, 16)];
  const last = lastAt && lastAt.slice(0, 10) === firstAt.slice(0, 10) && lastAt.slice(11, 16) !== time ? `–${lastAt.slice(11, 16)}` : '';
  return `${oneDay ? '' : `${day} `}${time}${last}`;
}

/**
 * 这段时间最贵的几个会话，点开是会话详情。只有本机账本有会话；要重算整段范围，
 * 所以等它快滚到眼前才读，读到之前不占位置。
 */
export function TopSessions({ range, customRange, timezone, dayStartHour, onOpenAll }: {
  range: RangeKey;
  customRange: CustomDateRange | null;
  timezone: string;
  dayStartHour: number;
  onOpenAll: () => void;
}) {
  useLang();
  const anchor = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (near || !anchor.current) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setNear(true);
    }, { rootMargin: '300px' });
    observer.observe(anchor.current);
    return () => observer.disconnect();
  }, [near]);
  const { data, loading, error, reload } = useBehaviorAnalysis({ scope: 'local', range, customRange, timezone, dayStartHour, active: near, sortBy: 'cost' });
  // 换时间段的途中留着上一段的，读到了再换，列表不先塌下去。
  const shown = useRef(data);
  // 没读出来就撤下上一段的，说明并给重试；重试期间这句话留着，读到了再换。
  const failed = useRef(false);
  if (data) { shown.current = data; failed.current = false; }
  else if (error) { shown.current = null; failed.current = true; }
  const sessions = (shown.current?.sessions ?? []).filter((session) => isRealSessionId(session.id) && (session.cost ?? 0) > 0).slice(0, SHOWN);
  const oneDay = Boolean(shown.current && shown.current.meta.start.slice(0, 10) === shown.current.meta.end.slice(0, 10));
  // 会话排行的「总计」有天数上限；真有更早的记录没算进来时才说。
  const meta = shown.current?.meta;
  const since = meta?.range === 'all' && meta.rangeTruncated ? t('topSessions.window', { days: meta.rangeDayLimit ?? MAX_CUSTOM_RANGE_DAYS, from: meta.start }) : null;
  const rows = useRef<HTMLUListElement>(null);
  useMovedItems(rows, sessions.map((session) => `${session.tool}${session.id}`).join());
  return (
    <div ref={anchor} className="top-sessions-anchor">
      <Disclosure open={sessions.length > 0 || failed.current} ready={shown.current !== null || failed.current}>
        {() => (
          <section className="panel top-sessions" aria-label={t('topSessions.aria')} aria-busy={(data === null && !error) || undefined}>
            <div className="overview-card-head">
              <h2>{t('topSessions.title')}</h2>
              <button type="button" className="ghost-inline" onClick={onOpenAll}>{t('topSessions.all')}</button>
            </div>
            {failed.current && (
              <div className="top-sessions-failed" role="alert">
                <span>{t('topSessions.failed')}</span>
                <button type="button" className="secondary-inline" disabled={loading} aria-busy={loading || undefined} onClick={() => void reload()}>
                  <ActionLabel icon={RefreshCw} now={loading && { text: t('topSessions.retry') }}>{t('topSessions.retry')}</ActionLabel>
                </button>
              </div>
            )}
            <ul ref={rows} className="top-sessions-list tl-held" data-held={data === null || undefined}>
              {sessions.map((session) => {
                const tool = toolDisplayName(session.tool);
                const time = when(session.firstAt, session.lastAt, oneDay);
                return (
                  <li key={`${session.tool}${session.id}`}>
                    <button type="button" aria-label={`${t('topSessions.open', { name: `${tool} ${time}` })} ${formatEstimatedUsd(session.cost)}`}
                      onClick={() => openSessionDetail({ sessionId: session.id, tool: session.tool })}>
                      <span className="top-sessions-tool"><BrandIcon name={session.tool} size={16} /><span>{tool}</span></span>
                      <span className="top-sessions-time">{time}</span>
                      <span className="top-sessions-model">{session.topModel}</span>
                      <span className="top-sessions-tokens">{formatTokens(session.tokens)}</span>
                      <b>{formatEstimatedUsd(session.cost)}</b>
                    </button>
                  </li>
                );
              })}
            </ul>
            <DisclosureNote className="stage-note">{since}</DisclosureNote>
          </section>
        )}
      </Disclosure>
    </div>
  );
}
