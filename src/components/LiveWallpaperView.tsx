import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { AppSettings, DataScope, StatsData, StatsQueryContext } from '../types';
import { formatEstimatedUsd, formatNum, formatTokens, localeForLang } from '../utils/format';
import { getLang, t, useLang, type MessageKey } from '../i18n';
import { buildWallpaperSnapshot, isHistoricalWallpaperSnapshot } from '../utils/liveWallpaper';
import { beginRequest, invalidateRequest, isCurrentRequest, normalizeStatsQuery, scopeMachineSelection } from '../utils/contracts/statsQuery';
import { readStats } from '../utils/readStats';
import { createVisibleStatsReconciler } from '../utils/statsRefreshSubscription';
import { Disclosure, DisclosureNote } from './Disclosure';
import '../styles/live-wallpaper.css';

interface WallpaperIdentity { scope: DataScope; deviceFilter: string; timezone: string; query: StatsQueryContext; }
interface WallpaperStatsSnapshot { stats: StatsData; identity: WallpaperIdentity; loadedAt: Date; }

function localDateLabel(now: Date): string { return new Intl.DateTimeFormat(localeForLang(getLang()), { month: 'long', day: 'numeric', weekday: 'long' }).format(now); }
function formatSnapshotTime(value: string | null | undefined, format: Intl.DateTimeFormatOptions): string {
  if (!value) return t('wallpaper.timeUnknown');
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? t('wallpaper.timeUnknown') : new Intl.DateTimeFormat(localeForLang(getLang()), format).format(date);
}
function Clock({ now }: { now: Date }) {
  return <header className="live-wallpaper__clock"><time className="live-wallpaper__time" dateTime={now.toISOString()}>{now.toLocaleTimeString(localeForLang(getLang()), { hour: '2-digit', minute: '2-digit', hour12: false })}</time><p>{localDateLabel(now)}</p></header>;
}
function Trend({ values, historical }: { values: number[]; historical: boolean }) {
  if (values.length < 2 || values.every((value) => value === 0)) return <span className="live-wallpaper__muted">{t('wallpaper.noTrend')}</span>;
  const max = Math.max(...values, 1);
  const points = values.map((value, index) => `${(index / (values.length - 1)) * 100},${100 - (value / max) * 100}`).join(' ');
  return <svg className="live-wallpaper__trend" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label={historical ? t('wallpaper.trendAria.snapshot') : t('wallpaper.trendAria.today')} role="img"><polyline points={points} fill="none" vectorEffect="non-scaling-stroke" /></svg>;
}

export function LiveWallpaperView({ preview = false }: { preview?: boolean } = {}) {
  // 订阅语言：`t()` 是全局读，不订阅的话切语言后要等下一次重渲染（这里的时钟每分钟一次）才跟上。
  useLang();
  const [now, setNow] = useState(() => new Date());
  // 每次都等到下一个整分，和系统时钟同一刻跳；按打开的时刻数 60 秒会一直慢到差一分钟。
  useEffect(() => {
    let timer = 0;
    const wait = () => { timer = window.setTimeout(() => { setNow(new Date()); wait(); }, 60_000 - Date.now() % 60_000); };
    wait();
    return () => window.clearTimeout(timer);
  }, []);
  const [snapshot, setSnapshot] = useState<WallpaperStatsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<MessageKey | null>(null);
  const requests = useRef(new Map<string, Promise<StatsData>>());
  const generation = useRef(0);

  const loadStats = useCallback(async () => {
    const requestGeneration = beginRequest(generation);
    let wanted: string | null = null;
    setLoading(true);
    try {
      const settings = await invoke<AppSettings>('get_settings');
      const scope: DataScope = settings.wallpaper_use_cloud ? 'cloud' : 'local';
      const selection = scopeMachineSelection(scope, settings.wallpaper_device_filter);
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      const query = normalizeStatsQuery({ range: 'today', timezone, machines: selection.machines });
      const identity: WallpaperIdentity = { scope, deviceFilter: selection.deviceFilter, timezone, query };
      const key = JSON.stringify(identity);
      if (!isCurrentRequest(generation, requestGeneration)) return;
      wanted = key;
      let request = requests.current.get(key);
      if (!request) {
        // 报错文字永远被下面的 catch 吞掉，只作排查线索，不进界面——所以用中性技术描述，不进词表。
        request = readStats({ scope, query, deviceFilter: selection.deviceFilter }, { check: 'required', mismatch: 'stats response does not match the requested scope' });
        requests.current.set(key, request);
        void request.finally(() => { if (requests.current.get(key) === request) requests.current.delete(key); }).catch(() => undefined);
      }
      const stats = await request;
      if (!isCurrentRequest(generation, requestGeneration)) return;
      if (stats.meta?.timezone !== undefined && stats.meta.timezone !== timezone) {
        throw new Error('stats response does not match the requested timezone');
      }
      setSnapshot({ stats, identity, loadedAt: new Date() });
      setError(null);
    } catch {
      if (!isCurrentRequest(generation, requestGeneration)) return;
      // 换了来源却读不到：旧的那份（带着自己的来源说明，读取期间一直留着）撤掉，不拿它顶替。
      if (wanted) setSnapshot((previous) => (previous && JSON.stringify(previous.identity) === wanted ? previous : null));
      setError('wallpaper.loadFailed');
    } finally {
      if (requestGeneration === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const install = (event: 'stats-updated' | 'settings-updated', callback: () => void) => {
      void listen(event, callback).then((unlisten) => { if (disposed) unlisten(); else { unlisteners.push(unlisten); visibleReconciler.request(); } }).catch(() => undefined);
    };
    const visibleReconciler = createVisibleStatsReconciler(() => document.visibilityState, () => { if (document.visibilityState === 'visible') void loadStats(); });
    install('stats-updated', () => visibleReconciler.request());
    install('settings-updated', () => { if (!disposed) void loadStats(); });
    void loadStats();
    const interval = window.setInterval(() => visibleReconciler.request(), 5 * 60_000);
    document.addEventListener('visibilitychange', visibleReconciler.request);
    return () => { disposed = true; invalidateRequest(generation); window.clearInterval(interval); document.removeEventListener('visibilitychange', visibleReconciler.request); visibleReconciler.cancel(); unlisteners.forEach((unlisten) => unlisten()); };
  }, [loadStats]);

  const presentation = useMemo(() => snapshot ? buildWallpaperSnapshot(snapshot.stats) : null, [snapshot]);
  const historical = snapshot ? isHistoricalWallpaperSnapshot(snapshot.stats, snapshot.identity.timezone, now) : false;
  const status = historical ? t('wallpaper.historySnapshot', { date: formatSnapshotTime(snapshot?.stats.meta?.generatedAt, { year: 'numeric', month: 'numeric', day: 'numeric' }) }) : null;
  const Container = preview ? 'div' : 'main';
  return <Container className={`live-wallpaper${preview ? ' live-wallpaper--preview' : ''}`} aria-live="polite"><section className="live-wallpaper__reading-layer">
    <Clock now={now} />
    {loading && !presentation ? <p className="live-wallpaper__status tl-late">{t('wallpaper.loading')}</p> : null}
    {!loading && !presentation ? <p className="live-wallpaper__status">{t('wallpaper.empty')}</p> : null}
    <Disclosure open={presentation !== null}>{() => presentation && <>
      {status ? <p className="live-wallpaper__history">{status}</p> : null}
      <section className="live-wallpaper__primary" aria-label={historical ? t('wallpaper.effective.snapshot') : t('wallpaper.effective.today')}><p className="live-wallpaper__eyebrow">{historical ? t('wallpaper.effective.snapshot') : t('wallpaper.effective.today')}</p><strong>{formatTokens(presentation.effectiveTokens)}</strong><p>{t('wallpaper.io', { input: formatTokens(presentation.inputTokens), output: formatTokens(presentation.outputTokens) })}</p></section>
      <dl className="live-wallpaper__facts"><div><dt>{t('wallpaper.cache')}</dt><dd>{formatTokens(presentation.cachedTokens)}</dd></div><div><dt>{t('wallpaper.estimatedCost')}</dt><dd>{formatEstimatedUsd(presentation.cost)}</dd></div><div><dt>{t('wallpaper.requests')}</dt><dd>{formatNum(presentation.requests)}</dd></div></dl>
      <section className="live-wallpaper__lower" aria-label={historical ? t('wallpaper.lowerAria.snapshot') : t('wallpaper.lowerAria.today')}><div className="live-wallpaper__trend-block"><p className="live-wallpaper__eyebrow">{historical ? t('wallpaper.trendLabel.snapshot') : t('wallpaper.trendLabel.today')}</p><Trend values={presentation.trend} historical={!!historical} /></div><div className="live-wallpaper__tools"><p className="live-wallpaper__eyebrow">{t('wallpaper.toolRanking')}</p>{presentation.tools.length === 0 ? <span className="live-wallpaper__muted">{t('wallpaper.noTools')}</span> : <ol>{presentation.tools.map((tool) => <li key={tool.name}><span>{tool.name}</span><strong>{formatTokens(tool.effectiveTokens)}</strong></li>)}</ol>}</div></section>
      <p className="live-wallpaper__source">{t('wallpaper.source', { scope: snapshot?.identity.scope === 'cloud' ? t('wallpaper.scope.cloud') : t('wallpaper.scope.local'), generated: formatSnapshotTime(snapshot?.stats.meta?.generatedAt, { hour: '2-digit', minute: '2-digit' }), read: snapshot!.loadedAt.toLocaleTimeString(localeForLang(getLang()), { hour: '2-digit', minute: '2-digit' }) })}</p>
    </>}</Disclosure>
    <DisclosureNote className="live-wallpaper__error">{error && t(presentation ? 'wallpaper.staleUpdate' : error)}</DisclosureNote>
  </section></Container>;
}
