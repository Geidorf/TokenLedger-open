import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type AppSettings } from '../types';
import {
  enabledLocalQuotaProviderCount,
  LOCAL_QUOTA_PROVIDER,
  LOCAL_QUOTA_PROVIDERS,
  localQuotaProvider,
  localQuotaSettingsFingerprint,
} from './quotaProviders';

describe('内置本机额度来源表', () => {
  it('ID 列表与表一一对应，每项的 id 与键一致', () => {
    expect(LOCAL_QUOTA_PROVIDERS.map((provider) => provider.id)).toEqual([
      'openai-codex-local', 'anthropic-claude-consumer', 'google-antigravity-consumer',
    ]);
    expect(Object.entries(LOCAL_QUOTA_PROVIDER).every(([id, provider]) => provider.id === id)).toBe(true);
    expect(localQuotaProvider('balance-deepseek')).toBeUndefined();
  });

  it('任何一个来源开关变化都会改变指纹，跨设备同步开关不会', () => {
    const base = localQuotaSettingsFingerprint(DEFAULT_SETTINGS);
    const keys = Object.keys(DEFAULT_SETTINGS).filter((key) => /^quota_.*_enabled$/.test(key)) as (keyof AppSettings)[];
    const unchanged = keys.filter((key) => localQuotaSettingsFingerprint({ ...DEFAULT_SETTINGS, [key]: true }) === base);
    expect(unchanged).toEqual(['quota_snapshot_sync_enabled']);
  });

  it('按来源总开关计数，不把同一来源的子开关算两次', () => {
    expect(enabledLocalQuotaProviderCount({
      ...DEFAULT_SETTINGS,
      quota_claude_enabled: true,
      quota_claude_statusline_enabled: true,
      quota_claude_fallback_cli_enabled: true,
    })).toBe(1);
  });
});
