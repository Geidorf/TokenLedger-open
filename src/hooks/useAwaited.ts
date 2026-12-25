import { useState } from 'react';

/**
 * 这次打开以来等过一回，现在等到了。等来的内容带上 `tl-arrive` 淡入一次，接住刚才的空位；
 * 打开时就已经在的内容跟着页面一起出现，不再单独动一次。
 */
export function useAwaited(waiting: boolean): boolean {
  const [waited, setWaited] = useState(waiting);
  if (waiting && !waited) setWaited(true);
  return waited && !waiting;
}
