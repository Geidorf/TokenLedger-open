import { useRef } from 'react';
import { useExitTransition } from '../hooks/useExitTransition';

function Badge({ count, className }: { count: number; className: string }) {
  const badge = useRef<HTMLSpanElement>(null);
  useExitTransition(badge, true, { pinned: true });
  return <span ref={badge} className={`tl-arrive ${className}`}>{count}</span>;
}

/** 正在生效几项的小徽标：从无到有时淡入，归零时在原处淡掉。 */
export function CountBadge({ count, className }: { count: number; className: string }) {
  return count > 0 ? <Badge count={count} className={className} /> : null;
}
