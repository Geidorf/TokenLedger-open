import type { UpdateCheckStatus } from '../types/updateCheck';
import { createLocalStore } from './localStore';
import { isRecord } from './typeGuards';

/** 发布页只认这个前缀；后端已经校验过，这里在把地址交给浏览器之前再看一次。 */
const RELEASE_PAGE_PREFIX = 'https://github.com/Geidorf/TokenLedger-open/';

const optionalString = (value: unknown): value is string | null => value === null || typeof value === 'string';

/** 校验回包；形状不对返回 null，界面就当没有这项功能。地址不在仓库之下时丢掉地址。 */
export function parseUpdateCheckStatus(value: unknown): UpdateCheckStatus | null {
  if (
    !isRecord(value)
    || typeof value.enabled !== 'boolean'
    || typeof value.currentVersion !== 'string'
    || !optionalString(value.latestVersion)
    || typeof value.latestIsPrerelease !== 'boolean'
    || typeof value.updateAvailable !== 'boolean'
    || !optionalString(value.releaseUrl)
    || !optionalString(value.lastCheckedAt)
  ) return null;
  const releaseUrl = value.releaseUrl?.startsWith(RELEASE_PAGE_PREFIX) ? value.releaseUrl : null;
  return {
    enabled: value.enabled,
    currentVersion: value.currentVersion,
    latestVersion: value.latestVersion,
    latestIsPrerelease: value.latestIsPrerelease,
    updateAvailable: value.updateAvailable,
    releaseUrl,
    lastCheckedAt: value.lastCheckedAt,
    lastSucceededAt: typeof value.lastSucceededAt === 'string' ? value.lastSucceededAt : null,
  };
}

/**
 * 「这个版本不再提醒」记下的版本号，存在本机浏览器存储里。只记一个：出了更新的版本
 * 就重新提醒；在设置里可以收回。
 */
export const dismissedUpdateStore = createLocalStore<string | null>({
  key: 'tokenledger.update-notice.dismissed-version',
  parse: (raw) => (raw.length > 0 && raw.length <= 64 ? raw : null),
  fallback: () => null,
});

/** 有新版本、开关开着、有地址可去。 */
export function hasUpdate(status: UpdateCheckStatus | null): status is UpdateCheckStatus & { latestVersion: string; releaseUrl: string } {
  return Boolean(status?.enabled && status.updateAvailable && status.latestVersion && status.releaseUrl);
}

/** 顶栏提示是否出现：有新版本，且用户没说过「这个版本不再提醒」。 */
export function shouldShowUpdateNotice(status: UpdateCheckStatus | null, dismissedVersion: string | null): boolean {
  return hasUpdate(status) && status.latestVersion !== dismissedVersion;
}
