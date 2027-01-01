import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CommandPalette, matchCommands, type PaletteCommand } from './CommandPalette';

const command = (id: string, label: string, terms = ''): PaletteCommand => ({ id, label, hint: '页面', terms, run: vi.fn() });
const commands = [command('a', '概览', '用量 仪表盘'), command('b', '额度'), command('c', '看用量明细'), command('d', '打开额度设置')];

describe('matchCommands', () => {
  it('名字开头对上的在前，其次名字里有，最后是别的说法对上', () => {
    expect(matchCommands(commands, '').map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd']);
    expect(matchCommands(commands, '额度').map(({ id }) => id)).toEqual(['b', 'd']);
    expect(matchCommands(commands, ' 用量 ').map(({ id }) => id)).toEqual(['c', 'a']);
    expect(matchCommands(commands, '额度 设置').map(({ id }) => id)).toEqual(['d']);
    expect(matchCommands(commands, '没有这个')).toEqual([]);
  });
});

describe('CommandPalette', () => {
  it('输入、方向键、回车就到；面板先关，再做事', async () => {
    const onClose = vi.fn();
    render(<CommandPalette commands={commands} onClose={onClose} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '额度' } });
    expect(screen.getAllByRole('option')).toHaveLength(2);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('打开额度设置');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onClose).toHaveBeenCalledOnce();
    await act(() => new Promise((resolve) => { requestAnimationFrame(resolve); }));
    expect(commands[3].run).toHaveBeenCalledOnce();
  });

  it('输入法还在选字时，回车归输入法', () => {
    const onClose = vi.fn();
    render(<CommandPalette commands={commands} onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter', isComposing: true });
    expect(onClose).not.toHaveBeenCalled();
  });
});
