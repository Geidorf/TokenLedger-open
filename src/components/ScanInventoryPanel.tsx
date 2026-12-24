import { FolderPlus, FolderSearch, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useScanInventory } from '../hooks/useScanInventory';
import { t } from '../i18n';
import type { ScanInventoryTool } from '../types/scanInventory';
import { splitScanInventory } from '../utils/scanInventory';
import { registeredToolDisplayNames } from '../utils/toolDisplayName';
import '../styles/scanInventory.css';

/** 一个工具最多直接列出几处位置；编辑器插件一类的工具会登记十几处。 */
const MAX_PATHS_PER_TOOL = 4;

/** 「添加额外目录」去的地方：设置页「扫描与启动」分区，额外的 Codex 目录在那里填。 */
function openScanSettings() {
  window.location.hash = 'settings-scan';
}

function ToolRow({ tool, onlyExisting }: { tool: ScanInventoryTool; onlyExisting: boolean }) {
  const locations = onlyExisting ? tool.locations.filter((location) => location.exists) : tool.locations;
  const shown = locations.slice(0, MAX_PATHS_PER_TOOL);
  const hidden = locations.length - shown.length;
  return (
    <li className="scan-inventory-tool">
      <strong>
        {tool.name}
        {!tool.enabled && <span className="scan-inventory-tool-off">{t('scanInventory.disabled')}</span>}
      </strong>
      <span className="scan-inventory-paths">
        {shown.map((location) => <code key={location.path}>{location.path}</code>)}
        {hidden > 0 && <span className="scan-inventory-more">{t('scanInventory.morePaths', { count: hidden })}</span>}
      </span>
    </li>
  );
}

export interface ScanInventoryPanelProps {
  /** 无障碍名称沿用空状态原来的区域名。 */
  ariaLabel: string;
  scanBusy: boolean;
  /** 没给就不显示「重新扫描」。 */
  onScan?: () => void;
  /** 默认跳到设置页「扫描与启动」。 */
  onAddDirectory?: () => void;
  /** 接在两个动作后面的其他入口（新手引导、设置等）。 */
  extraActions?: ReactNode;
}

/**
 * 概览空状态里的「去哪里找」：位置由后端的扫描清单给出，这里不写任何目录。
 * 读不到清单时退回只列受支持的工具名。
 */
export function ScanInventoryPanel({ ariaLabel, scanBusy, onScan, onAddDirectory = openScanSettings, extraActions }: ScanInventoryPanelProps) {
  // 一次扫描结束后重读：刚装好或刚开始用的工具能马上出现在「本机找到」里。
  const [reloadKey, setReloadKey] = useState(0);
  const wasBusy = useRef(scanBusy);
  useEffect(() => {
    if (wasBusy.current && !scanBusy) setReloadKey((key) => key + 1);
    wasBusy.current = scanBusy;
  }, [scanBusy]);
  const inventory = useScanInventory(reloadKey);

  const actions = (
    <div className="zero-data-diagnostics-actions">
      {onScan && (
        <button className="secondary-inline" type="button" onClick={onScan} disabled={scanBusy} aria-busy={scanBusy || undefined}>
          <RefreshCw className={`h-3.5 w-3.5 ${scanBusy ? 'animate-spin' : ''}`} />
          {scanBusy ? t('scanInventory.rescanning') : t('scanInventory.rescan')}
        </button>
      )}
      <button className="secondary-inline" type="button" onClick={onAddDirectory}>
        <FolderPlus className="h-3.5 w-3.5" />
        {t('scanInventory.addDirectory')}
      </button>
      {extraActions}
    </div>
  );

  if (inventory.status !== 'ready') {
    return (
      <div className="zero-data-diagnostics" role="region" aria-label={ariaLabel}>
        <div className="zero-data-diagnostics-head">
          <FolderSearch className="h-4 w-4 text-primary" />
          <span>{t('dashboard.empty.defaultDirs')}</span>
        </div>
        <ul className="zero-data-paths-grid">
          {registeredToolDisplayNames().map((name) => (
            <li className="zero-data-path-chip" key={name}><strong>{name}</strong></li>
          ))}
        </ul>
        <p className="zero-data-diagnostics-tips">{t('dashboard.empty.stillEmpty')}</p>
        {actions}
      </div>
    );
  }

  const { detected, missing } = splitScanInventory(inventory.tools);
  return (
    <div className="zero-data-diagnostics" role="region" aria-label={ariaLabel}>
      <div className="zero-data-diagnostics-head">
        <FolderSearch className="h-4 w-4 text-primary" />
        <span>
          {detected.length > 0
            ? t('scanInventory.detectedTitle', { count: detected.length })
            : t('scanInventory.noneTitle')}
        </span>
      </div>
      {detected.length > 0 ? (
        <>
          <ul className="scan-inventory-list" aria-label={t('scanInventory.detectedAria')}>
            {detected.map((tool) => <ToolRow key={tool.id} tool={tool} onlyExisting />)}
          </ul>
          <p className="zero-data-diagnostics-tips">{t('dashboard.empty.stillEmpty')}</p>
        </>
      ) : (
        <p className="zero-data-diagnostics-tips">{t('scanInventory.noneHint')}</p>
      )}
      {missing.length > 0 && (
        <details className="scan-inventory-all">
          <summary>
            {detected.length > 0
              ? t('scanInventory.missingSummary', { count: missing.length })
              : t('scanInventory.allSummary', { count: missing.length })}
          </summary>
          <ul className="scan-inventory-list" aria-label={t('scanInventory.missingAria')}>
            {missing.map((tool) => <ToolRow key={tool.id} tool={tool} onlyExisting={false} />)}
          </ul>
        </details>
      )}
      {actions}
    </div>
  );
}
