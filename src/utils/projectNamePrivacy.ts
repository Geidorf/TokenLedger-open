/** 只存在这台电脑的浏览器存储里，不进项目索引，也不进 AppSettings。 */
export const HIDE_PROJECT_NAMES_KEY = 'tokenledger.hideProjectNames';

export function readHideProjectNames(): boolean {
  try {
    return window.localStorage.getItem(HIDE_PROJECT_NAMES_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeHideProjectNames(hidden: boolean): void {
  try {
    if (hidden) window.localStorage.setItem(HIDE_PROJECT_NAMES_KEY, '1');
    else window.localStorage.removeItem(HIDE_PROJECT_NAMES_KEY);
  } catch {
    /* 显示偏好写不进去时，本次会话仍用内存里的值。 */
  }
}
