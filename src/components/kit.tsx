// 共享 UI 基础件：品牌图标、分组图标、分段选择。
//
// 它原先放在 `src/prototypes/prototypeKit.tsx`，于是生产代码一边依赖「原型目录」一边被架构门禁
// 判为跨层依赖；现在归属 `src/components/`，方向变成 原型 → 组件，与其它生产页一致。
// 品牌图标资产在 `src/assets/brand/icons/`。
//
// 原先还有条形/排行/热力图（`CHART_COLORS` / `StackSeries` / `StackedBars` / `RankRow` /
// `RankList` / `HourHeatmap`）：它们只被 `src/prototypes/` 里的设计验证页使用，验证页删除后
// 全仓库零引用（`npm run check:exports` 一直为此报 4 条），已整段删除。

import { Route } from 'lucide-react';
import { useSegmentedIndicator } from '../hooks/useSegmentedIndicator';
import { brandIconSvg, type BrandIconId } from './brand/brandIcons';

export type { BrandIconId } from './brand/brandIcons';

/**
 * 品牌图标（`mw-brand` 外观）：网关页与设计验证页使用。
 *
 * SVG 资产与「名字 → 图标」解析在 `./brand/brandIcons.ts`，与明细表使用的
 * `tl-brand-badge` 版本（`./brand/BrandIcon.tsx`）共用同一份数据。
 */
export function BrandIcon({ id, fallback, size = 20 }: { id?: BrandIconId | null; fallback?: string; size?: number }) {
  const svg = brandIconSvg(id);
  if (!svg) {
    return <span className="mw-brand is-fallback" style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }} aria-hidden="true">{fallback ?? '?'}</span>;
  }
  return <span className="mw-brand" style={{ width: size, height: size }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function GroupIcon({ size = 20 }: { size?: number }) {
  return <span className="mw-brand is-group" style={{ width: size, height: size }} aria-hidden="true"><Route style={{ width: size * 0.62, height: size * 0.62 }} /></span>;
}

export function Seg<T extends string>({ value, options, onChange, label, size = 'md' }: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
  size?: 'sm' | 'md';
}) {
  const indicatorRef = useSegmentedIndicator<HTMLDivElement>();
  return (
    <div ref={indicatorRef} className={`mw-seg tl-seg ${size === 'sm' ? 'is-sm' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.id} type="button" role="radio" aria-checked={value === option.id} className={value === option.id ? 'is-on' : ''} onClick={() => onChange(option.id)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}
