import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TopSessions } from './TopSessions';

const hook = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../../hooks/useBehaviorAnalysis', () => ({ useBehaviorAnalysis: () => hook.value }));

const props = { range: 'today' as const, customRange: null, timezone: 'Asia/Shanghai', dayStartHour: 0, onOpenAll: vi.fn() };
const data = {
  meta: { start: '2026-07-15', end: '2026-07-15' },
  sessions: [{ id: 'session-a', tool: 'codex', cost: 3, tokens: 100, topModel: 'gpt-5-codex', firstAt: '2026-07-15 09:00:00', lastAt: '2026-07-15 10:00:00' }],
};
const reload = vi.fn();

beforeEach(() => { hook.value = { data, loading: false, error: null, reload }; });

it('换时间段途中留着上一段；没读出来就撤下它，说明并能重试', () => {
  const view = render(<TopSessions {...props} />);
  expect(screen.getByText('gpt-5-codex')).toBeInTheDocument();

  hook.value = { data: null, loading: true, error: null, reload };
  view.rerender(<TopSessions {...props} range="month" />);
  expect(screen.getByText('gpt-5-codex')).toBeInTheDocument();

  hook.value = { data: null, loading: false, error: { text: 'x' }, reload };
  view.rerender(<TopSessions {...props} range="month" />);
  expect(screen.queryByText('gpt-5-codex')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('这段时间的会话没读出来。');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(reload).toHaveBeenCalledOnce();

  // 重试期间说明留着，不先塌下去。
  hook.value = { data: null, loading: true, error: null, reload };
  view.rerender(<TopSessions {...props} range="month" />);
  expect(screen.getByRole('alert')).toBeInTheDocument();
  hook.value = { data, loading: false, error: null, reload };
  view.rerender(<TopSessions {...props} range="month" />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('「总计」排不到更早的会话时写明从哪天起，排全了就不说', () => {
  const all = (rangeTruncated: boolean) => ({ ...data, meta: { range: 'all', start: '2024-07-15', end: '2026-07-15', rangeDayLimit: 731, rangeTruncated } });
  hook.value = { data: all(false), loading: false, error: null, reload };
  const view = render(<TopSessions {...props} range="all" />);
  expect(screen.queryByText(/只排了/)).not.toBeInTheDocument();
  hook.value = { data: all(true), loading: false, error: null, reload };
  view.rerender(<TopSessions {...props} range="all" />);
  expect(screen.getByText('只排了最近 731 天（2024-07-15 起）的会话。')).toBeInTheDocument();
});
