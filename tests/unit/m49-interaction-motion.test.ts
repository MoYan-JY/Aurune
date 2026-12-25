// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mergeShownToasts } from '../../apps/renderer/src/components/ToastList';
import { rangeFill } from '../../apps/renderer/src/components/RangeSlider';

const src = (p: string) => fs.readFileSync(path.resolve('apps/renderer/src', p), 'utf8');

describe('M49: interaction motion', () => {
  it('keeps a dropped toast on screen as leaving, and appends new ones after it', () => {
    const a = { id: 'a', message: 'A', tone: 'info' as const };
    const b = { id: 'b', message: 'B', tone: 'info' as const };
    const both = mergeShownToasts([a], [a, b]);
    expect(both.map((t) => [t.id, Boolean(t.leaving)])).toEqual([['a', false], ['b', false]]);

    const leaving = mergeShownToasts(both, [b]);
    expect(leaving.map((t) => [t.id, Boolean(t.leaving)])).toEqual([['a', true], ['b', false]]);
    // Running again must not restart or duplicate anything
    expect(mergeShownToasts(leaving, [b])).toEqual(leaving);
  });

  it('loads the motion and interface layers last so they can refine the older style sheets', () => {
    const styles = [...src('main.tsx').matchAll(/import '\.\/styles\/([\w-]+)\.css'/g)].map((m) => m[1]);
    expect(styles.slice(-2)).toEqual(['motion', 'interface']);
  });

  it('never animates `transform`, which positions many controls inline, except on slider thumbs', () => {
    const css = src('styles/motion.css');
    const frames = [...css.matchAll(/@keyframes \w+ \{[\s\S]*?\n\}/g)].map((m) => m[0]);
    expect(frames.length).toBeGreaterThan(5);
    for (const f of frames) expect(f).not.toMatch(/\btransform\s*:/);
  });

  it('turns movement off when the system asks for reduced motion', () => {
    const calm = src('styles/motion.css').split('@media (prefers-reduced-motion: reduce)')[1] ?? '';
    for (const cls of ['.mh-icon-swap.is-swapped', '.mh-heart.is-popping', '.mh-pop-in', '.mh-chrome-hidden']) {
      expect(calm).toContain(cls);
    }
  });

  it('gives every overlay that is shown conditionally an exit phase', () => {
    for (const file of [
      'components/VipTrialAlternativeModal.tsx',
      'components/ProviderQrLoginModal.tsx',
      'components/AvatarCropModal.tsx',
    ]) {
      expect(src(file), file).toContain('useRetainedPresence(');
      expect(src(file), file).toContain('is-exiting');
    }
    expect(src('lyrics/LyricStage.tsx').match(/Menu\.isExiting/g)?.length).toBe(6);
  });
});

describe('M49: filled range sliders', () => {
  it('fills from the start, or from zero when the range spans zero', () => {
    expect(rangeFill(0, 0, 1)).toEqual({ from: '0%', to: 'calc(0.00% + 7.00px)' });
    expect(rangeFill(1, 0, 1).to).toBe('calc(100.00% + -7.00px)');
    expect(rangeFill(3, -6, 6)).toEqual({ from: 'calc(50.00% + 0.00px)', to: 'calc(75.00% + -3.50px)' });
    expect(rangeFill(-3, -6, 6)).toEqual({ from: 'calc(25.00% + 3.50px)', to: 'calc(50.00% + 0.00px)' });
  });

  it('stays inside the track for values outside the range or an empty range', () => {
    expect(rangeFill(9, 0, 2).to).toBe(rangeFill(2, 0, 2).to);
    expect(rangeFill(5, 5, 5).to).toBe('calc(0.00% + 7.00px)');
  });
});
