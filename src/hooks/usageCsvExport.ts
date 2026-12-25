import { invoke } from '@tauri-apps/api/core';
import type { ShowMessage, UsageDetailsQuery } from '../types';
import { localized, t } from '../i18n';
import { errorMessage } from '../utils/errorText';
import { formatNum } from '../utils/format';

/** 导出 CSV 的唯一入口：设置页与明细页共用。查询、列、文件名与存放位置都由后端决定。 */
export interface UsageCsvFile {
  fileName: string;
  path: string;
  records: number;
}

/** 后端 `cloud_stats/export.rs` 的原因码。 */
const EXPORT_REASONS: Record<string, string> = localized({
  export_session_changed: 'detailsMsg.changed',
  export_pages_inconsistent: 'detailsMsg.invalidPage',
  export_unsupported: 'detailsMsg.unsupported',
});

export async function exportUsageCsv(query: UsageDetailsQuery): Promise<UsageCsvFile> {
  try {
    return await invoke<UsageCsvFile>('export_usage_csv', { query });
  } catch (error) {
    const reason = errorMessage(error);
    throw new Error(EXPORT_REASONS[reason] ?? reason);
  }
}

/** 告诉用户存成了什么文件，并给出「打开所在文件夹」。 */
export function announceUsageCsv(showMessage: ShowMessage, file: UsageCsvFile) {
  showMessage('success', t('export.saved', { count: formatNum(file.records), file: file.fileName }), {
    action: {
      label: t('export.openFolder'),
      run: () => {
        invoke('reveal_exported_file', { path: file.path })
          .catch((error) => showMessage('error', t('export.openFailed', { error: errorMessage(error) })));
      },
    },
  });
}
