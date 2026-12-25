import { Check, LoaderCircle, RefreshCw, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * 转圈的图标。停下时把这一圈转完，不从半路弹回原位。按下按钮马上转；不是这个按钮引起的忙
 * （换了时间段、后台重读）传 `late`，等得久了才转，一闪就完的不转。
 */
export function SpinIcon({ icon: Icon = LoaderCircle, busy, late = false, className = 'h-4 w-4' }: { icon?: LucideIcon; busy: boolean; late?: boolean; className?: string }) {
  const icon = useRef<SVGSVGElement>(null);
  const [turning, setTurning] = useState<'now' | 'late' | null>(null);
  if (busy && !turning) setTurning(late ? 'late' : 'now');

  useEffect(() => {
    if (!turning) return;
    const spin = icon.current?.getAnimations?.()[0];
    const timing = spin?.effect?.getComputedTiming();
    const turn = Number(timing?.duration);
    if (busy) {
      // 上一次还在收尾就又忙了：接着转下去。
      spin?.effect?.updateTiming({ iterations: Infinity });
      return;
    }
    const turned = Number(spin?.currentTime ?? 0) - Number(timing?.delay ?? 0);
    if (!spin || !(turn > 0) || turned < 0) {
      setTurning(null);
      return;
    }
    let current = true;
    spin.effect?.updateTiming({ iterations: Math.max(1, Math.ceil(turned / turn)) });
    spin.finished.then(() => { if (current) setTurning(null); }, () => undefined);
    return () => { current = false; };
  }, [busy, turning]);

  return <Icon ref={icon} className={turning ? `${className} animate-spin` : className} data-late={turning === 'late' || undefined} aria-hidden="true" />;
}

/** 换上去的说法是一次操作的结果：成了用绿，没成用红。颜色写在图标与文字自己身上，悬停与按下盖不掉。 */
type Outcome = 'success' | 'danger';

/**
 * 一个图标换成另一个（复制变成对勾、眼睛变成划掉）：两层叠放着交叉淡入淡出，位置和宽度都不动。
 * `to` 不写是忙的转圈，等得久了才换过去。
 */
export function IconSwap({ icon: Icon, to, active, tone, className = 'h-4 w-4' }: { icon: LucideIcon; to?: LucideIcon; active: boolean; tone?: Outcome; className?: string }) {
  // 换回去的途中，正在淡出的仍是刚才那一个。
  const other = useRef({ to, tone });
  if (active) other.current = { to, tone };
  const { to: Other } = other.current;
  return (
    <span className="tl-swap" data-active={active ? (to ? 'set' : 'busy') : undefined} data-tone={other.current.tone} aria-hidden="true">
      <Icon className={className} />
      {Other ? <Other className={`tl-swap-to ${className}`} /> : <SpinIcon busy={active} className={className} />}
    </span>
  );
}

/** 选中的勾：选上时在原地长出来，取消时原地淡掉。没选上也占着位置，旁边的字不动。 */
export function Tick({ on, className = 'h-3.5 w-3.5', strokeWidth }: { on: boolean; className?: string; strokeWidth?: number }) {
  return <Check className={`tl-tick ${className}`} data-on={on || undefined} strokeWidth={strokeWidth} aria-hidden="true" />;
}

interface ActionLabelProps {
  icon?: LucideIcon;
  /**
   * 此刻要换成的说法，不需要时给假值。`icon` 不写是忙的转圈，写 `null` 是没有图标，
   * 完成、失败时给对应的图标与 `tone`。忙着但旁边已经有东西在动的，写 `icon: null` 与 `busy`。
   */
  now?: { text: string; icon?: LucideIcon | null; tone?: Outcome; busy?: boolean } | false | null;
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
  const busy = Boolean(now && (now.busy ?? now.icon === undefined));
  // 刷新按钮转的就是它自己的图标。
  const NowIcon = !now || now.icon === null ? null : busy ? (Icon === RefreshCw ? RefreshCw : LoaderCircle) : now.icon;
  return (
    <span className="tl-action" data-now={now ? (busy ? 'busy' : 'set') : undefined} data-align={align}>
      <span className="tl-action-idle" aria-hidden={now ? true : undefined}>
        {Icon && <Icon className={iconClassName} aria-hidden="true" />}
        {children}
      </span>
      {now && (
        <span className="tl-action-now" data-tone={now.tone} key={now.text}>
          {NowIcon && <span className="tl-action-icon"><NowIcon className={busy ? `${iconClassName} animate-spin` : iconClassName} aria-hidden="true" /></span>}
          <span className="tl-action-text">{now.text}</span>
        </span>
      )}
    </span>
  );
}
