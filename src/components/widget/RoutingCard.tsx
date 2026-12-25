import type { ReactNode } from 'react';
import { useAwaited } from '../../hooks/useAwaited';
import { RoutingStage, RoutingStageEmpty } from '../../features/gateway/RoutingStage';
import type { RoutingScene } from '../../features/gateway/routingScene';
import { t } from '../../i18n';

/**
 * 「实时路由」板式 364×300：标题行（在途 / 已改道 / 失败）+ 紧凑舞台。
 * 舞台与主窗口路由页是同一个组件和同一套场景，只画真实记录；读不到网关时给空态，不播放示意动画。
 * 设置页预览不读网关（`scene` 为 null），只写这块挂件会显示什么。
 */
export function RoutingCard({ scene, loaded, toolbar }: { scene: RoutingScene | null; loaded: boolean; toolbar?: ReactNode }) {
  const stats = scene?.stats;
  const waiting = Boolean(scene) && !loaded;
  const entry = useAwaited(waiting) ? ' tl-arrive' : '';
  const summary = !scene
    ? t('widget.routing.previewNote')
    : !loaded
      ? t('widget.routing.loading')
      : scene.empty || !stats
        ? ''
        : t('widget.routing.summary', {
          inflight: stats.inflight,
          rerouted: stats.rerouted,
          failed: stats.failed,
        });
  return (
    <div className="wl-card" data-layout="routing">
      <div className="wl-row wl-title">
        <span className="wl-cap">{t('widget.routing.title')}</span>
        <span className={`wl-meta wl-under-toolbar${waiting ? ' tl-late' : entry}`}>{summary}</span>
      </div>
      {toolbar}
      {/* 第一条请求来了、网关停了，图和说明互相替换：换上来的那一个淡入。 */}
      <div key={scene?.empty ? 'empty' : 'stage'} className={`wl-routing${entry}`}>
        {!scene ? (
          <div className="rs-empty is-compact" role="note">
            <b>{t('widget.routing.chain')}</b>
            <span>{t('widget.routing.previewHint')}</span>
          </div>
        ) : !loaded ? null : scene.empty ? (
          <RoutingStageEmpty scene={scene} variant="compact" />
        ) : (
          <RoutingStage scene={scene} variant="compact" />
        )}
      </div>
    </div>
  );
}
