import packageJson from '../package.json';
import type { ScanInventoryTool } from './types/scanInventory';
import type { UpdateCheckStatus } from './types/updateCheck';

const tool = (id: string, name: string, paths: string[], found = 0): ScanInventoryTool => ({
  id,
  name,
  enabled: true,
  detected: found > 0,
  locations: paths.map((path, index) => ({ path, exists: index < found })),
});

/**
 * `get_scan_inventory` 的示例回包。真实位置由 Rust 的扫描清单按本机环境展开；这里只是让浏览器
 * 走查能看到两种状态：`fresh` 为真时一个都没找到，否则找到其中几个。
 */
function mockScanInventory(fresh: boolean): ScanInventoryTool[] {
  const found = fresh ? 0 : 1;
  return [
    tool('claude', 'Claude', ['~/.claude/projects', '~/.config/claude/projects'], found),
    tool('codex', 'Codex', ['~/.codex/sessions', '~/.codex/archived_sessions'], found * 2),
    tool('opencode', 'OpenCode', ['~/.local/share/opencode/opencode.db'], found),
    tool('gemini', 'Gemini', ['~/.gemini/tmp']),
    tool('grok', 'Grok', ['~/.grok']),
    tool('cline', 'Cline / Roo Code / Kilo Code', [
      '~/.config/Code/User/globalStorage/saoudrizwan.claude-dev/tasks',
      '~/.config/Code/User/globalStorage/rooveterinaryinc.roo-cline/tasks',
      '~/.config/Code/User/globalStorage/kilocode.kilo-code/tasks',
      '~/.config/Cursor/User/globalStorage/saoudrizwan.claude-dev/tasks',
      '~/.config/Cursor/User/globalStorage/rooveterinaryinc.roo-cline/tasks',
      '~/.cline/data/tasks',
    ]),
  ];
}

/**
 * 新版本提示的示例状态。默认演示「没有更新的版本」：浏览器走查与截图基线里顶栏不多出一枚胶囊；
 * E2E 用 `ipc.override('get_update_check_status', …)` 演示有新版本的样子。
 */
let mockUpdateCheck: UpdateCheckStatus = {
  enabled: true,
  currentVersion: packageJson.version,
  latestVersion: packageJson.version,
  latestIsPrerelease: false,
  updateAvailable: false,
  releaseUrl: null,
  lastCheckedAt: '2026-07-15T06:00:00+00:00',
  lastSucceededAt: '2026-07-15T06:00:00+00:00',
};

/**
 * 浏览器预览与 E2E 用的几条桌面辅助命令：扫描清单、新版本提示、路径选择。真实实现都在 Rust 侧。
 */
export function mockDesktopHelperCommand(
  cmd: string,
  payload: Record<string, unknown>,
  fresh: boolean,
): { handled: boolean; value?: unknown } {
  switch (cmd) {
    case 'get_scan_inventory':
      return { handled: true, value: mockScanInventory(fresh) };
    case 'get_update_check_status':
    case 'check_app_update_now':
      return { handled: true, value: mockUpdateCheck };
    case 'set_update_check_enabled':
      mockUpdateCheck = { ...mockUpdateCheck, enabled: payload.enabled === true };
      return { handled: true, value: mockUpdateCheck };
    case 'pick_local_path':
      // 浏览器里没有系统选择框：回一个示例路径，让「浏览…」的回填可以走查。
      return { handled: true, value: payload.kind === 'file' ? '~/TokenLedger/backups/TokenLedger-20260715.tlbackup' : '~/TokenLedger/backups' };
    case 'open_update_release_page':
      return { handled: true, value: null };
    default:
      return { handled: false };
  }
}
