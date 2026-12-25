import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubWebAnimations } from '../../../tests/webAnimations';
import type { BehaviorAnalysisResponse } from '../../types';
import { BEHAVIOR_UNATTRIBUTED_FILTER_KEY } from '../../utils/contracts/behaviorProjects';
import { BehaviorProjectPanel, type BehaviorProjectPanelProps } from './BehaviorProjectPanel';

const NOTE = /来自不记录工作目录的工具/;
const animations = stubWebAnimations();

/** 只写这张卡用得到的字段。 */
function data(projects: string[], { filter = [], unattributed = 300 }: { filter?: string[]; unattributed?: number } = {}): BehaviorAnalysisResponse {
  return {
    meta: { projectDimension: { state: 'ready', indexedSessions: 3, pendingSessions: 0, filter } },
    summary: { requests: 5 },
    projects: projects.map((label) => ({ key: `n:${label}`, label, kind: 'named', tokens: 100, requests: 1, sessionCount: 1, cost: 0.1, share: 0.2, tools: [{ id: 'codex', tokens: 100 }] })),
    unattributed: { tokens: unattributed, requests: 1, sessionCount: 1, cost: 0, share: 0.4, reasons: [] },
    sessions: [],
  } as unknown as BehaviorAnalysisResponse;
}

const panel = (props: Partial<BehaviorProjectPanelProps>) => <BehaviorProjectPanel data={data(['alpha', 'beta'])} hideNames={false} onHideNamesChange={vi.fn()} {...props} />;

afterEach(() => {
  animations.restore();
  vi.restoreAllMocks();
});

describe('BehaviorProjectPanel', () => {
  it('只看一个项目时标出这一行；用键盘清除筛选，焦点留在同一行的搜索框', () => {
    const onProjectFilterChange = vi.fn();
    const view = render(panel({ onProjectFilterChange }));
    expect(screen.queryByRole('button', { name: '清除项目筛选' })).not.toBeInTheDocument();

    view.rerender(panel({ data: data(['alpha'], { filter: ['n:alpha'], unattributed: 0 }), projectFilter: ['n:alpha'], onProjectFilterChange }));
    expect(screen.getByRole('button', { name: /alpha/ })).toHaveClass('is-current');
    fireEvent.click(screen.getByRole('button', { name: '清除项目筛选' }), { detail: 0 });
    expect(onProjectFilterChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByRole('textbox', { name: '搜索项目' })).toHaveFocus();
  });

  it('只看「未归属」时，不说这段时间的用量都没有归属', () => {
    const view = render(panel({ data: data([]) }));
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    view.rerender(panel({ data: data([], { filter: [BEHAVIOR_UNATTRIBUTED_FILTER_KEY] }), projectFilter: [BEHAVIOR_UNATTRIBUTED_FILTER_KEY] }));
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  it('搜索时列表的高度跟着行数走，搜不到就说搜不到', () => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function height(this: Element) {
      return { top: 0, bottom: 100, left: 0, width: 10, height: this.tagName === 'OL' ? this.childElementCount * 60 : 60 } as DOMRect;
    });
    animations.install();
    render(panel({}));
    const search = (text: string) => fireEvent.change(screen.getByRole('textbox', { name: '搜索项目' }), { target: { value: text } });
    search('alp');
    const list = screen.getByRole('list', { name: /项目/ });
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    expect(animations.live().filter(({ target }) => target === list).map(({ frames }) => frames.map(({ height }) => height))).toEqual([['180px', '60px']]);

    search('没有这个');
    expect(within(list).queryAllByRole('button')).toHaveLength(0);
    expect(list).toHaveTextContent('没有匹配的项目。');
  });
});
