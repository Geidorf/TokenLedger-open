import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DAY_ROLLOVER_HOURS, DayRolloverCard } from './DayRolloverCard';

// 日切小时决定「今天」从几点开始，直接改变凌晨用量的日期归属。它的错误后果不是报错，
// 而是**数字悄悄算到隔壁那一天**，所以这里钉住三个可见事实：可选范围、当前值、改动会写回。

describe('每天的起始时刻', () => {
  it('只提供 0–6 点，与后端夹取范围一致', () => {
    render(<DayRolloverCard value={0} onChange={() => {}} />);
    const select = screen.getByRole('combobox', { name: '每天的起始时刻' });
    const values = [...select.querySelectorAll('option')].map((option) => Number(option.value));
    expect(values).toEqual([...DAY_ROLLOVER_HOURS]);
    expect(values[values.length - 1]).toBe(6);
  });

  it('0 点写成「自然日」，其余小时按整点显示', () => {
    render(<DayRolloverCard value={3} onChange={() => {}} />);
    const select = screen.getByRole('combobox', { name: '每天的起始时刻' }) as HTMLSelectElement;
    expect(select.value).toBe('3');
    expect(select.selectedOptions[0].textContent).toContain('3');
    expect(select.selectedOptions[0].textContent).not.toContain('自然日');

    cleanup();
    render(<DayRolloverCard value={0} onChange={() => {}} />);
    const zero = screen.getByRole('combobox', { name: '每天的起始时刻' }) as HTMLSelectElement;
    expect(zero.selectedOptions[0].textContent).toContain('自然日');
  });

  it('说明写清哪些跟随、哪些仍按自然日、历史不改写', () => {
    render(<DayRolloverCard value={0} onChange={() => {}} />);
    const note = document.querySelector('.settings-row-hint')!;
    for (const part of ['预算', '导出', '命令行', '壁纸', '行为分析和用量异常的每一天，都按它算', '自选日期和热力图仍按自然日', '历史记录不会改写', '云端汇总与手机按 0 点分天']) {
      expect(note).toHaveTextContent(part);
    }
  });

  it('改动会以数字写回，而不是字符串', () => {
    const onChange = vi.fn();
    render(<DayRolloverCard value={0} onChange={onChange} />);
    fireEvent.change(screen.getByRole('combobox', { name: '每天的起始时刻' }), { target: { value: '4' } });
    expect(onChange).toHaveBeenCalledWith(4);
    expect(typeof onChange.mock.calls[0][0]).toBe('number');
  });

  it('设置还没读到或保存进行中时禁用', () => {
    const { rerender } = render(<DayRolloverCard value={undefined} onChange={() => {}} />);
    expect(screen.getByRole('combobox', { name: '每天的起始时刻' })).toBeDisabled();
    rerender(<DayRolloverCard value={2} disabled onChange={() => {}} />);
    expect(screen.getByRole('combobox', { name: '每天的起始时刻' })).toBeDisabled();
  });
});
