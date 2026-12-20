// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';

/**
 * Reads a modularized entry file together with all `.ts`/`.tsx` files in its
 * companion domain subdirectory (e.g. `apps/desktop/src/main.ts` + `ipc/`,
 * `ScenePanel.tsx` + `scene-panel/`, `usePlayerStore.ts` + `slices/`).
 *
 * Ensures static architectural & security invariant tests inspect the entire
 * domain module tree without forcing code back into monolithic God files.
 */
export function readModularSource(repoRoot: string, relEntryPath: string): string {
  const normalized = relEntryPath.replace(/\\/g, '/');
  const absEntry = path.resolve(repoRoot, normalized);
  const parts: string[] = [fs.readFileSync(absEntry, 'utf8')];

  const siblingDirMap: Record<string, string> = {
    'apps/desktop/src/main.ts': 'apps/desktop/src/ipc',
    'apps/renderer/src/components/ScenePanel.tsx': 'apps/renderer/src/components/scene-panel',
    'apps/renderer/src/stores/usePlayerStore.ts': 'apps/renderer/src/stores/slices',
  };

  const extraDirRel = siblingDirMap[normalized];
  if (extraDirRel) {
    const absDir = path.resolve(repoRoot, extraDirRel);
    if (fs.existsSync(absDir)) {
      const files = fs
        .readdirSync(absDir)
        .filter((f) => /\.(ts|tsx)$/.test(f))
        .sort();
      for (const f of files) {
        parts.push(`\n// --- [${extraDirRel}/${f}] ---\n`);
        parts.push(fs.readFileSync(path.join(absDir, f), 'utf8'));
      }
    }
  }

  return parts.join('\n');
}
