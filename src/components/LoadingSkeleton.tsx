// LoadingSkeleton is the placeholder block set the dashboard shows while
// the first get_cached_stats() round-trip is in flight. We keep the
// silhouette matching the metric-card / panel / heatmap layout of the
// real dashboard well enough to feel "loading" instead of "blank".
//
//   - <LoadingSkeleton className="h-64" />  : a single panel-sized block
//     used by the dashboard and logs tabs while they wait for data.
//
// Animations are CSS-only via the `skeleton-pulse` class in
// index.css. Data-loading orchestration lives in App.tsx; this file
// stays presentation-only.

interface LoadingSkeletonProps {
  className?: string;
}

export function LoadingSkeleton({ className = 'h-64' }: LoadingSkeletonProps) {
  return (
    <div className={`panel skeleton-panel ${className}`} aria-busy="true" aria-live="polite">
      <div className="panel-title skeleton-line skeleton-line-title skeleton-pulse" />
      <div className="skeleton-block chart-fill skeleton-pulse" />
    </div>
  );
}
