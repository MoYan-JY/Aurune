// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { createWebBridge } from '@meloharbor/web-bridge';
import { createAndroidBridge, isCapacitorAndroidRuntime } from '@meloharbor/android-bridge';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

let deferredPwaPrompt: BeforeInstallPromptEvent | null = null;
let pwaUpdateRegistration: ServiceWorkerRegistration | null = null;
const pwaListeners = new Set<() => void>();

function notifyPwaListeners(): void {
  for (const fn of pwaListeners) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
}

export function subscribePwaState(listener: () => void): () => void {
  pwaListeners.add(listener);
  return () => {
    pwaListeners.delete(listener);
  };
}

export function canInstallPwa(): boolean {
  return deferredPwaPrompt !== null;
}

export function hasPwaUpdateReady(): boolean {
  return Boolean(pwaUpdateRegistration?.waiting);
}

export async function triggerPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPwaPrompt) return 'unavailable';
  const promptEvt = deferredPwaPrompt;
  deferredPwaPrompt = null;
  notifyPwaListeners();
  await promptEvt.prompt();
  const choice = await promptEvt.userChoice;
  return choice.outcome;
}

export function applyPwaUpdate(): void {
  const waiting = pwaUpdateRegistration?.waiting;
  if (waiting) {
    waiting.postMessage({ type: 'SKIP_WAITING' });
  } else if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

function registerWebServiceWorker(): void {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return;
  }
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        pwaUpdateRegistration = reg;
        if (reg.waiting) notifyPwaListeners();
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) {
              notifyPwaListeners();
            }
          });
        });
      })
      .catch(() => undefined);

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
  });
}

/**
 * 0ms Synchronous Runtime Bridge Initializer:
 * Priority order:
 * 1. Capacitor Android (`window.Capacitor.isNativePlatform() && getPlatform() === 'android'`) -> `AndroidBridge`
 * 2. Electron Desktop (`window.meloharbor` pre-injected by preload.cjs) -> zero-cost no-op
 * 3. Public Web / PWA -> `WebBridge` (IndexedDB + FSA/OPFS + WebAudio + Document PiP)
 */
export function initBridge(): 'android' | 'electron' | 'web' {
  if (typeof window === 'undefined') return 'web';

  // 1. Capacitor Android native shell
  if (!window.meloharbor && isCapacitorAndroidRuntime()) {
    const androidBridge = createAndroidBridge();
    window.meloharbor = androidBridge;
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.runtime = 'android';
    }
    return 'android';
  }

  // 2. Electron Desktop preload already provided window.meloharbor -> preserve 100% untouched!
  if (window.meloharbor) {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.runtime = 'electron';
    }
    return 'electron';
  }

  // 3. Public Web / PWA fallback
  let savedGateway: string | null = null;
  try {
    savedGateway = window.localStorage.getItem('aurune_web_gateway_url');
  } catch {
    savedGateway = null;
  }

  const bridge = createWebBridge({
    gatewayBaseUrl: savedGateway,
  });
  window.meloharbor = bridge;
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.runtime = 'web';
  }

  // Capture PWA beforeinstallprompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e as BeforeInstallPromptEvent;
    notifyPwaListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPwaPrompt = null;
    notifyPwaListeners();
  });

  registerWebServiceWorker();

  return 'web';
}
