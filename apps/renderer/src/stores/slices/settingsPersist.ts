// SPDX-License-Identifier: GPL-3.0-only

import type { AppSettings } from '@meloharbor/shared';
import { playerRuntime as rt } from './runtime';

export function flushPendingVisualPersist(setSettings: (updated: AppSettings) => void): void {
  if (rt.visualPersistTimer) {
    clearTimeout(rt.visualPersistTimer);
    rt.visualPersistTimer = null;
  }
  const payload = rt.pendingVisualPersist;
  const seq = rt.pendingVisualSeq;
  const resolvers = rt.visualPersistResolvers;
  rt.pendingVisualPersist = null;
  rt.visualPersistResolvers = [];
  if (!payload) {
    resolvers.forEach((r) => r());
    return;
  }
  void window.meloharbor
    .updateSettings({ visual: payload })
    .then((updated) => {
      if (seq === rt.visualUpdateSeq) {
        setSettings(updated);
      }
    })
    .catch(() => {
      // ignore transient write errors; next update will persist latest state
    })
    .finally(() => {
      resolvers.forEach((r) => r());
    });
}

export function flushPendingAudioPersist(setSettings: (updated: AppSettings) => void): void {
  if (rt.audioPersistTimer) {
    clearTimeout(rt.audioPersistTimer);
    rt.audioPersistTimer = null;
  }
  const payload = rt.pendingAudioPersist;
  const seq = rt.pendingAudioSeq;
  const resolvers = rt.audioPersistResolvers;
  rt.pendingAudioPersist = null;
  rt.audioPersistResolvers = [];
  if (!payload) {
    resolvers.forEach((r) => r());
    return;
  }
  void window.meloharbor
    .updateSettings({ audio: payload })
    .then((updated) => {
      if (seq === rt.audioUpdateSeq) {
        setSettings(updated);
      }
    })
    .catch(() => {
      // ignore transient write errors
    })
    .finally(() => {
      resolvers.forEach((r) => r());
    });
}
