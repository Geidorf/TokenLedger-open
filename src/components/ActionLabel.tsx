import { LoaderCircle, RefreshCw, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/** 转圈的图标。停下时把这一圈转完，不从半路弹回原位。 */
export function SpinIcon({ icon: Icon = LoaderCircle, busy, className = 'h-4 w-4' }: { icon?: LucideIcon; busy: boolean; className?: string }) {
  const icon = useRef<SVGSVGElement>(null);
  const [turning, setTurning] = useState(busy);
  if (busy && !turning) setTurning(true);

  useEffect(() => {
    if (!turning) return;
    const spin = icon.current?.getAnimations?.()[0];
    const turn = Number(spin?.effect?.getComputedTiming().duration);
    if (busy) {
      // 上一次还在收尾就又忙了：接着转下去。
      spin?.effect?.updateTiming({ iterations: Infinity });
      return;
    }
    if (!spin || !(turn > 0)) {
      setTurning(false);
      return;
    }
    let current = true;
    spin.effect?.updateTiming({ iterations: Math.max(1, Math.ceil(Number(spin.currentTime ?? 0) / turn)) });
    spin.finished.then(() => { if (current) setTurning(false); }, () => undefined);
    return () => { current = false; };
  }, [busy, turning]);

  return <Icon ref={icon} className={turning ? `${className} animate-spin` : className} aria-hidden="true" />;
}

/**
 * 一个图标换成另一个（复制变成对勾、眼睛变成划掉）：两层叠放着交叉淡入淡出，位置和宽度都不动。
 * `to` 不写是忙的转圈，等得久了才换过去。
 */
export function IconSwap({ icon: Icon, to, active, className = 'h-4 w-4' }: { icon: LucideIcon; to?: LucideIcon; active: boolean; className?: string }) {
  // 换回去的途中，正在淡出的仍是刚才那一个。
  const other = useRef(to);
  if (active) other.current = to;
  const Other = other.current;
  return (
    <span className="tl-swap" data-active={active ? (to ? 'set' : 'busy') : undefined} aria-hidden="true">
      <Icon className={className} />
      {Other ? <Other className={className} /> : <SpinIcon busy={active} className={className} />}
    </span>
  );
}

interface ActionLabelProps {
  icon?: LucideIcon;
  /**
   * 此刻要换成的说法，不需要时给假值。`icon` 不写是忙的转圈，写 `null` 是没有图标，
   * 完成、失败时给对应的图标。
   */
  now?: { text: string; icon?: LucideIcon | null } | false | null;
  /** 开关类按钮的文字靠左换，其余居中。 */
  align?: 'start';
  iconClassName?: string;
  children: ReactNode;
}

/**
 * 按钮里的图标与文字。忙、完成、展开后的说法盖在原位，按钮宽度始终由平常的文字决定，
 * 旁边的按钮不会被拉过来推过去；放不下整句时只显示图标，读屏仍读整句。
 */
export function ActionLabel({ icon: Icon, now, align, iconClassName = 'h-4 w-4', children }: ActionLabelProps) {
  const busy = Boolean(now && now.icon === undefined);
  // 刷新按钮转的就是它自己的图标。
  const NowIcon = !now ? null : busy ? (Icon === RefreshCw ? RefreshCw : LoaderCircle) : now.icon;
  return (
    <span className="tl-action" data-now={now ? (busy ? 'busy' : 'set') : undefined} data-align={align}>
      <span className="tl-action-idle" aria-hidden={now ? true : undefined}>
        {Icon && <Icon className={iconClassName} aria-hidden="true" />}
        {children}
      </span>
      {now && (
        <span className="tl-action-now" key={now.text}>
          {NowIcon && <span className="tl-action-icon"><NowIcon className={busy ? `${iconClassName} animate-spin` : iconClassName} aria-hidden="true" /></span>}
          <span className="tl-action-text">{now.text}</span>
        </span>
      )}
    </span>
  );
}
