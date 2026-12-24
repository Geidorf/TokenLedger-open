/** `get_scan_inventory` 的一项：扫描器会去读的一个位置。路径已把家目录写成 `~`。 */
export interface ScanInventoryLocation {
  path: string;
  exists: boolean;
}

/** 一个受支持的工具：设置里的扫描开关 id、显示名、是否开着、本机是否找到它的数据位置。 */
export interface ScanInventoryTool {
  id: string;
  name: string;
  enabled: boolean;
  detected: boolean;
  locations: ScanInventoryLocation[];
}
