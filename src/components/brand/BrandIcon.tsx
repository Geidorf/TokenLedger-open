import { useId, useMemo, type CSSProperties } from 'react';
import { Globe2, Network } from 'lucide-react';
import { brandIconHtml, fallbackProviderIconKind, resolveBrandIconKey } from './brandIcons';

/**
 * 品牌徽标（`tl-brand-badge` 外观）：按来源原始名解析图标，找不到时显示首字母。
 *
 * 「名字 → 图标」的解析与 SVG 资产表都在 `./brandIcons.ts`，与网关页使用的 `mw-brand`
 * 版本共用同一份数据；本组件只决定这一种外观的 DOM 与回退样式。
 */
export interface BrandIconProps {
  name?: string | null;
  color?: string;
  size?: number;
  className?: string;
}

/**
 * 渐变靠文档里的编号引用。同一个图标画了几处、头一处又藏着（窄屏版式）时，后面的都会引到藏着的那份而画不出来，
 * 所以每一处用自己的编号；没有渐变的图标原样返回。
 */
function ownGradients(html: { __html: string } | undefined, scope: string) {
  if (!html?.__html.includes('url(#')) return html;
  return { __html: html.__html.replace(/(\bid="|url\(#)/gu, `$1${scope}`) };
}

export function BrandIcon({ name, color, size = 18, className = '' }: BrandIconProps) {
  const scope = useId().replace(/[^\w-]/gu, '');
  const source = brandIconHtml(resolveBrandIconKey(name));
  const html = useMemo(() => ownGradients(source, scope), [source, scope]);
  const style: CSSProperties = {
    width: size,
    height: size,
    '--tl-brand-accent': color || 'var(--color-primary)',
  } as CSSProperties;

  if (html) {
    return (
      <span
        className={`tl-brand-badge ${className}`.trim()}
        style={style}
        aria-hidden="true"
        dangerouslySetInnerHTML={html}
      />
    );
  }

  const initial = (name || '?').trim().replace(/^[^a-zA-Z0-9\u4e00-\u9fff]+/, '').slice(0, 1).toUpperCase() || '?';
  return (
    <span
      className={`tl-brand-badge is-fallback ${className}`.trim()}
      style={{
        ...style,
        fontSize: Math.max(9, Math.round(size * 0.52)),
      }}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}

/**
 * 额度来源没有品牌徽标时的兜底图标：`外网` 用地球，其余用网络。
 *
 * 「kind → 图标组件」的映射只此一处；`brandIcons.fallbackProviderIconKind` 只给出语义，
 * 不 import React（`utils` 与纯数据层不得依赖 React）。
 */
export function ProviderFallbackIcon({ name, size = 18 }: { name?: string | null; size?: number }) {
  const Icon = fallbackProviderIconKind(name) === 'globe' ? Globe2 : Network;
  return <Icon size={size} strokeWidth={1.7} aria-hidden="true" />;
}
