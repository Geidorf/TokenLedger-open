import { useEffect, useState } from 'react';

export type QuotaSourceReadTarget = 'claude' | 'antigravity';

export interface UseQuotaSourceReadProps {
  /** 上层正在保存设置时，读取入口一律锁住。 */
  settingsBusy: boolean;
  onReadClaude: () => void;
  onReadAntigravity: () => void;
}

/**
 * 本地来源「立即读取」这一摊。Claude 与 Antigravity 共用同一个在途标记，
 * 所以它不能塞进任一来源自己的 hook 里；设置不再忙碌时在途标记自动释放。
 */
export function useQuotaSourceRead({ settingsBusy, onReadClaude, onReadAntigravity }: UseQuotaSourceReadProps) {
  const [activeQuotaRead, setActiveQuotaRead] = useState<QuotaSourceReadTarget | null>(null);

  useEffect(() => {
    if (!settingsBusy) setActiveQuotaRead(null);
  }, [settingsBusy]);

  const read = (provider: QuotaSourceReadTarget) => {
    if (settingsBusy) return;
    setActiveQuotaRead(provider);
    if (provider === 'claude') onReadClaude();
    else onReadAntigravity();
  };

  return {
    /** 正在读取的来源；null 表示空闲。 */
    active: activeQuotaRead,
    /** 某个来源的读取按钮是否在途。 */
    busyFor: (provider: QuotaSourceReadTarget) => activeQuotaRead === provider && settingsBusy,
    read,
  };
}
