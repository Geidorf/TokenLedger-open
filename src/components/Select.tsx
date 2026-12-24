import type { ComponentPropsWithRef } from 'react';

/**
 * 全应用唯一的单选下拉（评审 V4）。
 *
 * 用原生 `<select>`：键盘、读屏、触屏与系统弹层都是现成的；外观（高度、圆角、箭头、聚焦环、
 * 深浅色）由 `src/styles/select.css` 的 `.tl-select` 统一。多选与带搜索的筛选仍用
 * `FilterMultiSelect`，它的触发按钮与这里同形。
 *
 * `className` 只用来表达所在版面的尺寸（如设置行里的 `settings-select`），不要再改外观。
 */
export function Select({ className, ...props }: ComponentPropsWithRef<'select'>) {
  return <select {...props} className={className ? `tl-select ${className}` : 'tl-select'} />;
}
