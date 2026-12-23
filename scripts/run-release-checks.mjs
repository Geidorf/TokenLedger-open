// 发布门禁：`run-checks.mjs` 的同一份清单，加上只有发布前才跑的步骤。
// 本机可跳过的 Supabase 回归换成必须有容器的严格版本，所以不取 supabase 分组。

import { checksInGroups, runChecks } from './run-checks.mjs';

const releaseOnly = [
  { label: 'scan scale gate', args: ['scripts/run-scan-scale-gate.mjs'] },
  {
    label: 'Android unit, lint, screenshot, debug and unsigned R8 gates',
    args: [
      'scripts/run-android-gradle.mjs',
      'testDebugUnitTest',
      ':app:testSupabaseClientKeyPolicy',
      'lintDebug',
      ':app:validateDebugScreenshotTest',
      'assembleDebug',
      'assembleRelease',
    ],
    env: {
      TOKENLEDGER_SUPABASE_URL: 'https://ci-fixture.supabase.co',
      TOKENLEDGER_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_ci_fixture',
    },
  },
  {
    label: 'Supabase empty-database, SQL, RLS, RPC and EXPLAIN gates',
    args: ['scripts/run-supabase-release-gate.mjs'],
  },
].map((check) => ({ ...check, command: process.execPath }));

process.exitCode = runChecks(
  [...checksInGroups(['docs', 'web', 'rust']), ...releaseOnly, ...checksInGroups(['repo'])],
  'Release checks',
);
