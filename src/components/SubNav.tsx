import { useSegmentedIndicator } from '../hooks/useSegmentedIndicator';
import type { Tab } from '../types';
import type { NavPage } from '../utils/usageNavigation';
import { t } from '../i18n';

/** 一级入口之内的几页：账目与接入共用这一条分段，选中的底块滑过去。 */
export function SubNav({ label, pages, active, onTabChange }: {
  label: string;
  pages: readonly NavPage[];
  active: Tab;
  onTabChange: (tab: Tab) => void;
}) {
  const indicatorRef = useSegmentedIndicator<HTMLElement>('[aria-current="page"]');
  return (
    <nav ref={indicatorRef} className="page-subnav tl-seg" data-window-drag-block aria-label={t('shell.subnav', { group: label })}>
      {pages.map((page) => (
        <button
          key={page.tab}
          type="button"
          aria-current={active === page.tab ? 'page' : undefined}
          onClick={() => onTabChange(page.tab)}
        >
          {page.label}
        </button>
      ))}
    </nav>
  );
}
