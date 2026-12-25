import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RangeControl } from './RangeControls';

describe('RangeControl 的「最近 N 天」', () => {
  const pick = (dayStartHour: number | undefined, now: Date) => {
    const onRangeChange = vi.fn();
    const view = render(<RangeControl range="today" onRangeChange={onRangeChange} now={() => now} dayStartHour={dayStartHour} />);
    fireEvent.click(screen.getByRole('button', { name: '自定义日期范围' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '自定义日期范围' })).getByRole('button', { name: '最近 3 天' }));
    view.unmount();
    return onRangeChange.mock.lastCall;
  };

  it('一天从 4 点开始、现在是凌晨 2 点：从用户的今天往回数，末尾仍是日历上的今天', () => {
    // 用户的今天还是 3 月 2 日：近 3 天从 2 月 28 日起；零点后的用量在 3 月 3 日，末尾要含它。
    expect(pick(4, new Date(2026, 2, 3, 2, 0))).toEqual(['custom', { start: '2026-02-28', end: '2026-03-03' }]);
    // 过了起始时刻就与日历日一致。
    expect(pick(4, new Date(2026, 2, 3, 5, 0))).toEqual(['custom', { start: '2026-03-01', end: '2026-03-03' }]);
  });

  it('没设起始时刻时按日历日', () => {
    expect(pick(undefined, new Date(2026, 2, 3, 2, 0))).toEqual(['custom', { start: '2026-03-01', end: '2026-03-03' }]);
  });
});
