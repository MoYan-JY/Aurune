// SPDX-License-Identifier: GPL-3.0-only
import { readModularSource } from '../helpers/read-module-tree';
// Regression guards for real production bugs uncovered during full-system multi-platform E2E audits:
// 1. AvatarCropModal React Error #310 (hook called after early `if (!imageSrc) return null`)
// 2. Desktop/Web Escape key hierarchy closing all portaled popovers before navigating away from Stage
// 3. Stylus-capable Android tablet pointer detection (primary `pointer: fine`, never `any-pointer: fine`)
// 4. Portrait mobile Home tab bar compact auto-height guard

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('M39: Full-System E2E Regression Guards (Hooks, Escape Hierarchy, Tablet Pointer, Mobile CSS)', () => {
  it('AvatarCropModal declares all React hooks strictly before any early return null (prevents React #310 crash)', () => {
    const file = path.join(ROOT, 'apps/renderer/src/components/AvatarCropModal.tsx');
    const src = fs.readFileSync(file, 'utf8');
    const firstReturnNullIdx = src.search(/\bif\s*\([^)]*\)\s*return\s+null\s*;/);
    expect(firstReturnNullIdx).toBeGreaterThan(0);

    const afterEarlyReturn = src.slice(firstReturnNullIdx);
    const illegalHook = afterEarlyReturn.match(
      /\b(useEffect|useLayoutEffect|useState|useReducer|useCallback|useMemo|useRef|useContext)\s*\(/
    );
    expect(illegalHook).toBeNull();
  });

  it('Desktop/Web Escape key closes all portaled popovers & respects forceUpdate before navigating away from Stage', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'apps/renderer/src/App.tsx'), 'utf8');
    const escIdx = appSrc.indexOf("if (e.key === 'Escape')");
    expect(escIdx).toBeGreaterThan(0);
    const escBlock = appSrc.slice(escIdx, escIdx + 2400);

    expect(escBlock).toContain('forceUpdate');
    expect(escBlock).toContain('__auruneCloseStagePopovers');
    expect(escBlock).toContain('__auruneCloseAvatarCrop');
    expect(escBlock).toContain('__auruneCloseWeatherPopover');
    expect(escBlock).toContain('__auruneCloseLibraryOverlay');
    expect(escBlock).toContain('__auruneClosePlayerBarPopover');
    expect(escBlock).toContain('__auruneCloseQrModal');
    expect(escBlock).toContain('__auruneCloseHomeOverlay');

    // Stage popovers hook must close all remaining portaled stage popovers; True-Sync status pill now lives in Settings
    const stageSrc = fs.readFileSync(path.join(ROOT, 'apps/renderer/src/lyrics/LyricStage.tsx'), 'utf8');
    const hookIdx = stageSrc.indexOf('win.__auruneCloseStagePopovers');
    expect(hookIdx).toBeGreaterThan(0);
    const hookBody = stageSrc.slice(hookIdx, hookIdx + 650);
    expect(hookBody).toContain('presetMenuOpen');
    expect(hookBody).toContain('importMenuOpen');
    expect(hookBody).toContain('toolsMenuOpen');
    expect(stageSrc).not.toContain('data-testid="stage-sync-status-pill"');
    expect(stageSrc).not.toContain('data-testid="stage-sync-popover"');

    const scenePanelSrc = readModularSource(ROOT, 'apps/renderer/src/components/ScenePanel.tsx');
    expect(scenePanelSrc).toContain('data-testid="settings-true-sync-card"');
    expect(scenePanelSrc).toContain('data-testid="settings-true-sync-status-badge"');
    expect(scenePanelSrc).toContain('<TrueSyncSettingsCard />');

    // AudioLatencyCalibrator must swallow Escape and Arrow keys while active so it never closes Settings or seeks track
    const calSrc = fs.readFileSync(path.join(ROOT, 'apps/renderer/src/lyrics/AudioLatencyCalibrator.tsx'), 'utf8');
    const escCalIdx = calSrc.indexOf("else if (ev.key === 'Escape')");
    expect(escCalIdx).toBeGreaterThan(0);
    expect(calSrc.slice(escCalIdx, escCalIdx + 160)).toContain('ev.stopPropagation()');
    const leftCalIdx = calSrc.indexOf("else if (ev.key === 'ArrowLeft')");
    expect(leftCalIdx).toBeGreaterThan(0);
    expect(calSrc.slice(leftCalIdx, leftCalIdx + 240)).toContain('ev.stopPropagation()');
  });

  it('Android peripheral detection uses primary (pointer: fine) rather than (any-pointer: fine) to avoid stylus false positives', () => {
    const appSrc = fs.readFileSync(path.join(ROOT, 'apps/renderer/src/App.tsx'), 'utf8');
    expect(appSrc).toContain("window.matchMedia('(pointer: fine)')");
    expect(appSrc).not.toMatch(/matchMedia\([^)]*any-pointer/i);
  });

  it('Portrait mobile Home tab bar overrides desktop 45px height with height: auto !important', () => {
    const css = fs.readFileSync(path.join(ROOT, 'apps/renderer/src/styles/mobile.css'), 'utf8');
    const tabRuleIdx = css.indexOf('.mh-home-tab-bar {');
    expect(tabRuleIdx).toBeGreaterThan(0);
    const block = css.slice(tabRuleIdx, tabRuleIdx + 900);
    expect(block).toContain('height: auto !important;');
  });
});
