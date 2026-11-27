import type { CSSProperties } from 'react';
import { brandIconSvg, resolveBrandIconKey } from './brandIcons';

export type { BrandIconId } from './brandIcons';
export { CUSTOM_BRAND_SVGS, resolveBrandIconKey } from './brandIcons';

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

export function BrandIcon({ name, color, size = 18, className = '' }: BrandIconProps) {
  const svg = brandIconSvg(resolveBrandIconKey(name));
  const style: CSSProperties = {
    width: size,
    height: size,
    '--tl-brand-accent': color || 'var(--color-primary)',
  } as CSSProperties;

  if (svg) {
    return (
      <span
        className={`tl-brand-badge ${className}`.trim()}
        style={style}
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: svg }}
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

export default BrandIcon;
