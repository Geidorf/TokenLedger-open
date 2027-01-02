import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { QuotaWindowSnapshot } from '../types';
import { computeQuotaPace } from '../utils/quotaPace';
import { QuotaBurn, burnGeometry } from './QuotaBurn';

const NOW = Date.parse('2026-09-24T10:00:00Z');
const observedAt = new Date(NOW).toISOString();
const paceOf = (used: number) => computeQuotaPace({
  providerId: 'openai-codex-local', windowId: 'five-hour', windowLabel: '5-hour', scope: 'consumer-subscription', source: 'local-authorized',
  status: 'ok', used, limit: 100, remaining: 100 - used, unit: 'percent', windowMinutes: 300,
  resetsAt: new Date(NOW + 150 * 60_000 + 7_000).toISOString(), observedAt, fetchedAt: observedAt, staleAfterSeconds: 900,
} satisfies QuotaWindowSnapshot, NOW, { providerCapability: 'stable' });

describe('QuotaBurn', () => {
  it('撑得到重置时虚线画到重置；撑不到时画到用完为止；已用完不画', () => {
    const fine = burnGeometry(paceOf(30))!;
    expect(fine.end).toBe(1);
    expect(fine.leftAtEnd).toBeCloseTo(0.4, 2);
    const short = burnGeometry(paceOf(60))!;
    expect(short.end).toBeCloseTo(0.833, 2);
    expect(short.leftAtEnd).toBe(0);
    expect(burnGeometry(paceOf(100))).toBeNull();
  });

  it('指到虚线读那时约剩多少，指到过去停在现在，移开就收起', () => {
    const pace = paceOf(60);
    const { container } = render(<QuotaBurn pace={pace} geometry={burnGeometry(pace)!} level="warn" now={NOW} role="progressbar" aria-label="额度" />);
    const burn = screen.getByRole('progressbar');
    vi.spyOn(burn, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 1000 } as DOMRect);
    const tip = container.querySelector('.quota-burn-tip')!;
    fireEvent.pointerMove(burn, { clientX: 667 });
    expect(burn).toHaveAttribute('data-probing');
    expect(tip).toHaveTextContent('约剩 20%');
    fireEvent.pointerMove(burn, { clientX: 950 });
    expect(tip).toHaveTextContent('约剩 0%');
    fireEvent.pointerMove(burn, { clientX: 100 });
    expect(tip).toHaveTextContent(/剩 40%$/);
    expect(tip).not.toHaveTextContent('约');
    fireEvent.pointerLeave(burn);
    expect(burn).not.toHaveAttribute('data-probing');
  });
});
