import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.tsx';
// 全局样式表的加载顺序只在 `src/styles/app.css` 里声明一处。
import './styles/app.css';
import { initializeTheme } from './hooks/useTheme';
import { keepFocusThroughLocks } from './utils/keepFocusThroughLocks';

async function bootstrap() {
  // Apply the shared theme before the optional development mock is loaded so
  // the shell never paints with a transient, mismatched palette.
  initializeTheme();
  keepFocusThroughLocks();
  if (import.meta.env.DEV && typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window)) {
    const { installDevMockTauri } = await import('./devMockTauri');
    installDevMockTauri();
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}

void bootstrap();
