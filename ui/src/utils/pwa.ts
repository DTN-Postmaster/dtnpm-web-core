/**
 * PWA Service Worker registration, installation, and network status utilities.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void> | void;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaEnvironment {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  matchMedia?: (query: string) => { matches: boolean };
}

const IOS_INSTALL_DISMISSED_KEY = 'dtn_ios_install_guide_dismissed';

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<(canInstall: boolean) => void>();
const updateListeners = new Set<() => void>();
let waitingWorker: ServiceWorker | null = null;

export function isStandalone(env?: PwaEnvironment): boolean {
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { standalone?: boolean })
      : undefined;
  const standaloneProp = env ? env.standalone : nav?.standalone;
  if (standaloneProp === true) {
    return true;
  }

  const matchMediaFn = env
    ? env.matchMedia
    : typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia.bind(window)
      : undefined;

  if (matchMediaFn) {
    try {
      return matchMediaFn('(display-mode: standalone)').matches;
    } catch {
      return false;
    }
  }

  return false;
}

export function isIosSafari(env?: PwaEnvironment): boolean {
  const ua = env
    ? (env.userAgent ?? '')
    : typeof navigator !== 'undefined'
      ? navigator.userAgent
      : '';
  const platform = env
    ? (env.platform ?? '')
    : typeof navigator !== 'undefined'
      ? navigator.platform
      : '';
  const maxTouchPoints = env
    ? (env.maxTouchPoints ?? 0)
    : typeof navigator !== 'undefined'
      ? navigator.maxTouchPoints || 0
      : 0;

  if (!ua) {
    return false;
  }

  const isIosDevice =
    /iPad|iPhone|iPod/i.test(ua) ||
    (platform === 'MacIntel' && maxTouchPoints > 1);
  if (!isIosDevice) {
    return false;
  }

  const isSafariBrowser =
    /Safari/i.test(ua) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|DuckDuckGo|Chrome|Chromium|Android/i.test(ua);
  if (!isSafariBrowser) {
    return false;
  }

  return !isStandalone(env);
}

export function isIosInstallGuideDismissed(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    return window.localStorage.getItem(IOS_INSTALL_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function dismissIosInstallGuide(): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(IOS_INSTALL_DISMISSED_KEY, 'true');
  } catch {
    // Ignore storage quota or private-mode access errors
  }
}

export function registerServiceWorker() {
  if (typeof window === 'undefined') {
    return;
  }

  // Capture beforeinstallprompt event for Android / Chrome / Edge
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    notifyInstallable(true);
  });

  // Reset when successfully installed
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    notifyInstallable(false);
  });

  if (!('serviceWorker' in navigator)) {
    return;
  }

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        if (!reg) return;
        // Detect if an updated service worker is already waiting
        if (reg.waiting) {
          waitingWorker = reg.waiting;
          notifyUpdateAvailable();
        }

        // Detect when an updated service worker is found
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;

          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              waitingWorker = newWorker;
              notifyUpdateAvailable();
            }
          });
        });
      })
      .catch((err) => {
        console.warn('PWA Service Worker registration failed:', err);
      });
  });
}

export function subscribePwaInstall(callback: (canInstall: boolean) => void): () => void {
  installListeners.add(callback);
  callback(deferredInstallPrompt !== null);
  return () => installListeners.delete(callback);
}

function notifyInstallable(canInstall: boolean) {
  for (const cb of installListeners) {
    cb(canInstall);
  }
}

export async function promptPwaInstall(): Promise<boolean> {
  if (!deferredInstallPrompt) {
    return false;
  }

  deferredInstallPrompt.prompt();
  const choice = await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  notifyInstallable(false);
  return choice?.outcome === 'accepted';
}

export function subscribePwaUpdate(callback: () => void): () => void {
  updateListeners.add(callback);
  if (waitingWorker) {
    callback();
  }
  return () => updateListeners.delete(callback);
}

function notifyUpdateAvailable() {
  for (const cb of updateListeners) {
    cb();
  }
}

export function applyPwaUpdate() {
  if (typeof window === 'undefined') {
    return;
  }

  const worker = waitingWorker;
  waitingWorker = null;

  if (worker && 'serviceWorker' in navigator) {
    let reloaded = false;
    let fallbackTimer: number | null = null;
    const reloadOnce = () => {
      if (reloaded) return;
      reloaded = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
      }
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', reloadOnce, { once: true });
    // Fallback in case controllerchange does not fire promptly
    fallbackTimer = window.setTimeout(reloadOnce, 1500);
    worker.postMessage({ type: 'SKIP_WAITING' });
    return;
  }

  window.location.reload();
}

export function subscribeNetworkStatus(callback: (online: boolean) => void): () => void {
  const handleOnline = () => callback(true);
  const handleOffline = () => callback(false);

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  callback(navigator.onLine);

  return () => {
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
  };
}
