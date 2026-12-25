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
  /** 最近一次「试过」的时间，只用来限频；超时或被限流也会更新它。 */
  lastCheckedAt: string | null;
  /** 最近一次真的读到发布列表的时间；从没读到过为 null。「没有更新的版本」以它为准。 */
  lastSucceededAt: string | null;
}
