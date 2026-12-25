import { t } from '../i18n';
import { formatNum } from './format';

/** 账本文件损坏后的重建结果（契约 local-backup-v1 §6）。 */
export interface DatabaseRepairNotice {
  at: string;
  /** 启动时账本打不开、自动重建；否则是用户在体检里点的修复。 */
  automatic: boolean;
  rowsRecovered: number;
  /** 最多丢失多少行；`null` 表示文件坏到读不出原来有多少行。 */
  rowsUnreadable: number | null;
  damagedCopy: string;
}

/** 概览提示与体检卡片共用的「丢了多少」，未知时绝不说成 0。 */
export function ledgerLossText(rowsUnreadable: number | null): string {
  if (rowsUnreadable === null) return t('ledgerRepair.lossUnknown');
  if (rowsUnreadable === 0) return t('ledgerRepair.lossNone');
  return t('ledgerRepair.lossSome', { rows: formatNum(rowsUnreadable) });
}

let restoreFocusRequested = false;

/** 打开「备份与迁移」所在分区前调用：卡片加载好后滚到「恢复」并聚焦。 */
export function requestBackupRestoreFocus(): void {
  restoreFocusRequested = true;
}

export function consumeBackupRestoreFocus(): boolean {
  const requested = restoreFocusRequested;
  restoreFocusRequested = false;
  return requested;
}
