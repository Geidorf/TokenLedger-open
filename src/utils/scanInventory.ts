import type { ScanInventoryLocation, ScanInventoryTool } from '../types/scanInventory';
import { isRecord } from './typeGuards';

function parseLocation(value: unknown): ScanInventoryLocation | null {
  if (!isRecord(value) || typeof value.path !== 'string' || typeof value.exists !== 'boolean') return null;
  return { path: value.path, exists: value.exists };
}

/**
 * 校验 `get_scan_inventory` 的回包。整体不是数组时返回 null（调用方退回只列工具名）；
 * 单项形状不对就丢掉那一项，不让一条坏数据挡住其余工具。
 */
export function parseScanInventory(value: unknown): ScanInventoryTool[] | null {
  if (!Array.isArray(value)) return null;
  const tools: ScanInventoryTool[] = [];
  for (const item of value) {
    if (
      !isRecord(item)
      || typeof item.id !== 'string'
      || typeof item.name !== 'string'
      || typeof item.enabled !== 'boolean'
      || typeof item.detected !== 'boolean'
      || !Array.isArray(item.locations)
    ) continue;
    const locations = item.locations.map(parseLocation).filter((entry): entry is ScanInventoryLocation => entry !== null);
    tools.push({ id: item.id, name: item.name, enabled: item.enabled, detected: item.detected, locations });
  }
  return tools;
}

/** 本机找到数据位置的工具，与没找到的。次序不变（即扫描次序）。 */
export function splitScanInventory(tools: ScanInventoryTool[]) {
  return {
    detected: tools.filter((tool) => tool.detected),
    missing: tools.filter((tool) => !tool.detected),
  };
}
