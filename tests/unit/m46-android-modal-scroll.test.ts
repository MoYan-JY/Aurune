// SPDX-License-Identifier: GPL-3.0-only
// M46 — Android Modal / Popover / Bottom-Sheet Scroll & Portrait/Landscape Reachability Suite

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasDistinctChangelogMarkdown } from '../../apps/renderer/src/components/UpdateModal';

const REPO_ROOT = path.resolve(__dirname, '../..');
const readRepo = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

describe('M46 — Android Modal Scrollability & Zero-Clipping Guards', () => {
  it('1. UpdateModal deduplicates identical Android bullet highlights from changelogMarkdown', () => {
    const highlights = [
      'AAE-4 温润发烧 8 套旗舰音色（Blackwell 96GB · 360 Epoch 重训）全面实装',
      'DDC-v4 6 款输出设备防刺耳声学校正：512-Tap 最小相位 FIR',
      '全新 Rust SIMD128 WASM 声学引擎（aurune-dsp）下沉实时音频管线',
    ];
    // android-bridge synthesizes `- <highlight>` markdown from highlights
    const duplicatedMd = highlights.map((h) => `- ${h}`).join('\n');
    expect(hasDistinctChangelogMarkdown(highlights, duplicatedMd)).toBe(false);

    // Bullet symbols or extra whitespace differences still count as duplicate
    const bulletVariantMd = highlights.map((h) => `•  ${h}  `).join('\r\n');
    expect(hasDistinctChangelogMarkdown(highlights, bulletVariantMd)).toBe(false);

    // Distinct markdown with extra notes is preserved
    const distinctMd = `${duplicatedMd}\n\n补充说明：首次升级需重新校准输出延迟`;
    expect(hasDistinctChangelogMarkdown(highlights, distinctMd)).toBe(true);

    // Empty highlights falls back to showing changelogMarkdown
    expect(hasDistinctChangelogMarkdown([], '## 更新详情\n- 修复问题')).toBe(true);
    expect(hasDistinctChangelogMarkdown(highlights, '')).toBe(false);
  });

  it('2. MeloGlass forwards flex layout onto .melo-glass-content with minHeight: 0 so flex-column modals scroll', () => {
    const glassSrc = readRepo('apps/renderer/src/glass/MeloGlass.tsx');
    expect(glassSrc).toContain('className="melo-glass-content"');
    expect(glassSrc).toContain("flex: '1 1 auto'");
    expect(glassSrc).toContain('minHeight: 0');
    expect(glassSrc).toContain('minWidth: 0');
    // Strips outer gap/alignItems/justifyContent via destructuring when flexing inner content
    expect(glassSrc).toContain('gap: forwardedGap');
    expect(glassSrc).toContain('alignItems: forwardedAlignItems');
    expect(glassSrc).toContain('justifyContent: forwardedJustifyContent');
    expect(glassSrc).toContain('...outerFlexStyle');
  });

  it('3. UpdateModal uses safe-area padding, pinned header/footer, and touch pan-y scroll body', () => {
    const src = readRepo('apps/renderer/src/components/UpdateModal.tsx');
    expect(src).toContain('data-testid="update-modal-scroll-body"');
    expect(src).toContain('data-testid="update-modal-footer"');
    expect(src).toContain('env(safe-area-inset-top, 0px)');
    expect(src).toContain("maxHeight: 'min(86dvh, 100%)'");
    expect(src).toContain("flex: '1 1 auto'");
    expect(src).toContain('minHeight: 0');
    expect(src).toContain("overflowY: 'auto'");
    expect(src).toContain("touchAction: 'pan-y'");
    expect(src).toContain("overscrollBehavior: 'contain'");
  });

  it('4. All audited modals & popovers declare dvh height bounds and touch scroll containers', () => {
    const guardedComponents: Array<{ file: string; markers: string[] }> = [
      {
        file: 'apps/renderer/src/components/ImmersiveAudioPopover.tsx',
        markers: ['data-testid="immersive-audio-scroll-body"', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/SoundscapePopover.tsx',
        markers: ['data-testid="soundscape-scroll-body"', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/StemMixerPopover.tsx',
        markers: ['data-testid="stem-mixer-scroll-body"', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/AcousticLabModal.tsx',
        markers: ['data-testid="acoustic-lab-scroll-body"', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/BatchEnrichModal.tsx',
        markers: ['dvh', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/AvatarCropModal.tsx',
        markers: ['dvh', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/VipTrialAlternativeModal.tsx',
        markers: ['dvh', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/SongNotesModal.tsx',
        markers: ['dvh', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/HarborWrappedModal.tsx',
        markers: ['dvh', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/StageWorkbenchModal.tsx',
        markers: ['dvh', 'mh-workbench-grid', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/lyrics/LyricPosterModal.tsx',
        markers: ['dvh', 'mh-poster-grid', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/components/AndroidPrivacyConsentModal.tsx',
        markers: ['dvh', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
      {
        file: 'apps/renderer/src/mods/ModPermissionConfirmModal.tsx',
        markers: ['dvh', "overflowY: 'auto'", "touchAction: 'pan-y'"],
      },
    ];

    for (const entry of guardedComponents) {
      const src = readRepo(entry.file);
      for (const marker of entry.markers) {
        expect(src, `${entry.file} missing "${marker}"`).toContain(marker);
      }
    }
  });

  it('5. Mobile portrait & landscape CSS rules propagate flex sizing through > .melo-glass-content', () => {
    const mobileCss = readRepo('apps/renderer/src/styles/mobile.css');
    const polishCss = readRepo('apps/renderer/src/styles/mobile-polish.css');

    expect(mobileCss).toContain('[data-testid="scene-panel"] > .melo-glass-content');
    expect(mobileCss).toContain('[data-testid="me-panel"] > .melo-glass-content');
    expect(mobileCss).toContain('[data-testid="queue-drawer"] > .melo-glass-content');
    expect(mobileCss).toContain('[data-testid="stem-mixer-popover"] > .melo-glass-content');
    expect(mobileCss).toContain('[data-testid="soundscape-popover"] > .melo-glass-content');
    expect(mobileCss).toContain('[data-testid="immersive-audio-popover"] > .melo-glass');
    expect(mobileCss).toContain('.mh-poster-grid');
    expect(mobileCss).toContain('.mh-workbench-grid');

    expect(polishCss).toContain('[data-testid="me-panel"] > .melo-glass-content');
    expect(polishCss).toContain('[data-testid="queue-drawer"] > .melo-glass-content');
    expect(polishCss).toContain('[data-testid="stem-mixer-popover"] > .melo-glass-content');
    expect(polishCss).toContain('[data-testid="soundscape-popover"] > .melo-glass-content');
    expect(polishCss).toContain('[data-testid="immersive-audio-popover"] > .melo-glass');
  });

  it('6. Deep-review hardening: MeloGlass extra flex props, AiCopilot/Queue/LyricStage/Dock/ErrorBoundary/Mod popovers & swipe-dismiss scroll guard', () => {
    const glassSrc = readRepo('apps/renderer/src/glass/MeloGlass.tsx');
    expect(glassSrc).toContain('flexWrap: forwardedFlexWrap');
    expect(glassSrc).toContain('rowGap: forwardedRowGap');
    expect(glassSrc).toContain('columnGap: forwardedColumnGap');
    expect(glassSrc).toContain('alignContent: forwardedAlignContent');

    const aiSrc = readRepo('apps/renderer/src/components/AiCopilotDrawer.tsx');
    expect(aiSrc).toContain('data-testid="ai-copilot-scroll-body"');
    expect(aiSrc).toContain("flex: '1 1 auto', minHeight: 0, height: '100%'");
    expect(aiSrc).toContain("touchAction: 'pan-y'");

    const queueSrc = readRepo('apps/renderer/src/components/QueueDrawer.tsx');
    expect(queueSrc).toContain('data-testid="queue-drawer-scroll-body"');
    expect(queueSrc).toContain("touchAction: 'pan-y'");

    const lyricStageSrc = readRepo('apps/renderer/src/lyrics/LyricStage.tsx');
    expect(lyricStageSrc).toContain('data-testid="stage-preset-scroll-body"');
    expect(lyricStageSrc).toContain("maxHeight: '100%'");
    expect(lyricStageSrc).toContain("touchAction: 'pan-y'");

    const dockSrc = readRepo('apps/renderer/src/components/StageControlDock.tsx');
    expect(dockSrc).toContain("maxHeight: 'calc(100dvh - 96px)'");
    expect(dockSrc).toContain("touchAction: 'pan-y'");

    const errSrc = readRepo('apps/renderer/src/components/AppErrorBoundary.tsx');
    expect(errSrc).toContain("maxHeight: 'min(90dvh, 100%)'");
    expect(errSrc).toContain("touchAction: 'pan-y'");

    const mobileUxSrc = readRepo('apps/renderer/src/hooks/useMobileUx.ts');
    expect(mobileUxSrc).toContain('if (cursor.scrollTop > 2) return;');

    const mobileCss = readRepo('apps/renderer/src/styles/mobile.css');
    expect(mobileCss).toContain('.mh-stage-picker-card:not([data-testid="stage-preset-popover"])');
    expect(mobileCss).toContain('[data-testid="updater-recovery-banner"]');
  });
});
