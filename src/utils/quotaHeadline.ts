import type { QuotaProviderEnvelope, QuotaWindowSnapshot } from '../types';
import { compareQuotaUrgency, type QuotaPace, type QuotaPaceCopy } from './quotaPace';
import { quotaUsedUp, readQuotaWindow, type QuotaWindowReading } from './quotaOverview';
import { describeQuotaBlock, quotaBlocker, quotaPaceView, quotaWindowParts, type QuotaBlock } from './quotaDisplay';
import { isCompanyQuotaProvider } from './quotaProviders';
import { quotaStatusAllowsValues } from './contracts/quota';
import { t } from '../i18n';

/** 额度页一组（同一来源、同一账号或模型组）的窗口。 */
export interface QuotaHeadlineGroup {
  key: string;
  /** 来源与账号：换一家用时，同一家的别的窗口不算。 */
  sourceKey: string;
  name: string;
  capability: QuotaProviderEnvelope['capability'];
  windows: readonly QuotaWindowSnapshot[];
}

interface Judged extends QuotaWindowReading {
  group: QuotaHeadlineGroup;
  label: string;
  minutes: number;
  pace: QuotaPace;
  copy: QuotaPaceCopy | null;
  block: QuotaBlock | null;
  exhaustsAt: number | null;
}

function judge(group: QuotaHeadlineGroup, now: number): Judged[] {
  return group.windows.flatMap((window) => {
    const reading = readQuotaWindow(window, now);
    if (!reading) return [];
    const block = describeQuotaBlock(reading, quotaBlocker(window, group.windows, now), now);
    const parts = quotaWindowParts(window);
    const { pace, copy } = quotaPaceView(window, now, group.capability);
    // 旧读数不下结论，除非重置前额度本来就回不来。
    if (reading.status === 'stale' && !quotaUsedUp(reading, now)) return [];
    return [{
      ...reading, group, pace, copy, block,
      // 公司来源的名字里已经有「额度」，窗口只写「本月」。
      label: isCompanyQuotaProvider(window.providerId) ? parts.label : parts.fullLabel,
      minutes: window.windowMinutes ?? 0,
      exhaustsAt: block ? null : pace.exhaustsAt,
    }];
  });
}

/** 组里有没有此刻说不准的窗口：读取失败、需授权，或只有旧读数。余额等没有百分比的窗口不算。 */
function hasUnknownWindow(group: QuotaHeadlineGroup, now: number): boolean {
  return group.windows.some((window) => {
    if (!quotaStatusAllowsValues(window.status)) return true;
    const reading = readQuotaWindow(window, now);
    return reading ? reading.status === 'stale' && !quotaUsedUp(reading, now) : window.unit === 'percent';
  });
}

/** 组里最急的窗口决定这一组排在哪；没有百分比读数的组（余额）排在最后，彼此保持原来的先后。 */
export function sortQuotaGroups<Group extends QuotaHeadlineGroup>(groups: readonly Group[], now: number): Group[] {
  const worst = new Map(groups.map((group) => [
    group.key, judge(group, now).sort((a, b) => compareQuotaUrgency(a, b, now))[0],
  ]));
  return [...groups].sort((left, right) => {
    const [a, b] = [worst.get(left.key), worst.get(right.key)];
    return a && b ? compareQuotaUrgency(a, b, now) : Number(!a) - Number(!b);
  });
}

/** 换一家用：每个窗口都说得准、都撑得到重置，取最长的窗口剩得最多的那家。 */
function roomiest(judged: readonly Judged[], avoid: string, unknown: ReadonlySet<string>): Judged | null {
  const sources = new Map<string, Judged[]>();
  for (const item of judged) sources.set(item.group.key, [...sources.get(item.group.key) ?? [], item]);
  const candidates = [...sources.values()].flatMap((items) => {
    if (items[0].group.sourceKey === avoid || unknown.has(items[0].group.key) || items.some((item) => item.block || item.pace.status !== 'ok')) return [];
    return [items.reduce((longest, item) => (item.minutes > longest.minutes ? item : longest))];
  });
  const left = (item: Judged) => 100 - (item.pace.projectedUsedAtReset as number);
  return candidates.sort((a, b) => left(b) - left(a))[0] ?? null;
}

/**
 * 额度页的第一句话：此刻最要紧的是什么、该怎么办。每个字都来自下面列着的窗口；
 * `forecast` 为真时句子里有推算，界面要带“预测”标签。没有可信读数时为 null。
 */
export function quotaHeadline(groups: readonly QuotaHeadlineGroup[], now: number): { text: string; forecast: boolean } | null {
  const judged = groups.flatMap((group) => judge(group, now)).sort((a, b) => compareQuotaUrgency(a, b, now));
  const first = judged[0];
  if (!first) return null;
  const unknown = new Set(groups.filter((group) => hasUnknownWindow(group, now)).map(({ key }) => key));
  const subject = { name: first.group.name, window: first.label };
  const usedUp = first.block?.self;
  if (usedUp || first.exhaustsAt !== null) {
    const problem = usedUp
      ? t('quota.say.usedUp', { ...subject, recovery: first.block!.recovery })
      : t('quota.say.runsOut', { ...subject, pace: first.copy?.text ?? '' });
    const other = roomiest(judged, first.group.sourceKey, unknown);
    const advice = other && t('quota.say.useOther', {
      name: other.group.name, window: other.label, left: Math.round(100 - (other.pace.projectedUsedAtReset as number)),
    });
    return { text: advice ? t('quota.say.withAdvice', { problem, advice }) : problem, forecast: !usedUp || Boolean(advice) };
  }
  const known = judged.filter(({ pace }) => pace.status === 'ok' || pace.status === 'tight');
  if (known.length === 0) return { text: t('quota.say.tightest', { ...subject, left: first.remaining }), forecast: false };
  return { text: t(known.length === judged.length && unknown.size === 0 ? 'quota.say.allLast' : 'quota.say.knownLast'), forecast: true };
}
