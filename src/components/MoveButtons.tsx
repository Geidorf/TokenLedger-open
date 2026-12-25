import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';

/** 一列里的上移、下移。挪到头时按着的那一个会变灰，键盘焦点交给另一个，不掉回页面开头。 */
export function MoveButtons({ index, count, up, down, onMove, className, iconClassName }: {
  index: number;
  count: number;
  up: string;
  down: string;
  onMove: (by: -1 | 1) => void;
  className?: string;
  iconClassName?: string;
}) {
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    next.current?.focus({ preventScroll: true });
    next.current = null;
  }, [index]);

  const move = (event: MouseEvent, by: -1 | 1) => {
    const atEnd = index + by === (by < 0 ? 0 : count - 1);
    next.current = event.detail === 0 && atEnd ? (by < 0 ? downRef : upRef).current : null;
    onMove(by);
  };
  return (
    <>
      <button ref={upRef} type="button" className={className} aria-label={up} disabled={index === 0} onClick={(event) => move(event, -1)}><ArrowUp className={iconClassName} /></button>
      <button ref={downRef} type="button" className={className} aria-label={down} disabled={index === count - 1} onClick={(event) => move(event, 1)}><ArrowDown className={iconClassName} /></button>
    </>
  );
}
