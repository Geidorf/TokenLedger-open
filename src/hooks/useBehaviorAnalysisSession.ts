import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import type { LocalizedText } from '../i18n/localizedText';
import { invoke } from '@tauri-apps/api/core';
import type { DetailFilters } from '../types';
import type { BehaviorAnalysisResponse, CustomDateRange, UsageDetailsEnvelope } from '../types';
import type { SessionAnalysisRecord } from '../types/sessionAnalysis';
import { isUnavailableEnvelope, normalizeStatsQuery } from '../utils/frontendContracts';
import { beginRequest, invalidateRequest, isCurrentRequest, MAX_CUSTOM_RANGE_DAYS } from '../utils/contracts/statsQuery';
import { addCivilDays, monthBounds } from '../utils/civilDate';
import { selectedZoneDay } from './useBehaviorAnalysis';

/**
 * Sources whose local session files support per-turn analysis
 * (`session-analysis-v1`: Claude and Codex main sessions). Same rule as the
 * details table's 「分析整个会话」 entry.
 */
const SESSION_ANALYSIS_TOOLS = new Set(['claude', 'codex']);

export function supportsBehaviorSessionAnalysis(tool: string): boolean {
  return SESSION_ANALYSIS_TOOLS.has(tool.toLowerCase());
}

/** A behavior ranking session: sessions are keyed by (tool, opaque session ID). */
export interface BehaviorSessionRef {
  id: string;
  tool: string;
}

/**
 * The window a behavior result was analysed over: `meta.range/start/end/timezone`.
 * Presets are resolved by the backend at request time, so these dates, not the
 * current range selection, say which records the ranking counted.
 */
export type BehaviorAnalysedWindow = Pick<BehaviorAnalysisResponse['meta'], 'range' | 'start' | 'end' | 'timezone'> & {
  /** Hour the user's day starts at: the last analysed day runs until that hour of the next calendar day. */
  dayStartHour: number;
};

/**
 * Calendar dates that contain the analysed days. Custom ranges in details are calendar days, so with
 * a day start the usage after midnight sits on the date after `end`; `last` caps that extra date.
 */
function calendarCover({ start, end, dayStartHour }: Pick<BehaviorAnalysedWindow, 'start' | 'end' | 'dayStartHour'>, last: string): CustomDateRange {
  const next = dayStartHour > 0 ? addCivilDays(end, 1) : null;
  if (next === null || next > last) return { start, end };
  const earliest = addCivilDays(next, 1 - MAX_CUSTOM_RANGE_DAYS);
  return { start: earliest !== null && earliest > start ? earliest : start, end: next };
}

/** Details pages (50 rows each) scanned for one record of the session. */
export const BEHAVIOR_SESSION_LOOKUP_PAGES = 4;

const LOCAL_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

/** First local day of a preset window that ends on `today` (`YYYY-MM-DD`), like the backend. */
function presetStartDay(range: 'today' | 'week' | 'month' | 'year', today: string): string {
  if (range === 'today') return today;
  if (range === 'month') return `${today.slice(0, 7)}-01`;
  if (range === 'year') return `${today.slice(0, 4)}-01-01`;
  const value = Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)));
  return new Date(value - ((new Date(value).getUTCDay() + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The range a drill-down from the behavior ranking should open (review F2).
 * The pages it opens (专属看板, details) resolve the global range again at
 * "now". While the selected zone's calendar is still inside the analysed
 * preset window, that contains every ranked record, so the current range is
 * kept (`null`). Once the calendar has moved past it — a new day for 今日, a
 * new week, month or year — the analysed dates are returned, to be opened as a
 * custom range. `all` (no 731-day cap outside this page) and custom ranges
 * still resolve to windows that contain the analysed one.
 */
export function behaviorDrillRange(analysed: BehaviorAnalysedWindow, now = new Date()): CustomDateRange | null {
  if (analysed.range === 'all' || analysed.range === 'custom') return null;
  if (!LOCAL_DAY.test(analysed.start) || !LOCAL_DAY.test(analysed.end) || analysed.end < analysed.start) return null;
  // Today and this week follow the user's day start; months and years start at midnight.
  const calendar = analysed.range === 'month' || analysed.range === 'year';
  const today = selectedZoneDay(analysed.timezone, now, calendar ? 0 : analysed.dayStartHour);
  if (presetStartDay(analysed.range, today) <= analysed.start) return null;
  const last = analysed.range === 'month' ? monthBounds(analysed.start)?.end
    : analysed.range === 'year' ? `${analysed.start.slice(0, 4)}-12-31`
      : undefined;
  return calendarCover(analysed, last ?? selectedZoneDay(analysed.timezone, now));
}

/**
 * Details filters for a ranked session: search its ID (details search covers
 * session_id) within its own tool, because the same session ID under another
 * tool is a different session. Every other filter is cleared.
 */
export function behaviorSessionDetailFilters(session: BehaviorSessionRef): DetailFilters {
  return { tools: [session.tool], models: [], machines: [], search: session.id };
}

/** What a session row opens: the details with `filters`, over `range` (see `behaviorDrillRange`) when it is set. */
export interface BehaviorSessionDrill {
  session: BehaviorSessionRef;
  filters: DetailFilters;
  range: CustomDateRange | null;
}

/**
 * Per-turn analysis starts from a ledger record ID, while the behavior ranking
 * only knows (tool, session ID). Find one record of that session through the
 * existing local details command, over the analysed dates as a custom range
 * (so a preset that has moved on since, for example past midnight, cannot hide
 * it; review F2) and filtered to the session's tool. Details search is a
 * case-insensitive substring match over tool/model/machine/session, so only an
 * exact session ID and tool match is accepted. Returns null when no record is
 * found (for example the ledger was cleaned up after the result was computed).
 */
export async function findBehaviorSessionRecord(
  session: BehaviorSessionRef,
  analysed: Omit<BehaviorAnalysedWindow, 'range'>,
): Promise<SessionAnalysisRecord | null> {
  const cover = calendarCover(analysed, selectedZoneDay(analysed.timezone));
  const found = await findSessionRecordWithin(session, cover, analysed.timezone);
  // A window of the longest allowed span plus the night after it does not fit one query: the cover
  // gave up the first day, so that day is looked up on its own.
  return found || cover.start === analysed.start
    ? found
    : findSessionRecordWithin(session, { start: analysed.start, end: analysed.start }, analysed.timezone);
}

async function findSessionRecordWithin(
  session: BehaviorSessionRef,
  bounds: CustomDateRange,
  timezone: string,
): Promise<SessionAnalysisRecord | null> {
  const canonical = normalizeStatsQuery({
    range: 'custom',
    ...bounds,
    timezone,
    tools: [session.tool],
    search: session.id,
  });
  let cursor: string | null = null;
  for (let page = 0; page < BEHAVIOR_SESSION_LOOKUP_PAGES; page += 1) {
    const response: UsageDetailsEnvelope = await invoke<UsageDetailsEnvelope>('get_usage_details', {
      query: { scope: 'local', ...canonical, cursor, limit: 50 },
    });
    if (isUnavailableEnvelope(response)) return null;
    const match = response.items.find((item) => item.sessionId === session.id
      && item.tool === session.tool
      && Number.isSafeInteger(item.id)
      && item.id > 0);
    if (match) return { id: match.id, sessionId: match.sessionId, tool: match.tool };
    if (!response.hasMore || !response.nextCursor) return null;
    cursor = response.nextCursor;
  }
  return null;
}

export function behaviorSessionKey(session: BehaviorSessionRef): string {
  return `${session.tool}|${session.id}`;
}

function windowLabel(start: string, end: string): string {
  // 「A 至 B」的连接词属于文案：中文用「至」，英文用「–」。
  return start === end ? start : t('behavior.windowRange', { start, end });
}

/**
 * Opens the existing per-turn analysis drawer for a behavior-ranking session.
 *
 * - `locatingKey`: the session whose record is being looked up.
 * - `record`: the record handed to `SessionAnalysisDrawer` once found.
 * - `failure`: why the drawer could not be opened, naming the session; cleared
 *   by the next attempt or a new analysed window.
 *
 * `analysed` is the analysed window of the shown result (null while there
 * is none). A new window, or unmount, invalidates an in-flight lookup, so a slow
 * reply never opens a drawer for a window the page has already left; a
 * refresh of the same window keeps it.
 */
export function useBehaviorSessionAnalysis(analysed: Omit<BehaviorAnalysedWindow, 'range'> | null) {
  const [record, setRecord] = useState<SessionAnalysisRecord | null>(null);
  const [locatingKey, setLocatingKey] = useState<string | null>(null);
  const [failure, setFailure] = useState<LocalizedText | null>(null);
  const generation = useRef(0);
  const start = analysed?.start ?? null;
  const end = analysed?.end ?? null;
  const timezone = analysed?.timezone ?? null;
  const dayStartHour = analysed?.dayStartHour ?? 0;

  // A changed analysis window makes the record invalid. Run before paint so
  // the old drawer never briefly represents the newly selected window.
  useLayoutEffect(() => {
    invalidateRequest(generation);
    setRecord(null);
    setLocatingKey(null);
    setFailure(null);
  }, [start, end, timezone, dayStartHour]);

  useEffect(() => () => { invalidateRequest(generation); }, []);

  const open = useCallback(async (session: BehaviorSessionRef) => {
    if (start === null || end === null || timezone === null) return;
    const id = beginRequest(generation);
    setLocatingKey(behaviorSessionKey(session));
    setFailure(null);
    try {
      const found = await findBehaviorSessionRecord(session, { start, end, timezone, dayStartHour });
      if (!isCurrentRequest(generation, id)) return;
      if (found) setRecord(found);
      else {
        setFailure({
          key: 'behavior.sessionMissing',
          vars: { window: windowLabel(start, end), session: session.id },
        });
      }
    } catch {
      if (isCurrentRequest(generation, id)) {
        setFailure({ key: 'behavior.sessionUnreadable', vars: { session: session.id } });
      }
    } finally {
      if (isCurrentRequest(generation, id)) setLocatingKey(null);
    }
  }, [dayStartHour, end, start, timezone]);

  const close = useCallback(() => setRecord(null), []);

  return { record, locatingKey, failure, open, close };
}
