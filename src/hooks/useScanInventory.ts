import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import type { ScanInventoryTool } from '../types/scanInventory';
import { parseScanInventory } from '../utils/scanInventory';

export type ScanInventoryState =
  | { status: 'loading' }
  | { status: 'ready'; tools: ScanInventoryTool[] }
  /** 读不到或回包不认识：调用方退回只列工具名，不显示目录。 */
  | { status: 'unavailable' };

/**
 * 扫描器会去哪里找各工具的数据、本机有没有。`reloadKey` 变了就重读一次
 * （空状态在一次扫描结束后传新值，刚装好的工具能马上出现）。
 */
export function useScanInventory(reloadKey: unknown = 0): ScanInventoryState {
  const [state, setState] = useState<ScanInventoryState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    // 包一层 async：没有 Tauri 环境时 `invoke` 会同步抛错，也按「读不到」处理。
    (async () => invoke<unknown>('get_scan_inventory'))()
      .then((value) => {
        if (!active) return;
        const tools = parseScanInventory(value);
        setState(tools ? { status: 'ready', tools } : { status: 'unavailable' });
      })
      .catch(() => {
        if (active) setState({ status: 'unavailable' });
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  return state;
}
