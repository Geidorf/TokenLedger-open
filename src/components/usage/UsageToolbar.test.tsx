import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DataScope, RangeKey } from '../../types';
import { UsageToolbar } from './UsageToolbar';

function renderToolbar(variant: 'overview' | 'requests', dataScope: DataScope = 'local', range: RangeKey = 'today') {
  const onRangeChange = vi.fn();
  const onOpenShareCard = vi.fn();
  render(
    <UsageToolbar
      variant={variant}
      dataScope={dataScope}
      range={range}
      customRange={null}
      onRangeChange={onRangeChange}
      deviceFilter="all_cloud"
      deviceList={['mac-mini']}
      onDeviceFilterChange={vi.fn()}
      onOpenShareCard={onOpenShareCard}
      now={() => new Date(2026, 6, 15, 14, 30)}
    />,
  );
  return { onRangeChange, onOpenShareCard };
}

describe('UsageToolbar', () => {
  it('概览工具行带全局范围、前后一段与战报，操作写回全局范围', () => {
    const { onRangeChange, onOpenShareCard } = renderToolbar('overview');
    expect(screen.getByRole('group', { name: '概览范围与口径' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '本月' }));
    expect(onRangeChange).toHaveBeenCalledWith('month');
    fireEvent.click(screen.getByRole('button', { name: '生成并分享数据战报图片' }));
    expect(onOpenShareCard).toHaveBeenCalled();
    expect(screen.queryByRole('combobox', { name: '云端设备筛选' })).not.toBeInTheDocument();
  });

  it('请求工具行只有同一全局范围；设备筛选在明细自己那里，不写两遍', () => {
    renderToolbar('requests', 'cloud');
    expect(screen.getByRole('group', { name: '请求范围' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '统计时间范围' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '云端设备筛选' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '生成并分享数据战报图片' })).not.toBeInTheDocument();
  });

  it('写明正在看哪一段；往前一段写回全局范围，今天之后没有', () => {
    const { onRangeChange } = renderToolbar('overview', 'local', 'month');
    const stepper = screen.getByText('2026年7月').parentElement!;
    const [previous, next] = stepper.querySelectorAll('button');
    expect(next).toBeDisabled();
    fireEvent.click(previous);
    expect(onRangeChange).toHaveBeenCalledWith('custom', { start: '2026-06-01', end: '2026-06-30' });
  });

  it('看「总计」时没有前后一段', () => {
    renderToolbar('overview', 'local', 'all');
    expect(document.querySelector('.period-stepper')).toBeNull();
  });
});
