import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { listen } from '@tauri-apps/api/event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from './api';
import type { AgentAdapter } from './agents';
import GatewayQuitGuard from './GatewayQuitGuard';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('./api', async (importOriginal) => ({
  ...await importOriginal<typeof import('./api')>(),
  quitApp: vi.fn(),
  quitPromptReady: vi.fn(),
}));

function adapter(onGateway: boolean): AgentAdapter {
  let connected = onGateway;
  return {
    id: 'codex', name: 'Codex', icon: null, monogram: 'CX',
    inspect: vi.fn().mockImplementation(async () => ({ configPath: '/tmp', exists: true, version: 'v', pointsToGateway: connected, warnings: [] })),
    restore: vi.fn().mockImplementation(async () => { connected = false; }),
  } as unknown as AgentAdapter;
}

async function askToQuit(agent: AgentAdapter) {
  const onNotify = vi.fn();
  render(<GatewayQuitGuard agents={[agent]} onNotify={onNotify} />);
  await waitFor(() => expect(listen).toHaveBeenCalledWith('app-quit-requested', expect.any(Function)));
  const handler = vi.mocked(listen).mock.calls[0][1] as () => void;
  await act(async () => { handler(); });
  return onNotify;
}

describe('退出应用前的询问', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(listen).mockResolvedValue(() => {});
    vi.mocked(api.quitPromptReady).mockResolvedValue(undefined);
    vi.mocked(api.quitApp).mockResolvedValue(undefined);
  });

  it('先应答再弹窗；取消后应用继续运行', async () => {
    await askToQuit(adapter(true));
    const dialog = await screen.findByRole('alertdialog', { name: '退出 TokenLedger' });
    expect(api.quitPromptReady).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveTextContent('Codex');
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.quitApp).not.toHaveBeenCalled();
  });

  it('「仅退出」不动 Agent 配置', async () => {
    const kept = adapter(true);
    await askToQuit(kept);
    fireEvent.click(await screen.findByRole('button', { name: '仅退出' }));
    await waitFor(() => expect(api.quitApp).toHaveBeenCalledTimes(1));
    expect(kept.restore).not.toHaveBeenCalled();
  });

  it('恢复失败时不退出并说明原因', async () => {
    const agent = adapter(true);
    vi.mocked(agent.restore).mockRejectedValueOnce('配置已被外部修改');
    const onNotify = await askToQuit(agent);
    fireEvent.click(await screen.findByRole('button', { name: '恢复原配置并退出' }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('error', expect.stringMatching(/没有退出.*Codex：配置已被外部修改/)));
    expect(api.quitApp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '重试失败项并退出' }));
    await waitFor(() => expect(api.quitApp).toHaveBeenCalledTimes(1));
    // 退出是成功，不弹红条。
    expect(onNotify).toHaveBeenLastCalledWith('success', '原配置已恢复，正在退出。');
  });

  it('检查后没有 Agent 接着网关就直接退出', async () => {
    await askToQuit(adapter(false));
    await waitFor(() => expect(api.quitApp).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
