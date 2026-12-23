// 数据库回归 SQL 的唯一清单：`run-checks.mjs`（本机有容器就跑）与 `run-supabase-release-gate.mjs`（必须跑）
// 执行同一份，顺序也相同。新增 `supabase/tests/*.sql` 必须登记在这里，或写进豁免并说明原因。

import fs from 'node:fs';
import path from 'node:path';

const fixture = (variable, name) => ({ variable, name });
const capacity = fixture('capacity_fixture', 'transport-capacity-v1.json');

/** `fixtures` 取自 `fixtures/quota-provider-v1/`，压成一行后用 `psql -v` 传入。 */
export const supabaseRegressions = [
  { file: 'stats_v2_regression.sql', label: 'Stats v1/v2, RLS, contract and EXPLAIN regression' },
  { file: 'custom_date_range_regression.sql', label: 'Custom range boundaries, DST, year-crossing and dailyCosts regression' },
  { file: 'entity_machine_token_components_regression.sql', label: 'Entity and machine token components, unknown versus zero regression' },
  { file: 'quota_snapshot_v2_regression.sql', label: 'Quota v1/v2 compatibility and RLS regression', fixtures: [fixture('transport_v2_fixture', 'transport-v2.json')] },
  {
    file: 'quota_snapshot_v3_regression.sql',
    label: 'Quota transport v3 currency gating, v2 projection and RLS regression',
    fixtures: [fixture('transport_v3_fixture', 'transport-v3.json'), fixture('currency_fixture', 'currency-v1.json')],
  },
  { file: 'quota_recovery_regression.sql', label: 'Quota observation truth, owner-bound clear metadata and recovery regression', fixtures: [capacity] },
  { file: 'quota_snapshot_capacity_regression.sql', label: 'Quota active capacity, tombstone revival and atomic rollback regression', fixtures: [capacity] },
  { file: 'quota_balance_reason_regression.sql', label: 'Quota balance reason codes, v2 projection and RLS regression', fixtures: [fixture('balance_fixture', 'balance-v1.json')] },
  { file: 'gateway_aggregate_provenance_regression.sql', label: 'Gateway-merged aggregate provenance, RLS and delete refresh regression' },
  { file: 'shared_usage_cloud_regression.sql', label: 'Shared usage relay, takeover and account isolation regression' },
  { file: 'routing_snapshot_regression.sql', label: 'Live routing snapshot relay, validation, capacity and RLS regression' },
  { file: 'budget_snapshot_regression.sql', label: 'Budget status snapshot relay, validation, capacity and RLS regression' },
  { file: 'cloud_heatmap_metrics_activity_rhythm_regression.sql', label: 'Cloud heatmap record counts/costs and activity rhythm RPC, filters and grants regression' },
  { file: 'usage_dimensions_cloud_regression.sql', label: 'Cloud usage dimensions (sessions, providers, context) sync, retention, reads and RLS regression' },
  { file: 'release_readiness_regression.sql', label: 'Release security, signature compatibility and EXPLAIN regression' },
];

export const exemptRegressions = {
  'quota_snapshot_regression.sql': '检测到 transport v2 就整份跳过，跑了等于没跑；它对 v1 写入的逐条拒绝与长度上限样本别处还没有，所以留着备查',
};

/** 按 `docker exec -i <容器> psql …` 执行一份回归所需的参数与标准输入。 */
export function regressionCommand(root, container, { file, fixtures = [] }) {
  const variables = fixtures.flatMap(({ variable, name }) => {
    const payload = JSON.parse(fs.readFileSync(path.join(root, 'fixtures', 'quota-provider-v1', name), 'utf8'));
    return ['-v', `${variable}=${JSON.stringify(payload)}`];
  });
  return {
    args: ['exec', '-i', container, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', ...variables],
    input: fs.readFileSync(path.join(root, 'supabase', 'tests', file), 'utf8'),
  };
}
