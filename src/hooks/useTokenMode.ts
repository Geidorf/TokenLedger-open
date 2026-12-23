import { useCallback, useState } from 'react';

const STORAGE_KEY = 'show_total_tokens';

/** 看板显示「有效 Token」还是「总 Token」：只影响本窗口的显示，记在 localStorage。 */
export function useTokenMode() {
  const [showTotalTokens, setShowTotalTokens] = useState(() => localStorage.getItem(STORAGE_KEY) === 'true');
  const toggleTokenMode = useCallback(() => {
    setShowTotalTokens((previous) => {
      const next = !previous;
      localStorage.setItem(STORAGE_KEY, String(next));
      return next;
    });
  }, []);
  return { showTotalTokens, toggleTokenMode };
}
