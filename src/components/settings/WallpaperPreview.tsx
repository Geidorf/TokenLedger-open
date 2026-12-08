import { useEffect, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { LiveWallpaperView } from '../LiveWallpaperView';

export interface WallpaperPreviewImage {
  dataUrl: string;
  width: number;
  height: number;
  screenWidth: number;
  screenHeight: number;
}

const WALLPAPER_PREVIEW_DEBOUNCE_MS = 400;
const FALLBACK_SCREEN = { width: 1440, height: 900 };

function primaryScreenSize(): { width: number; height: number } {
  const width = typeof window === 'undefined' ? 0 : window.screen?.width ?? 0;
  const height = typeof window === 'undefined' ? 0 : window.screen?.height ?? 0;
  return width >= 640 && height >= 400 ? { width, height } : FALLBACK_SCREEN;
}

/** True once the element has been on screen; the settings sections stay mounted while hidden. */
function useSeen(ref: React.RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (seen || !ref.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, seen]);
  return seen;
}

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

export interface WallpaperPreviewProps {
  dynamic: boolean;
  /** Changes whenever a setting that affects the rendered wallpaper changes. */
  refreshKey: string;
}

export function WallpaperPreview({ dynamic, refreshKey }: WallpaperPreviewProps) {
  const t = useT();
  const frameRef = useRef<HTMLDivElement>(null);
  const seen = useSeen(frameRef);
  const frameWidth = useWidth(frameRef);
  const [image, setImage] = useState<WallpaperPreviewImage | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [statsVersion, setStatsVersion] = useState(0);

  useEffect(() => {
    if (dynamic) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen('stats-updated', () => setStatsVersion((version) => version + 1))
      .then((stop) => { if (disposed) stop(); else unlisten = stop; })
      .catch(() => undefined);
    return () => { disposed = true; unlisten?.(); };
  }, [dynamic]);

  useEffect(() => {
    if (dynamic || !seen) return;
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      invoke<WallpaperPreviewImage>('preview_wallpaper')
        .then((next) => { if (!cancelled) { setImage(next); setFailed(false); } })
        .catch(() => { if (!cancelled) setFailed(true); })
        .finally(() => { if (!cancelled) setLoading(false); });
    }, WALLPAPER_PREVIEW_DEBOUNCE_MS);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [dynamic, seen, refreshKey, statsVersion]);

  const screen = dynamic
    ? primaryScreenSize()
    : image ? { width: image.screenWidth, height: image.screenHeight } : FALLBACK_SCREEN;
  const mode = t(dynamic ? 'wall.style.dynamic' : 'wall.style.static');
  const state = dynamic
    ? t('wall.preview.dynamicNote')
    : failed ? t('wall.preview.failed') : loading ? t('wall.preview.loading') : null;
  const status = [
    t('wall.preview.notApplied'),
    mode,
    `${screen.width}×${screen.height}`,
    state,
  ].filter(Boolean).join(' · ');
  const scale = (frameWidth > 0 ? frameWidth : 480) / screen.width;

  return (
    <figure className="wallpaper-preview">
      <div
        ref={frameRef}
        className="wallpaper-preview-frame"
        style={{ aspectRatio: `${screen.width} / ${screen.height}` }}
        aria-busy={loading || undefined}
      >
        {dynamic ? (
          seen && (
            <div
              className="wallpaper-preview-stage"
              role="region"
              aria-label={t('wall.preview.aria')}
              style={{ width: screen.width, height: screen.height, transform: `scale(${scale})` }}
            >
              <LiveWallpaperView preview />
            </div>
          )
        ) : image ? (
          <img src={image.dataUrl} alt={t('wall.preview.staticAria')} width={image.width} height={image.height} />
        ) : null}
      </div>
      <figcaption aria-live="polite">{status}</figcaption>
    </figure>
  );
}

export default WallpaperPreview;
