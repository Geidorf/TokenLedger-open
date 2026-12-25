import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from './api';
import type { AgentAdapter } from './agents';
import type { GatewayStatus } from './types';
import { GatewayRuntimeCard, gatewayRuntimeStatusText, parseGatewayPort } from './GatewayRuntimeCard';

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./api')>();
  return {
    ...actual,
    gatewayStatus: vi.fn(),
    setGatewayPaused: vi.fn(),
    setGatewayPort: vi.fn(),
    restoreConnectedAgents: vi.fn(),
  };
});

const status = (over: Partial<GatewayStatus> = {}) => ({
  paused: false, running: true, port: 3462, baseUrl: 'http://127.0.0.1:3462',
  providerCount: 1, enabledCount: 1, error: null, tokenHint: 'tl-…abcd', ...over,
} as unknown as GatewayStatus);

const agent = (id: string, name: string, onGateway: boolean) => ({
  id, name, icon: null, monogram: 'XX',
  inspect: vi.fn().mockResolvedValue({ configPath: `/tmp/${id}`, exists: true, version: 'v1', pointsToGateway: onGateway, warnings: [] }),
  restore: vi.fn(),
}) as unknown as AgentAdapter;

beforeEach(() => {
  vi.mocked(api.gatewayStatus).mockReset().mockResolvedValue(status());
  vi.mocked(api.setGatewayPaused).mockReset().mockResolvedValue({ gateway_paused: true } as never);
  vi.mocked(api.setGatewayPort).mockReset().mockResolvedValue({ settings: { gateway_port: 4242 }, agents: [] } as never);
  vi.mocked(api.restoreConnectedAgents).mockReset().mockResolvedValue(2);
});

// 这三件都只作用于本机监听。错误后果是「明明点了却什么都没发生」或「成功也弹红条」，
// 所以用例盯的是「调用发生过」「失败被报出来」「成功后重新读状态」。

describe('网关运行时', () => {
  it('端口只接受 1024–65535 的整数', () => {
    expect(parseGatewayPort('3462')).toBe(3462);
    expect(parseGatewayPort(' 4242 ')).toBe(4242);
    expect(parseGatewayPort('1024')).toBe(1024);
    expect(parseGatewayPort('65535')).toBe(65535);
    for (const bad of ['', '80', '1023', '65536', 'abc', '3.5', '-1', '0x20']) {
      expect(parseGatewayPort(bad), bad).toBeNull();
    }
  });

  it('状态文案区分四种状态，不把未监听和失败混成一句', () => {
    expect(gatewayRuntimeStatusText(status())).toContain('127.0.0.1:3462');
    expect(gatewayRuntimeStatusText(status({ paused: true, running: false }))).toContain('3462');
    expect(gatewayRuntimeStatusText(status({ running: false }))).toContain('未在监听');
    expect(gatewayRuntimeStatusText(status({ running: false, error: '端口被占用' }))).toContain('端口被占用');
    expect(gatewayRuntimeStatusText(null)).toBe('');
  });

  it('总开关关着时整张卡不渲染', () => {
    const { container } = render(<GatewayRuntimeCard enabled={false} onNotify={() => {}} />);
    expect(container).toBeEmptyDOMElement();
    expect(api.gatewayStatus).not.toHaveBeenCalled();
  });

  it('暂停开关调用 gateway_set_paused 后重新读状态', async () => {
    render(<GatewayRuntimeCard enabled agents={[]} onNotify={() => {}} />);
    const toggle = await screen.findByRole('switch', { name: /临时暂停/ });
    fireEvent.click(toggle);
    await waitFor(() => expect(api.setGatewayPaused).toHaveBeenCalledWith(true));
    await waitFor(() => expect(api.gatewayStatus).toHaveBeenCalledTimes(2));
  });

  it('暂停后停在拨到的位置，读到新状态才算完，不弹回去', async () => {
    render(<GatewayRuntimeCard enabled agents={[]} onNotify={() => {}} />);
    const toggle = await screen.findByRole('switch', { name: /临时暂停/ });
    await waitFor(() => expect(toggle).toBeEnabled());
    let read: (value: GatewayStatus) => void = () => {};
    vi.mocked(api.gatewayStatus).mockReturnValue(new Promise((resolve) => { read = resolve; }));
    fireEvent.click(toggle);
    await waitFor(() => expect(api.gatewayStatus).toHaveBeenCalledTimes(2));
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(toggle).toBeDisabled();
    read(status({ paused: true, running: false }));
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toHaveAttribute('aria-checked', 'true');
  });

  it('页面重新渲染不会把状态再读一遍', async () => {
    const { rerender } = render(<GatewayRuntimeCard enabled onNotify={() => {}} />);
    await screen.findByText(/正在监听/);
    rerender(<GatewayRuntimeCard enabled onNotify={() => {}} />);
    expect(api.gatewayStatus).toHaveBeenCalledTimes(1);
  });

  it('非法端口不发请求，直接报错', async () => {
    const onNotify = vi.fn();
    render(<GatewayRuntimeCard enabled agents={[]} onNotify={onNotify} />);
    const input = await screen.findByLabelText('监听端口');
    fireEvent.change(input, { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: '保存端口' }));
    expect(api.setGatewayPort).not.toHaveBeenCalled();
    expect(onNotify).toHaveBeenCalledWith('error', expect.stringContaining('1024'));
  });

  it('合法端口保存成功后用实际端口报成功', async () => {
    const onNotify = vi.fn();
    render(<GatewayRuntimeCard enabled agents={[]} onNotify={onNotify} />);
    const input = await screen.findByLabelText('监听端口');
    fireEvent.change(input, { target: { value: '4242' } });
    fireEvent.click(screen.getByRole('button', { name: '保存端口' }));
    await waitFor(() => expect(api.setGatewayPort).toHaveBeenCalledWith(4242));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('success', expect.stringContaining('4242')));
  });

  it('恢复按钮把个数报给用户，0 个时说明不需要恢复', async () => {
    const onNotify = vi.fn();
    render(<GatewayRuntimeCard enabled agents={[]} onNotify={onNotify} />);
    fireEvent.click(await screen.findByRole('button', { name: '恢复全部' }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('success', expect.stringContaining('2')));

    vi.mocked(api.restoreConnectedAgents).mockResolvedValueOnce(0);
    onNotify.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '恢复全部' }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('success', expect.stringContaining('不需要恢复')));
  });

  it('失败用 error 语气报出，不吞掉', async () => {
    const onNotify = vi.fn();
    vi.mocked(api.setGatewayPaused).mockRejectedValueOnce('端口被占用');
    render(<GatewayRuntimeCard enabled agents={[]} onNotify={onNotify} />);
    fireEvent.click(await screen.findByRole('switch', { name: /临时暂停/ }));
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('error', expect.stringContaining('端口被占用')));
  });

  it('有 Agent 在用网关时，暂停先说明谁会连不上；取消暂停不问', async () => {
    const codex = agent('codex', 'Codex', true);
    render(<GatewayRuntimeCard enabled agents={[codex, agent('pi', 'Pi', false)]} onNotify={() => {}} />);
    fireEvent.click(await screen.findByRole('switch', { name: /临时暂停/ }));
    const dialog = await screen.findByRole('alertdialog', { name: '暂停网关' });
    expect(dialog).toHaveTextContent('Codex');
    expect(dialog).not.toHaveTextContent('Pi');
    expect(api.setGatewayPaused).not.toHaveBeenCalled();
    vi.mocked(api.gatewayStatus).mockResolvedValue(status({ paused: true, running: false }));
    fireEvent.click(within(dialog).getByRole('button', { name: '仅暂停' }));
    await waitFor(() => expect(api.setGatewayPaused).toHaveBeenCalledWith(true));
    expect(codex.restore).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('switch', { name: /临时暂停/ })).toBeChecked());

    vi.mocked(codex.inspect).mockClear();
    fireEvent.click(screen.getByRole('switch', { name: /临时暂停/ }));
    await waitFor(() => expect(api.setGatewayPaused).toHaveBeenLastCalledWith(false));
    expect(codex.inspect).not.toHaveBeenCalled();
  });

  it('改端口后说清哪些 Agent 换了地址、哪些没换成', async () => {
    const onNotify = vi.fn();
    render(<GatewayRuntimeCard enabled agents={[agent('codex', 'Codex', true), agent('zed', 'Zed', true)]} onNotify={onNotify} />);
    const save = async () => {
      await screen.findByDisplayValue('3462');
      fireEvent.click(screen.getByRole('button', { name: '保存端口' }));
    };
    vi.mocked(api.setGatewayPort).mockResolvedValueOnce({ settings: { gateway_port: 4242 }, agents: [{ agent: 'codex', error: null }] } as never);
    await save();
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('success', expect.stringMatching(/4242.*Codex.*重新打开/)));
    await waitFor(() => expect(screen.getByRole('button', { name: '保存端口' })).toBeEnabled());
    vi.mocked(api.setGatewayPort).mockResolvedValueOnce({ settings: { gateway_port: 4242 }, agents: [{ agent: 'codex', error: null }, { agent: 'zed', error: '配置刚被其他程序修改' }] } as never);
    await save();
    await waitFor(() => expect(onNotify).toHaveBeenCalledWith('error', expect.stringMatching(/4242.*Zed：配置刚被其他程序修改/)));
  });

  it('退出应用时的处理可以改', async () => {
    const onChange = vi.fn();
    render(<GatewayRuntimeCard enabled agents={[]} onNotify={() => {}} quitProtection={{ value: 'ask', onChange }} />);
    const select = await screen.findByRole('combobox', { name: '退出应用时' });
    expect(select).toHaveDisplayValue('先问我');
    fireEvent.change(select, { target: { value: 'keep' } });
    expect(onChange).toHaveBeenCalledWith('keep');
  });
});
