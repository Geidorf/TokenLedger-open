import type { ReactNode } from 'react';
import { usageSubLabel, type UsageSub } from '../../utils/usageNavigation';
import './usage-page.css';

export interface UsagePageProps {
  sub: UsageSub;
  /** 这一页的时间与设备工具行，排在第一行。 */
  toolbar?: ReactNode;
  overview: ReactNode;
  requests: ReactNode;
  sessions: ReactNode;
  allowances: ReactNode;
  reports?: ReactNode;
}

/**
 * 概览、额度与账目（明细、会话、报告）的外壳。入口在侧栏，账目内的三页由页头分段切换；
 * 页头写着页名，这里的标题只留给读屏。
 */
export function UsagePage({ sub, toolbar, overview, requests, sessions, allowances, reports }: UsagePageProps) {
  const label = usageSubLabel(sub);
  return (
    <div className="usage-page">
      <h1 id="usage-panel-title" className="usage-page-title">{label}</h1>
      <section id="usage-panel" className="usage-panel" aria-labelledby="usage-panel-title" data-sub={sub}>
        {toolbar}
        {sub === 'overview' && overview}
        {sub === 'requests' && requests}
        {sub === 'sessions' && sessions}
        {sub === 'allowances' && allowances}
        {sub === 'reports' && reports}
      </section>
    </div>
  );
}
