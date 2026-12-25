// 内置本机额度来源（Codex、Claude、Antigravity）的一张表，对应 Rust `quota/local_providers.rs`。
//
// 名称、设置键、可用动作与设置页文案都从这里取；`Record` 写全，漏一项过不了 tsc。
// 新增一个来源：在 ID 列表与表里各加一项，再补 `types.ts` 的设置字段、中英文案与 devMock 的示例数据；
// 新的原因码另在 `quotaDisplay.ts` 登记。余额、实验套餐与公司来源的名单由后端给出，不在这张表里。

import type { AppSettings } from '../types';
import type { MessageKey } from '../i18n';

/** 顺序就是设置页的来源顺序，与 Rust 表一致。 */
const LOCAL_QUOTA_PROVIDER_IDS = [
  'openai-codex-local',
  'anthropic-claude-consumer',
  'google-antigravity-consumer',
] as const;

export type LocalQuotaProviderId = (typeof LOCAL_QUOTA_PROVIDER_IDS)[number];

/** 本机来源的开关；任一变化都要重读额度。 */
type LocalQuotaSettingKey = Exclude<
  Extract<keyof AppSettings, `quota_${string}_enabled`>,
  'quota_snapshot_sync_enabled'
>;

export type LocalQuotaSettings = Pick<AppSettings, LocalQuotaSettingKey>;

export interface LocalQuotaProvider {
  id: LocalQuotaProviderId;
  /** 来源短名：看板、挂件与设置卡片同名。 */
  name: string;
  /** 用户要安装的客户端名，只用在「未安装」提示里。 */
  clientName: string;
  installUrl: string;
  enabledKey: LocalQuotaSettingKey;
  /** 后端由总开关派生、界面不直接改的旧字段。 */
  derivedKeys?: readonly LocalQuotaSettingKey[];
  /** 能手动读取的来源：开关从关到开时也会立即读一次。 */
  manualRead?: {
    command: string;
    settingKey: LocalQuotaSettingKey;
    labelKey: MessageKey;
    busyLabelKey: MessageKey;
  };
  /** 「高级」里的外部命令行兜底开关。 */
  fallbackCli?: {
    settingKey: LocalQuotaSettingKey;
    panelAriaKey: MessageKey;
    labelKey: MessageKey;
    hintKey: MessageKey;
  };
  /** 信封 `open-settings` 动作允许的目标，以及 `show-command` 允许的命令。 */
  settingsTargets: readonly string[];
  commands: readonly string[];
  setupActionKey: MessageKey;
  /** 窗口标签里与来源同名、展示时要去掉的前缀（小写）。 */
  redundantPrefixes: readonly string[];
  copy: {
    toggle: MessageKey;
    toggleHint: MessageKey;
    boundaryAria: MessageKey;
    boundary: readonly MessageKey[];
  };
}

export const LOCAL_QUOTA_PROVIDER: Readonly<Record<LocalQuotaProviderId, LocalQuotaProvider>> = {
  'openai-codex-local': {
    id: 'openai-codex-local',
    name: 'Codex',
    clientName: 'Codex',
    installUrl: 'https://developers.openai.com/codex/cli',
    enabledKey: 'quota_codex_local_enabled',
    settingsTargets: ['codex-local'],
    commands: [],
    setupActionKey: 'quota.action.authorize',
    redundantPrefixes: ['codex', 'openai', 'openai codex'],
    copy: {
      toggle: 'qs.codex.toggle',
      toggleHint: 'qs.codex.toggleHint',
      boundaryAria: 'qs.codex.boundary',
      boundary: ['qs.codex.boundary1', 'qs.codex.boundary2'],
    },
  },
  'anthropic-claude-consumer': {
    id: 'anthropic-claude-consumer',
    name: 'Claude',
    clientName: 'Claude Code',
    installUrl: 'https://docs.anthropic.com/en/docs/claude-code/setup',
    enabledKey: 'quota_claude_enabled',
    derivedKeys: ['quota_claude_statusline_enabled'],
    manualRead: {
      command: 'authorize_claude_native_quota',
      settingKey: 'quota_claude_fallback_cli_enabled',
      labelKey: 'qs.claude.readNow',
      busyLabelKey: 'qs.claude.readBusy',
    },
    fallbackCli: {
      settingKey: 'quota_claude_fallback_cli_enabled',
      panelAriaKey: 'qs.claude.advancedAria',
      labelKey: 'qs.claude.experimental',
      hintKey: 'qs.claude.experimentalHint',
    },
    settingsTargets: ['claude-local', 'claude-statusline'],
    commands: ['/usage'],
    setupActionKey: 'quota.action.configure',
    redundantPrefixes: ['claude', 'anthropic', 'anthropic claude'],
    copy: {
      toggle: 'qs.claude.toggle',
      toggleHint: 'qs.claude.toggleHint',
      boundaryAria: 'qs.claude.boundary',
      boundary: ['qs.claude.boundary1', 'qs.claude.boundary2'],
    },
  },
  'google-antigravity-consumer': {
    id: 'google-antigravity-consumer',
    name: 'Antigravity',
    clientName: 'Antigravity',
    installUrl: 'https://antigravity.google/download',
    enabledKey: 'quota_antigravity_local_enabled',
    manualRead: {
      command: 'authorize_antigravity_quota',
      settingKey: 'quota_antigravity_local_enabled',
      labelKey: 'qs.antigravity.readNow',
      busyLabelKey: 'qs.antigravity.readBusy',
    },
    fallbackCli: {
      settingKey: 'quota_antigravity_fallback_cli_enabled',
      panelAriaKey: 'qs.antigravity.advancedAria',
      labelKey: 'qs.antigravity.fallbackCli',
      hintKey: 'qs.antigravity.fallbackCliHint',
    },
    settingsTargets: ['antigravity-local'],
    commands: [],
    setupActionKey: 'quota.action.authorize',
    redundantPrefixes: ['antigravity', 'google antigravity'],
    copy: {
      toggle: 'qs.antigravity.toggle',
      toggleHint: 'qs.antigravity.toggleHint',
      boundaryAria: 'qs.antigravity.boundary',
      boundary: ['qs.antigravity.boundary1', 'qs.antigravity.boundary2'],
    },
  },
};

export const LOCAL_QUOTA_PROVIDERS: readonly LocalQuotaProvider[] =
  LOCAL_QUOTA_PROVIDER_IDS.map((id) => LOCAL_QUOTA_PROVIDER[id]);

/** 不是内置本机来源（余额、实验套餐、公司来源等）时返回 undefined。 */
export function localQuotaProvider(providerId: string): LocalQuotaProvider | undefined {
  return LOCAL_QUOTA_PROVIDERS.find((provider) => provider.id === providerId);
}

export function enabledLocalQuotaProviderCount(settings: LocalQuotaSettings): number {
  return LOCAL_QUOTA_PROVIDERS.filter((provider) => settings[provider.enabledKey]).length;
}

const LOCAL_QUOTA_SETTING_KEYS: readonly LocalQuotaSettingKey[] = LOCAL_QUOTA_PROVIDERS.flatMap((provider) => [
  provider.enabledKey,
  ...(provider.derivedKeys ?? []),
  ...(provider.manualRead ? [provider.manualRead.settingKey] : []),
  ...(provider.fallbackCli ? [provider.fallbackCli.settingKey] : []),
]);

/** 全部本机来源开关拼成的指纹：前后不同就说明要重读额度。 */
export function localQuotaSettingsFingerprint(settings: LocalQuotaSettings): string {
  return LOCAL_QUOTA_SETTING_KEYS.map((key) => (settings[key] ? '1' : '0')).join('');
}

const COMPANY_QUOTA_PROVIDER_PREFIX = 'company-openapi-';

export function isCompanyQuotaProvider(providerId: string): boolean {
  return providerId.startsWith(COMPANY_QUOTA_PROVIDER_PREFIX);
}
