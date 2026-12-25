import { FolderPlus, FolderSearch } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMovedItems } from '../hooks/useMovedItems';
import { useScanInventory } from '../hooks/useScanInventory';
import { t } from '../i18n';
import type { ScanInventoryTool } from '../types/scanInventory';
import { splitScanInventory } from '../utils/scanInventory';
import { registeredToolDisplayNames } from '../utils/toolDisplayName';
import { DisclosureChevron, DisclosureDetails } from './Disclosure';
import '../styles/scanInventory.css';

/** 一个工具最多直接列出几处位置；编辑器插件一类的工具会登记十几处。 */
const MAX_PATHS_PER_TOOL = 4;

/** 「添加额外目录」去的地方：设置页「通用」分区（锚点 settings-scan），额外的 Codex 目录在那里填。 */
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

/** 本机找到的工具与位置。重读后多出一个时淡入，下面的说明与按钮跟着移开。 */
function DetectedTools({ tools }: { tools: ScanInventoryTool[] }) {
  const list = useRef<HTMLUListElement>(null);
  useMovedItems(list, tools.map((tool) => tool.id).join(), { follow: true });
  return (
    <ul ref={list} className="scan-inventory-list" aria-label={t('scanInventory.detectedAria')}>
      {tools.map((tool) => <ToolRow key={tool.id} tool={tool} onlyExisting />)}
    </ul>
  );
}

export interface ScanInventoryPanelProps {
  /** 无障碍名称沿用空状态原来的区域名。 */
  ariaLabel: string;
  /** 只用来在一次扫描结束后重读清单；扫描按钮在页面上，这里不放第二枚。 */
  scanBusy: boolean;
  /** 默认跳到设置页「通用」。 */
  onAddDirectory?: () => void;
  /** 接在两个动作后面的其他入口（新手引导、设置等）。 */
  extraActions?: ReactNode;
  /**
   * `reading`：首次读取进行中。同一份清单，只是不给动作、不展开「没找到」的折叠——读完之前
   * 「没找到」还不是结论。默认 `empty` 是读完仍为空的空状态。
   */
  variant?: 'empty' | 'reading';
}

function ToolNameChips({ names }: { names: string[] }) {
  return (
    <ul className="zero-data-paths-grid">
      {names.map((name) => (
        <li className="zero-data-path-chip" key={name}><strong>{name}</strong></li>
      ))}
    </ul>
  );
}

/**
 * 概览「去哪里找」：首次读取面板与读完仍为空的空状态共用这一份（两处不各列一套工具）。
 * 位置由后端的扫描清单给出，这里不写任何目录；读不到清单时退回只列受支持的工具名。
 */
export function ScanInventoryPanel({ ariaLabel, scanBusy, onAddDirectory = openScanSettings, extraActions, variant = 'empty' }: ScanInventoryPanelProps) {
  // 一次扫描结束后重读：刚装好或刚开始用的工具能马上出现在「本机找到」里。
  const [reloadKey, setReloadKey] = useState(0);
  const wasBusy = useRef(scanBusy);
  useEffect(() => {
    if (wasBusy.current && !scanBusy) setReloadKey((key) => key + 1);
    wasBusy.current = scanBusy;
  }, [scanBusy]);
  const inventory = useScanInventory(reloadKey);
  // 清单通常一转眼就到：等得久了才先摆工具名，不闪一下又换掉；到了再淡入接上。
  const ready = inventory.status === 'ready';
  const panel = `zero-data-diagnostics ${ready ? 'tl-arrive' : 'tl-late'}`;

  if (variant === 'reading') {
    const detected = inventory.status === 'ready' ? splitScanInventory(inventory.tools).detected : [];
    return (
      <div key={ready ? 'inventory' : 'names'} className={panel} role="group" aria-label={ariaLabel}>
        <div className="zero-data-diagnostics-head">
          <FolderSearch className="h-4 w-4 text-primary" />
          <span>
            {detected.length > 0
              ? t('scanInventory.readingDetected', { count: detected.length })
              : t('dashboard.reading.lookingFor')}
          </span>
        </div>
        {detected.length > 0 ? <DetectedTools tools={detected} /> : (
          <ToolNameChips names={inventory.status === 'ready' && inventory.tools.length > 0
            ? inventory.tools.map((tool) => tool.name)
            : registeredToolDisplayNames()} />
        )}
      </div>
    );
  }

  const actions = (
    <div className="zero-data-diagnostics-actions">
      <button className="secondary-inline" type="button" onClick={onAddDirectory}>
        <FolderPlus className="h-3.5 w-3.5" />
        {t('scanInventory.addDirectory')}
      </button>
      {extraActions}
    </div>
  );

  if (inventory.status !== 'ready') {
    return (
      <div key="names" className={panel} role="region" aria-label={ariaLabel}>
        <div className="zero-data-diagnostics-head">
          <FolderSearch className="h-4 w-4 text-primary" />
          <span>{t('dashboard.empty.defaultDirs')}</span>
        </div>
        <ToolNameChips names={registeredToolDisplayNames()} />
        <p className="zero-data-diagnostics-tips">{t('dashboard.empty.stillEmpty')}</p>
        {actions}
      </div>
    );
  }

  const { detected, missing } = splitScanInventory(inventory.tools);
  return (
    <div key="inventory" className={panel} role="region" aria-label={ariaLabel}>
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
          <DetectedTools tools={detected} />
          <p className="zero-data-diagnostics-tips">{t('dashboard.empty.stillEmpty')}</p>
        </>
      ) : (
        <p className="zero-data-diagnostics-tips">{t('scanInventory.noneHint')}</p>
      )}
      {missing.length > 0 && (
        <DisclosureDetails
          className="scan-inventory-all"
          summary={(open) => <>
            <DisclosureChevron open={open} leading size={14} />
            {detected.length > 0
              ? t('scanInventory.missingSummary', { count: missing.length })
              : t('scanInventory.allSummary', { count: missing.length })}
          </>}
        >
          <ul className="scan-inventory-list" aria-label={t('scanInventory.missingAria')}>
            {missing.map((tool) => <ToolRow key={tool.id} tool={tool} onlyExisting={false} />)}
          </ul>
        </DisclosureDetails>
      )}
      {actions}
    </div>
  );
}
