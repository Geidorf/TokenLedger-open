import { useEffect, useState } from 'react';

/**
 * 「现在」的 epoch 毫秒，按 `ms` 间隔（缺省 60 秒）刷新，用于「N 分钟后重置」
 * 这类相对时间文案。此前额度速览、额度面板、挂件各自写一份 setInterval。
 *
 * 语义：
 * - 挂载时立刻取一次真实时间，之后每 `ms` 毫秒取一次；
 * - 页面不可见（`document.visibilityState === 'hidden'`）时停表，后台标签页不再
 *   每 60 秒唤醒一次渲染；
 * - 恢复可见时立即对齐到当前时间，再按间隔继续——不补齐「错过」的 tick，也
 *   不拿停表期间的旧值继续显示倒计时；
 * - `ms` 变化时重新计时；卸载时清表并移除监听。
 */
export function useNowTick(ms = 60_000): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const start = () => {
      stop();
      setNow(Date.now());
      timer = window.setInterval(() => setNow(Date.now()), ms);
    };
    const sync = () => {
      if (document.visibilityState === 'hidden') stop();
      else start();
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', sync);
    };
  }, [ms]);

  return now;
}
