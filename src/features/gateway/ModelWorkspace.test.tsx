import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from './api';
import type { GatewayStatus } from './types';
import { ModelWorkspaceHeader } from './ModelWorkspace';

vi.mock('./api', async (importOriginal) => ({ ...(await importOriginal<typeof import('./api')>()), gatewayStatus: vi.fn() }));

const running = { running: true, baseUrl: 'http://127.0.0.1:3462/v1', error: null } as unknown as GatewayStatus;
const settle = () => act(async () => { await Promise.resolve(); });

beforeEach(() => { vi.mocked(api.gatewayStatus).mockReset().mockResolvedValue(running); });

describe('模型接入页的页头', () => {
  it('读到之前不说网关停着；读到后写出地址，点一下去网关页', async () => {
    const onPage = vi.fn();
    render(<ModelWorkspaceHeader page="agents" onPage={onPage} refreshKey={0} />);
    expect(screen.queryByRole('button', { name: /网关.*运行/ })).toBeNull();
    await settle();
    fireEvent.click(screen.getByRole('button', { name: '网关运行中 · 127.0.0.1:3462' }));
    expect(onPage).toHaveBeenCalledWith('gateway');
    const pages = screen.getByRole('navigation', { name: '接入子页' });
    expect([...pages.querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Agent', '供应商', '网关', '路由']);
    fireEvent.click(screen.getByRole('button', { name: '路由' }));
    expect(onPage).toHaveBeenLastCalledWith('routing');
  });

  it('读不到就按未运行说；网关页自己有状态，页头不重复', async () => {
    vi.mocked(api.gatewayStatus).mockRejectedValue(new Error('offline'));
    const view = render(<ModelWorkspaceHeader page="agents" onPage={() => undefined} refreshKey={0} />);
    await settle();
    expect(screen.getByRole('button', { name: '网关未运行' })).toBeInTheDocument();
    view.rerender(<ModelWorkspaceHeader page="gateway" onPage={() => undefined} refreshKey={0} />);
    expect(screen.queryByRole('button', { name: /网关.*运行/ })).toBeNull();
  });
});
