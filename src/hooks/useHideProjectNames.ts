import { useCallback, useEffect, useState } from 'react';
import { HIDE_PROJECT_NAMES_KEY, readHideProjectNames, writeHideProjectNames } from '../utils/projectNamePrivacy';

/**
 * 「隐藏项目名」的 React 状态：读写本机浏览器存储，并跟随其它标签页的 storage 事件。
 *
 * 存储键与读写函数留在 `src/utils/projectNamePrivacy.ts`（纯逻辑，无 React）；
 * hook 在这里，`src/utils` 因此不再直接依赖 React（架构门禁 `react-in-utils`）。
 */
export function useHideProjectNames(): { hidden: boolean; setHidden: (hidden: boolean) => void } {
  const [hidden, setHiddenState] = useState(readHideProjectNames);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === HIDE_PROJECT_NAMES_KEY) setHiddenState(readHideProjectNames());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const setHidden = useCallback((value: boolean) => {
    writeHideProjectNames(value);
    setHiddenState(value);
  }, []);
  return { hidden, setHidden };
}
