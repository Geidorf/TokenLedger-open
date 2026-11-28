import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import type { RequestConfirmation } from '../utils/confirmation';
import { t } from '../i18n';

/** `get_claude_quota_setup` 的返回值。用来让设置页能直说「接没接上」。 */
export interface ClaudeQuotaSetup {
  /** 完整的 statusLine 对象，可直接合并进 settings.json。 */
  settingsBlock: string;
  /** 兼容旧界面的 "command": … 单行片段。 */
  commandProperty: string;
  /** Claude Code settings.json 的绝对路径。 */
  settingsPath: string;
  /** statusLine 是否已指向本应用。 */
  statusLineWired: boolean;
  /** 是否已收到过至少一次快照。 */
  snapshotPresent: boolean;
  /** 内置 /usage 探针会依次尝试的 CLI。 */
  cliCandidates: string[];
  /** 一键接入留下的备份；没有写入过则为空。 */
  backup?: ClaudeStatuslineBackup | null;
  /** 原有 status line 是否由 TokenLedger 继续执行。 */
  chainPresent?: boolean;
}

export interface ClaudeStatuslineBackup {
  createdAt: string;
  originalExisted: boolean;
  restorableWithoutForce: boolean;
}

/** `preview_claude_statusline_setup` 的返回值：只含 statusLine 的改动。 */
export interface ClaudeStatuslinePreview {
  settingsPath: string;
  fileExists: boolean;
  changed: boolean;
  keepsOriginal: boolean;
  beforeVersion: string;
  diff: string;
}

export type ClaudeSetupAction = 'preview' | 'apply' | 'restore' | null;

export interface UseQuotaClaudeStatuslineProps {
  /** 恢复原配置要经过统一确认流程；由上层注入，hook 不自己决定文案来源。 */
  confirm: RequestConfirmation;
}

/**
 * Claude 状态栏（status line）接入这一摊：读到的接入状态、预览/写入/恢复动作、
 * 复制反馈与错误提示。与本组件里其它额度资源（公司端点、快照删除、来源检测）
 * 没有共享写入——「立即读取」按钮由组件把本 hook 的 `reload` 与来源读取动作
 * 编排在一起。
 */
export function useQuotaClaudeStatusline({ confirm }: UseQuotaClaudeStatuslineProps) {
  const [claudeStatuslineCommand, setClaudeStatuslineCommand] = useState(t('qs.claude.readingPath'));
  const [claudeSetup, setClaudeSetup] = useState<ClaudeQuotaSetup | null>(null);
  const [claudeSetupReloadKey, setClaudeSetupReloadKey] = useState(0);
  const [statuslineCopyState, setStatuslineCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const [claudePreview, setClaudePreview] = useState<ClaudeStatuslinePreview | null>(null);
  const [claudeSetupAction, setClaudeSetupAction] = useState<ClaudeSetupAction>(null);
  const [claudeSetupError, setClaudeSetupError] = useState('');
  const [claudeSetupNotice, setClaudeSetupNotice] = useState('');

  useEffect(() => {
    let active = true;
    invoke<ClaudeQuotaSetup>('get_claude_quota_setup')
      .then((setup) => {
        if (!active) return;
        setClaudeStatuslineCommand(setup.commandProperty);
        setClaudeSetup(setup);
      })
      .catch(() => {
        if (active) setClaudeStatuslineCommand(t('qs.claude.pathUnreadable'));
      });
    return () => {
      active = false;
    };
    // claudeSetupReloadKey 在「立即读取」之后自增，用来重新确认接入状态。
  }, [claudeSetupReloadKey]);

  // 复制的是完整的 statusLine 对象，不是 "command" 单行片段——片段无法直接使用，
  // 是「照着做了却接不上」的直接原因。
  const claudeStatuslineBlock = claudeSetup?.settingsBlock ?? '';
  const claudeStatuslineReady = claudeStatuslineBlock.includes('--claude-statusline');
  const claudeBackup = claudeSetup?.backup ?? null;

  const reload = () => setClaudeSetupReloadKey((key) => key + 1);

  const copyClaudeStatuslineCommand = async () => {
    if (!claudeStatuslineReady) return;
    try {
      await navigator.clipboard.writeText(claudeStatuslineBlock);
      setStatuslineCopyState('copied');
      window.setTimeout(() => setStatuslineCopyState('idle'), 1_800);
    } catch {
      setStatuslineCopyState('manual');
      window.setTimeout(() => setStatuslineCopyState('idle'), 2_400);
    }
  };

  const previewClaudeSetup = async () => {
    if (claudeSetupAction) return;
    setClaudeSetupAction('preview');
    setClaudeSetupError('');
    setClaudeSetupNotice('');
    try {
      setClaudePreview(await invoke<ClaudeStatuslinePreview>('preview_claude_statusline_setup'));
    } catch (error) {
      setClaudeSetupError(String(error));
    } finally {
      setClaudeSetupAction(null);
    }
  };

  const applyClaudeSetup = async () => {
    if (!claudePreview || claudeSetupAction) return;
    setClaudeSetupAction('apply');
    setClaudeSetupError('');
    try {
      await invoke('apply_claude_statusline_setup', { expectedVersion: claudePreview.beforeVersion });
      setClaudeSetupNotice(t('qs.claude.written'));
    } catch (error) {
      setClaudeSetupError(String(error));
    } finally {
      setClaudePreview(null);
      setClaudeSetupAction(null);
      setClaudeSetupReloadKey((key) => key + 1);
    }
  };

  const restoreClaudeSetup = async () => {
    if (!claudeBackup || claudeSetupAction) return;
    const force = !claudeBackup.restorableWithoutForce;
    const confirmed = await confirm(force
      ? {
          title: t('qs.claude.forceRestoreTitle'),
          description: t('qs.claude.forceRestoreBody'),
          confirmLabel: t('qs.claude.forceRestore'),
          tone: 'danger',
        }
      : {
          title: t('qs.claude.restoreTitle'),
          description: claudeBackup.originalExisted
            ? t('qs.claude.restoreBodyChained')
            : t('qs.claude.restoreBody'),
          confirmLabel: t('qs.claude.restore'),
        });
    if (!confirmed) return;
    setClaudeSetupAction('restore');
    setClaudeSetupError('');
    setClaudeSetupNotice('');
    try {
      await invoke('restore_claude_statusline_setup', { force });
      setClaudeSetupNotice(t('qs.claude.restored'));
    } catch (error) {
      setClaudeSetupError(String(error));
    } finally {
      setClaudeSetupAction(null);
      setClaudeSetupReloadKey((key) => key + 1);
    }
  };

  const cancelClaudePreview = () => {
    if (claudeSetupAction === 'apply') return;
    setClaudePreview(null);
  };

  return {
    /** 接入状态原文；null 表示还没读到。 */
    setup: claudeSetup,
    /** 读不到配置时展示的降级片段。 */
    statuslineCommand: claudeStatuslineCommand,
    /** 完整 statusLine 对象；未读到时为 ''。 */
    statuslineBlock: claudeStatuslineBlock,
    /** 完整对象里是否真的指向本应用。 */
    statuslineReady: claudeStatuslineReady,
    /** 一键接入留下的备份。 */
    backup: claudeBackup,
    /** 当前进行中的动作，null 表示空闲。 */
    action: claudeSetupAction,
    /** 预览结果；非空即打开预览弹窗。 */
    preview: claudePreview,
    error: claudeSetupError,
    notice: claudeSetupNotice,
    copyState: statuslineCopyState,
    reload,
    copyStatusline: copyClaudeStatuslineCommand,
    previewSetup: previewClaudeSetup,
    applySetup: applyClaudeSetup,
    restoreSetup: restoreClaudeSetup,
    cancelPreview: cancelClaudePreview,
  };
}
