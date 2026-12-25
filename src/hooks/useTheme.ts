import { useCallback, useSyncExternalStore } from 'react';
import type { EffectiveTheme, ThemeMode } from '../types';
import { reportError } from '../utils/reportError';

const STORAGE_KEY = 'tokenledger:theme';

interface ThemeSnapshot {
  mode: ThemeMode;
  effective: EffectiveTheme;
}

const subscribers = new Set<() => void>();
let mediaQuery: MediaQueryList | null = null;
let browserListenersInstalled = false;

function readStoredMode(): ThemeMode {
  if (typeof window === 'undefined') return 'auto';
  const value = window.localStorage.getItem(STORAGE_KEY);
  return value === 'light' || value === 'dark' || value === 'auto' ? value : 'auto';
}

function systemPrefersLight(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: light)').matches;
}

export function resolveEffectiveTheme(mode: ThemeMode, prefersLight: boolean): EffectiveTheme {
  return mode === 'auto' ? (prefersLight ? 'light' : 'dark') : mode;
}

export function nextThemeMode(mode: ThemeMode): ThemeMode {
  return mode === 'auto' ? 'light' : mode === 'light' ? 'dark' : 'auto';
}

let snapshot: ThemeSnapshot = {
  mode: readStoredMode(),
  effective: resolveEffectiveTheme(readStoredMode(), systemPrefersLight()),
};

/**
 * 换主题是整张画面一起换。控件平时的颜色过渡会让它们比页面慢几拍，深色底上先留着浅色
 * 主题的字和按钮，所以这一次刚起步的颜色过渡直接到终点；别处正在走的动效不碰。
 */
export function applyDocumentTheme(theme: EffectiveTheme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const switching = root.hasAttribute('data-theme') && root.getAttribute('data-theme') !== theme;
  const running = switching ? new Set(document.getAnimations?.()) : null;
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
  if (!running) return;
  // getAnimations() 会先按新主题算完样式。
  for (const animation of document.getAnimations?.() ?? []) {
    if (!running.has(animation) && 'transitionProperty' in animation) animation.finish();
  }
}

function syncNativeWindowTheme(theme: EffectiveTheme) {
  if (typeof window === 'undefined') return;
  const internals = (window as Window & {
    __TAURI_INTERNALS__?: {
      metadata?: {
        currentWindow?: {
          label?: string;
        };
      };
    };
  }).__TAURI_INTERNALS__;
  // Browser fixtures and partially bootstrapped WebViews can expose the
  // marker without the metadata required by getCurrentWindow(). Treat that
  // as a non-native surface and keep theme changes warning-free.
  if (!internals?.metadata?.currentWindow?.label) return;
  void import('@tauri-apps/api/window')
    .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(theme))
    .catch((error: unknown) => { reportError(error, 'native-window-theme'); });
}

function publish(next: ThemeSnapshot, persist: boolean) {
  const changed = next.mode !== snapshot.mode || next.effective !== snapshot.effective;
  snapshot = next;
  // 挂件窗口有自己的主题设置，由 index.html 与 WidgetView 决定，主窗口的选择不落到它上面。
  if (typeof document !== 'undefined' && !document.documentElement.hasAttribute('data-widget-window')) applyDocumentTheme(next.effective);

  if (persist && typeof window !== 'undefined') {
    try {
      if (next.mode === 'auto') window.localStorage.removeItem(STORAGE_KEY);
      else window.localStorage.setItem(STORAGE_KEY, next.mode);
    } catch {
      // A restricted WebView can reject storage while the visual theme still works.
    }
  }

  syncNativeWindowTheme(next.effective);
  if (changed) subscribers.forEach((notify) => notify());
}

function installBrowserListeners() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function' || browserListenersInstalled) return;
  browserListenersInstalled = true;
  mediaQuery = window.matchMedia('(prefers-color-scheme: light)');
  mediaQuery?.addEventListener?.('change', (event) => {
    if (snapshot.mode !== 'auto') return;
    publish({ mode: 'auto', effective: resolveEffectiveTheme('auto', event.matches) }, false);
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    const mode = readStoredMode();
    publish({ mode, effective: resolveEffectiveTheme(mode, systemPrefersLight()) }, false);
  });
}

export function initializeTheme() {
  installBrowserListeners();
  const mode = readStoredMode();
  publish({ mode, effective: resolveEffectiveTheme(mode, systemPrefersLight()) }, false);
}

function subscribe(notify: () => void) {
  installBrowserListeners();
  subscribers.add(notify);
  return () => subscribers.delete(notify);
}

function getSnapshot() {
  return snapshot;
}

const SERVER_SNAPSHOT: ThemeSnapshot = { mode: 'auto', effective: 'dark' };

function getServerSnapshot() {
  return SERVER_SNAPSHOT;
}

function setThemeMode(mode: ThemeMode) {
  publish({ mode, effective: resolveEffectiveTheme(mode, systemPrefersLight()) }, true);
}

export function useTheme() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const set = useCallback((mode: ThemeMode) => setThemeMode(mode), []);
  const cycle = useCallback(() => setThemeMode(nextThemeMode(getSnapshot().mode)), []);
  return { ...current, set, cycle };
}
