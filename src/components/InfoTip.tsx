import { Info } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { motionTiming } from '../utils/motion';
import { placeCostHelp } from './CostHelpButton';
import '../styles/infoTip.css';

interface InfoTipProps {
  /** 按钮的可访问名称，例如「趋势口径说明」。 */
  label: string;
  children: ReactNode;
  className?: string;
}

/**
 * 报表的 ⓘ 悬停提示（U-102）：解释性文字不再铺在卡片上。按钮可 Tab 聚焦，悬停或聚焦时显示，
 * Escape 收起；提示收起时以 `hidden` 留在 DOM 里，`aria-describedby` 引用隐藏节点照样能算出描述，
 * 读屏聚焦按钮即可读到。
 * 提示按视口定位（fixed），不会被卡片的 overflow 裁掉。
 */
export function InfoTip({ label, children, className }: InfoTipProps) {
  // 焦点/悬停预览和用户主动点开是两件事。单击之前浏览器可能已先触发预览；
  // 只有再次主动点按才收起，不能把首次点击当作关闭。
  const [mode, setMode] = useState<'closed' | 'preview' | 'pressed'>('closed');
  const open = mode !== 'closed';
  // 收起后还在淡出的那一小段也算在场，走完才回到 hidden。不能用 visibility 代替：
  // 它会传给里面的分段，读屏就算不出描述了。
  const [present, setPresent] = useState(false);
  if (open && !present) setPresent(true);
  const touch = useRef(false);
  const [placement, setPlacement] = useState<CSSProperties>();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);
  const tipId = useId();

  const show = useCallback(() => setMode(value => value === 'closed' ? 'preview' : value), []);
  const hide = useCallback(() => setMode('closed'), []);

  useLayoutEffect(() => {
    if (open || !present) return undefined;
    const rest = () => {
      setPresent(false);
      setPlacement(undefined);
    };
    const fade = motionTiming();
    if (!fade) {
      rest();
      return undefined;
    }
    const timer = window.setTimeout(rest, fade.duration);
    return () => window.clearTimeout(timer);
  }, [open, present]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const button = buttonRef.current;
      const tip = tipRef.current;
      if (!button || !tip) return;
      setPlacement(placeCostHelp(
        button.getBoundingClientRect(),
        tip.offsetWidth,
        tip.offsetHeight,
        document.documentElement.clientWidth || window.innerWidth,
        document.documentElement.clientHeight || window.innerHeight,
      ));
    };
    place();
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', hide, true);
    return () => {
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', hide, true);
    };
  }, [open, hide]);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      hide();
    };
    // 触屏浏览器点击非控件时未必触发 blur。
    const handleOutside = (event: PointerEvent) => {
      if (!buttonRef.current?.parentElement?.contains(event.target as Node)) hide();
    };
    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('pointerdown', handleOutside, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('pointerdown', handleOutside, true);
    };
  }, [open, hide]);

  return (
    <span className={`info-tip${className ? ` ${className}` : ''}`}
      onPointerEnter={event => { touch.current = event.pointerType === 'touch'; }}
      onMouseEnter={show}
      // 触摸浏览器常在一次轻触后合成 mouseleave，不能在同一手势里关掉提示。
      onMouseLeave={() => { if (!touch.current) hide(); }}
    >
      <button
        ref={buttonRef}
        type="button"
        className="tl-info-button info-tip-button"
        aria-label={label}
        aria-describedby={tipId}
        onFocus={show}
        onBlur={hide}
        onClick={() => setMode(value => value === 'pressed' ? 'closed' : 'pressed')}
      >
        <Info aria-hidden="true" />
      </button>
      <span
        ref={tipRef}
        id={tipId}
        role="tooltip"
        className="tl-info-bubble info-tip-bubble"
        hidden={!present}
        data-open={open && placement ? 'true' : undefined}
        style={placement}
      >
        {children}
      </span>
    </span>
  );
}
