import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.DEV) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {});
  } else {
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      try {
        const key = 'presenzaqr_sw_reload_ts';
        const last = Number(window.sessionStorage.getItem(key) || '0');
        if (Date.now() - last < 15000) return;
        window.sessionStorage.setItem(key, String(Date.now()));
      } catch {
        // ignore storage errors
      }
      window.location.reload();
    });
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', () => {
    try {
      const key = 'presenzaqr_preload_reload_ts';
      const last = Number(window.sessionStorage.getItem(key) || '0');
      if (Date.now() - last < 15000) return;
      window.sessionStorage.setItem(key, String(Date.now()));
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  });
}

createRoot(document.getElementById('root')!).render(<App />);
