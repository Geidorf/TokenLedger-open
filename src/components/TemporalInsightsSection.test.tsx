import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setLangPreference } from '../i18n';
import type { InsightTimeContext } from '../utils/insightRules';
import { TemporalInsightsSection } from './TemporalInsightsSection';

afterEach(() => setLangPreference('zh'));

describe('TemporalInsightsSection', () => {
  it('原地切换语言时，已算好的节奏说明与星期名一起换', () => {
    const context: InsightTimeContext = { range: 'month', timeZone: 'UTC', cutoffDate: '2026-06-15', cutoffHour: 12, scope: 'local' };
    const trends = Array.from({ length: 14 }, (_, index) => ({ date: `2026-06-${String(index + 1).padStart(2, '0')}`, codex: 100 }));
    const { container } = render(<TemporalInsightsSection trends={trends} context={context} />);
    expect(container.textContent).toContain('周一');
    act(() => setLangPreference('en'));
    expect(container.textContent).toContain('Mon');
    expect(container.textContent).not.toMatch(/[\u4e00-\u9fff]/);
  });
});
