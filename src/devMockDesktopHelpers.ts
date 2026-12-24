import type { ScanInventoryTool } from './types/scanInventory';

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
 * 浏览器预览与 E2E 用的几条桌面辅助命令：扫描清单。真实实现都在 Rust 侧。
 */
export function mockDesktopHelperCommand(
  cmd: string,
  _payload: Record<string, unknown>,
  fresh: boolean,
): { handled: boolean; value?: unknown } {
  switch (cmd) {
    case 'get_scan_inventory':
      return { handled: true, value: mockScanInventory(fresh) };
    default:
      return { handled: false };
  }
}
