import { useEffect, useState } from 'react';
import type { LocalQuotaProviderId } from '../utils/quotaProviders';

export interface UseQuotaSourceReadProps {
  /** 上层正在保存设置时，读取入口一律锁住。 */
  settingsBusy: boolean;
  onRead: (providerId: LocalQuotaProviderId) => void;
}

/**
 * 本地来源「立即读取」这一摊。各来源共用同一个在途标记，所以它不能塞进任一来源自己的
 * 组件里；设置不再忙碌时在途标记自动释放。
 */
export function useQuotaSourceRead({ settingsBusy, onRead }: UseQuotaSourceReadProps) {
  const [activeQuotaRead, setActiveQuotaRead] = useState<LocalQuotaProviderId | null>(null);

  useEffect(() => {
    if (!settingsBusy) setActiveQuotaRead(null);
  }, [settingsBusy]);

  const read = (providerId: LocalQuotaProviderId) => {
    if (settingsBusy) return;
    setActiveQuotaRead(providerId);
    onRead(providerId);
  };

  return {
    /** 正在读取的来源；null 表示空闲。 */
    active: activeQuotaRead,
    /** 某个来源的读取按钮是否在途。 */
    busyFor: (providerId: LocalQuotaProviderId) => activeQuotaRead === providerId && settingsBusy,
    read,
  };
}
