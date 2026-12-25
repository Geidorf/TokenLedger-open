import type {
  AppSettings, BehaviorAnalysisResponse, CloudConfig, CloudStatus, QuotaProviderEnvelope, StatsData, UsageDetailsResponse,
} from '../src/types';
import type { SettingsSaveResult } from '../src/hooks/useSettingsEdits';
import type { AutostartStatus } from '../src/components/settings/ScanStartupSection';
import type { LocalBackupApplyResult } from '../src/components/settings/LocalBackupCard';
import type { PeerSharedListing } from '../src/components/settings/PeerSharedUsageCard';
import type { RoutingPublishStatus } from '../src/components/settings/RoutingPublishCard';
import type { UsageDimensionsStatus } from '../src/components/settings/UsageDimensionsCard';
import type {
  CoolingMember, GatewayStatus, LedgerRecord, PeerLiveSnapshot, RequestLogPage, RouteDecision, RoutingGroup,
} from '../src/features/gateway/types';
import type { UsageCsvFile } from '../src/hooks/usageCsvExport';
import type { BudgetSettings, BudgetStatusReport } from '../src/utils/contracts/budget';
import type { ScanInventoryTool } from '../src/types/scanInventory';
import type { UpdateCheckStatus } from '../src/types/updateCheck';

/**
 * 用例会覆盖或读取内置回包的命令，对应前端解析它时用的类型。
 *
 * 只有类型：`ipc.override` 与 `builtInIpc` 据此检查命令名和回包形状，字段改名或漏填时
 * `npm run typecheck:e2e` 直接报错，而不是用例拿着旧形状的数据继续变绿。要覆盖新命令先在这里加一行。
 */
export interface IpcResponses {
  export_usage_csv: UsageCsvFile;
  gateway_recent_requests: LedgerRecord[];
  gateway_recent_route_decisions: RouteDecision[];
  gateway_request_log: RequestLogPage;
  gateway_routing_cooldowns: CoolingMember[];
  gateway_status: GatewayStatus;
  gateway_upsert_routing_group: RoutingGroup[];
  get_autostart_status: AutostartStatus;
  get_budget_settings: BudgetSettings;
  get_budget_status: BudgetStatusReport;
  get_cached_stats: StatsData;
  get_cloud_config: CloudConfig;
  get_cloud_status: CloudStatus;
  get_local_behavior_analysis: BehaviorAnalysisResponse;
  get_local_quota_providers: QuotaProviderEnvelope[];
  get_scan_inventory: ScanInventoryTool[];
  get_settings: AppSettings;
  get_update_check_status: UpdateCheckStatus;
  get_usage_details: UsageDetailsResponse;
  local_backup_apply: LocalBackupApplyResult;
  peer_live_snapshot: PeerLiveSnapshot;
  peer_sync_shared_list: PeerSharedListing;
  pick_local_path: string | null;
  refresh_scan: { message: string };
  routing_publish_status: RoutingPublishStatus;
  save_settings: SettingsSaveResult;
  set_autostart_enabled: AppSettings;
  set_budget_settings: BudgetSettings;
  set_update_check_enabled: UpdateCheckStatus;
  usage_dimensions_publish_status: UsageDimensionsStatus;
}

export type IpcCommand = keyof IpcResponses;
