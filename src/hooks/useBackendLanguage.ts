import { useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLang } from '../i18n';
import { reportError } from '../utils/reportError';

/**
 * 把界面语言告诉后端：托盘、系统通知、报错与操作结果的文字由后端写（`src-tauri/src/language.rs`），
 * 后端记下来，下次启动时界面还没打开也用这个语言。只由主窗口调用。
 */
export function useBackendLanguage(): void {
  const language = useLang();
  useEffect(() => {
    // 失败不打扰用户：后端继续用原来的语言，下次启动再同步。
    invoke('set_ui_language', { language }).catch((cause) => reportError(cause, 'ui-language'));
  }, [language]);
}
