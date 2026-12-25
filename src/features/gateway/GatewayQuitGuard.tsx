import { useRef } from 'react';
import { useNativeEvents } from '../../hooks/useNativeEvents';
import { useAgentGuard } from './agentGuard';
import { SUPPORTED_AGENTS, type AgentAdapter } from './agents';
import { quitApp, quitPromptReady } from './api';

/**
 * 托盘「退出」时还有 Agent 接在网关上：原生侧拉起主窗口并发来事件，在这里问用户。
 * 先应答再检查——没有应答的话，原生侧几秒后会自己退出。
 */
export default function GatewayQuitGuard({ onNotify, agents = SUPPORTED_AGENTS }: { onNotify: (type: 'success' | 'error', message: string) => void; agents?: AgentAdapter[] }) {
  const { request, dialog } = useAgentGuard({ action: 'quit', agents, perform: quitApp, onNotify });
  const requestRef = useRef(request);
  requestRef.current = request;
  useNativeEvents(async (isActive) => {
    const { listen } = await import('@tauri-apps/api/event');
    return listen('app-quit-requested', () => {
      if (!isActive()) return;
      void quitPromptReady().then(() => requestRef.current()).catch(() => {});
    });
  }, []);
  return dialog;
}
