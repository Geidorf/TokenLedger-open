import type { StatsData } from '../../types';

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statsVisualPayload(stats: StatsData) {
  // generatedAt participates in the visual snapshot: when comparison is absent,
  // time-based insights use it as the completed/in-progress bucket cutoff. Keeping
  // an older React object across an hour/day boundary would otherwise leave those
  // insights stale even though a fresh response has arrived.
  const { lastRefreshedAt: _lastRefreshedAt, ...semanticMeta } = stats.meta || {};
  const { meta: _meta, ...businessPayload } = stats;
  return [businessPayload, semanticMeta];
}

export function sameStatsSnapshot(previous: StatsData | null, next: StatsData): boolean {
  if (!previous) return false;
  return JSON.stringify(statsVisualPayload(previous)) === JSON.stringify(statsVisualPayload(next));
}
