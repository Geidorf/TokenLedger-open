/** `get_update_check_status` 等命令的回包：新版本提示的本机状态。 */
export interface UpdateCheckStatus {
  /** 「检查新版本」开关。关着时后端一个请求都不发。 */
  enabled: boolean;
  currentVersion: string;
  /** 上次查到的最新版本号；没查到过为 null。 */
  latestVersion: string | null;
  latestIsPrerelease: boolean;
  updateAvailable: boolean;
  /** 只在有新版本时给出，固定在仓库发布页之下。 */
  releaseUrl: string | null;
  lastCheckedAt: string | null;
}
