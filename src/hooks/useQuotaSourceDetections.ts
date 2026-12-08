import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import type { QuotaSourceDetection } from '../types';
import { parseQuotaSourceDetections } from '../utils/quotaSourceView';

/**
 * 本机是否安装了各额度来源。检测失败只意味着不置灰开关，不影响读取，所以不对外
 * 暴露错误态。三个来源卡共用同一份结果，读取时用 `installedById` 取单项。
 */
export function useQuotaSourceDetections() {
  const [sourceDetections, setSourceDetections] = useState<Map<string, QuotaSourceDetection>>(() => new Map());

  useEffect(() => {
    let active = true;
    invoke<unknown>('detect_quota_sources')
      .then((value) => {
        if (active) setSourceDetections(parseQuotaSourceDetections(value));
      })
      .catch(() => {
        // 检测失败只意味着不置灰开关，不影响读取。
      });
    return () => {
      active = false;
    };
  }, []);

  return {
    /** 原始检测结果，按 providerId 索引。 */
    detections: sourceDetections,
    /** 未知结果返回 null，UI 因此不会置灰开关。 */
    installedById: (providerId: string) => sourceDetections.get(providerId)?.installed ?? null,
  };
}
