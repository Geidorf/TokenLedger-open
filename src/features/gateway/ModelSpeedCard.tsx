import { useEffect, useMemo, useRef, useState } from 'react';
import { InfoTip } from '../../components/InfoTip';
import { Seg } from '../../components/kit';
import { Meter } from '../../components/Meter';
import { useMovedItems } from '../../hooks/useMovedItems';
import { t, useLang } from '../../i18n';
import { formatNum } from '../../utils/format';
import { modelSpeed } from './api';
import type { ModelSpeed, ProviderView, SpeedReport } from './types';
import { ProviderIcon } from './ui';
import './modelSpeed.css';

type SpeedOrder = 'speed' | 'wait';

const SHOWN = 10;
const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;

/** 输出速度高的在前，或首字等得短的在前；没有首字时间的排最后。 */
function rankSpeeds(models: readonly ModelSpeed[], order: SpeedOrder): ModelSpeed[] {
  const wait = (item: ModelSpeed) => item.firstTokenMs ?? Number.POSITIVE_INFINITY;
  return [...models]
    .sort((a, b) => (order === 'wait' && wait(a) !== wait(b) ? wait(a) - wait(b) : b.outputTps - a.outputTps))
    .slice(0, SHOWN);
}

/**
 * 模型速度榜：最近几天经网关的成功回复，谁答得快。回复还不够多、读不到时整张卡不出现。
 * `refreshKey` 变了就重读，跟着所在页面的刷新走。
 */
export function ModelSpeedCard({ providers, refreshKey }: { providers: readonly ProviderView[]; refreshKey: unknown }) {
  useLang();
  const [report, setReport] = useState<SpeedReport | null>(null);
  const [order, setOrder] = useState<SpeedOrder>('speed');
  useEffect(() => {
    let current = true;
    modelSpeed().then((next) => { if (current) setReport(next); }, () => { if (current) setReport(null); });
    return () => { current = false; };
  }, [refreshKey]);

  const rows = useMemo(() => rankSpeeds(report?.models ?? [], order), [report, order]);
  const list = useRef<HTMLOListElement>(null);
  useMovedItems(list, rows.map((row) => `${row.provider}/${row.model}`).join());
  if (!report || rows.length === 0) return null;

  // 条和大字跟着所选的排序走：看首字时，条越短越快。
  const byWait = order === 'wait';
  const measure = (row: ModelSpeed) => (byWait ? row.firstTokenMs ?? 0 : row.outputTps);
  const longest = Math.max(1, ...rows.map(measure));
  return (
    <section className="mw-card mw-panel tl-arrive" aria-label={t('gateway.speed.title')}>
      <div className="mw-panel-head">
        <h2>{t('gateway.speed.title')}<InfoTip label={t('gateway.speed.info')}>
          <span>{t('gateway.speed.infoSpeed')}</span>
          <span>{t('gateway.speed.infoSample', { count: report.minReplies })}</span>
        </InfoTip></h2>
        <span>{t('gateway.speed.window', { days: report.windowDays })}</span>
        <Seg value={order} options={[{ id: 'speed', label: t('gateway.speed.output') }, { id: 'wait', label: t('gateway.speed.firstToken') }]} onChange={setOrder} label={t('gateway.speed.order')} size="sm" />
      </div>
      <ol ref={list} className="mw-speed">
        {rows.map((row) => {
          const provider = providers.find((item) => item.id === row.provider);
          const speed = `${row.outputTps.toFixed(row.outputTps < 10 ? 1 : 0)} Token/s`;
          const wait = row.firstTokenMs === null ? t('gateway.speed.noFirstToken') : t('gateway.speed.wait', { time: seconds(row.firstTokenMs) });
          return (
            <li key={`${row.provider}/${row.model}`}>
              {provider ? <ProviderIcon provider={provider} size={22} /> : <span className="mw-brand is-fallback" aria-hidden="true">{row.provider.slice(0, 2).toUpperCase()}</span>}
              <div className="mw-speed-main">
                <span className="mw-speed-name" title={row.model}>{row.model}</span>
                <small>{provider?.name ?? row.provider} · {t('gateway.speed.replies', { count: formatNum(row.replies) })}</small>
                <Meter percent={(measure(row) / longest) * 100} aria-hidden="true" />
              </div>
              <div className="mw-speed-figures">
                <strong>{byWait ? wait : speed}</strong>
                <small>{byWait ? speed : wait}</small>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
