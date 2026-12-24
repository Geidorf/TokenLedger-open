import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PathPickerButton } from './PathPickerButton';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

describe('PathPickerButton', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it('把用户选的路径交给调用方，选择框开着时不能再点', async () => {
    let finish: (value: string) => void = () => {};
    vi.mocked(invoke).mockImplementation(() => new Promise((resolve) => { finish = resolve as (value: string) => void; }));
    const onPick = vi.fn();
    render(<PathPickerButton kind="folder" onPick={onPick} ariaLabel="为备份文件夹选择文件夹" />);

    const button = screen.getByRole('button', { name: '为备份文件夹选择文件夹' });
    expect(button).toHaveTextContent('浏览…');
    fireEvent.click(button);
    expect(invoke).toHaveBeenCalledWith('pick_local_path', { kind: 'folder' });
    await waitFor(() => expect(button).toBeDisabled());

    finish('/home/someone/Backups');
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('/home/someone/Backups'));
    expect(button).toBeEnabled();
  });

  it('取消、出错或回包不是路径时不改原值', async () => {
    const onPick = vi.fn();
    render(<PathPickerButton kind="file" onPick={onPick} />);
    const button = screen.getByRole('button', { name: '浏览…' });
    for (const reply of [null, '', { message: 'mock' }]) {
      vi.mocked(invoke).mockResolvedValueOnce(reply as never);
      fireEvent.click(button);
      await waitFor(() => expect(button).toBeEnabled());
    }
    vi.mocked(invoke).mockRejectedValueOnce('denied');
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    vi.mocked(invoke).mockImplementationOnce(() => { throw new TypeError('no ipc'); });
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    expect(invoke).toHaveBeenLastCalledWith('pick_local_path', { kind: 'file' });
    expect(onPick).not.toHaveBeenCalled();
  });

  it('禁用时点了没反应', () => {
    render(<PathPickerButton kind="folder" onPick={vi.fn()} disabled />);
    fireEvent.click(screen.getByRole('button', { name: '浏览…' }));
    expect(invoke).not.toHaveBeenCalled();
  });
});
