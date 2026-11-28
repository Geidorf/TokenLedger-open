import type { QuotaProviderEnvelope } from '../types';
import { parseRfc3339 } from './rfc3339';

export const QUOTA_RESET_REFRESH_GRACE_MS = 5_000;
export const MAX_QUOTA_RESET_TIMER_MS = 2_147_483_647;

export interface QuotaResetSchedule {
  key: string;
  resetAt: number;
  refreshAt: number;
}

export function quotaResetSchedules(
  providers: readonly QuotaProviderEnvelope[],
  graceMs = QUOTA_RESET_REFRESH_GRACE_MS,
): QuotaResetSchedule[] {
  const schedules = new Map<string, QuotaResetSchedule>();
  for (const provider of providers) {
    for (const window of provider.windows) {
      const resetAt = parseRfc3339(window.resetsAt);
      if (resetAt === null || !Number.isFinite(graceMs) || graceMs < 0) continue;
      const key = JSON.stringify([provider.providerId, provider.scope, window.windowId, window.resetsAt]);
      schedules.set(key, { key, resetAt, refreshAt: resetAt + graceMs });
    }
  }
  return [...schedules.values()].sort((left, right) => left.refreshAt - right.refreshAt || left.key.localeCompare(right.key));
}

export function nextQuotaResetTimerDelay(refreshAt: number, now: number): number {
  if (!Number.isFinite(refreshAt) || !Number.isFinite(now)) return MAX_QUOTA_RESET_TIMER_MS;
  return Math.min(MAX_QUOTA_RESET_TIMER_MS, Math.max(0, refreshAt - now));
}
