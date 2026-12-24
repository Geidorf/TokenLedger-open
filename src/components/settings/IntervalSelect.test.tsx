import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { IntervalSelect, intervalDurationLabel } from './IntervalSelect';

const PRESETS = [5, 15, 30, 60] as const;

describe('间隔档位选择（评审 I7：不让人按秒填数字）', () => {
  it('列出分钟档位，当前值选中；选别的档位按秒写回', () => {
    const onChange = vi.fn();
    render(<IntervalSelect seconds={900} presetMinutes={PRESETS} aria-label="扫描间隔" onChange={onChange} />);
    const select = screen.getByRole('combobox', { name: '扫描间隔' }) as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual(['每 5 分钟', '每 15 分钟', '每 30 分钟', '每小时']);
    expect(select.value).toBe('900');
    fireEvent.change(select, { target: { value: '1800' } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(1800);
  });

  it('已存的值不在档位里：原样保留并显示为自定义，不会因为打开页面就被改写', () => {
    const onChange = vi.fn();
    render(<IntervalSelect seconds={75} presetMinutes={PRESETS} aria-label="扫描间隔" onChange={onChange} />);
    const select = screen.getByRole('combobox', { name: '扫描间隔' }) as HTMLSelectElement;
    expect(select.value).toBe('75');
    expect(select.selectedOptions[0].textContent).toBe('自定义（每 75 秒）');
    expect(select.options).toHaveLength(PRESETS.length + 1);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('自定义值照实写：整分钟写分钟，整小时写小时，其余写秒', () => {
    expect(intervalDurationLabel(45)).toBe('45 秒');
    expect(intervalDurationLabel(600)).toBe('10 分钟');
    expect(intervalDurationLabel(7200)).toBe('2 小时');
    expect(intervalDurationLabel(90)).toBe('90 秒');
  });

  it('1 分钟档写成「每分钟」', () => {
    render(<IntervalSelect seconds={60} presetMinutes={[1, 5]} aria-label="刷新" onChange={() => {}} />);
    expect((screen.getByRole('combobox', { name: '刷新' }) as HTMLSelectElement).selectedOptions[0].textContent).toBe('每分钟');
  });
});
