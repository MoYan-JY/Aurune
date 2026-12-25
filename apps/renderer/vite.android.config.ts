// SPDX-License-Identifier: GPL-3.0-only

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import { syncSharedAssetsPlugin } from './viteStaticAssetsSync';

/**
 * Vite build config for Aurune Android Edition (Capacitor 7):
 * - Reuses 100% of apps/renderer source code (ZERO duplication!).
 * - Outputs directly to apps/android/www with relative asset paths (base: './').
 * - Strips desktop/web-only `lite/` artifacts (Windows .exe / standalone HTML) from Android bundle.
 * - Strictly disables sourcemaps (*.map excluded per AGENTS.md) and splits heavy chunks cleanly.
 */
const androidOutDir = path.resolve(__dirname, '../android/www');

export default defineConfig({
  plugins: [
    react(),
    syncSharedAssetsPlugin(androidOutDir),
    {
      name: 'aurune-strip-android-unused-public',
      closeBundle() {
        const liteDir = path.join(androidOutDir, 'lite');
        if (fs.existsSync(liteDir)) {
          fs.rmSync(liteDir, { recursive: true, force: true });
        }
      },
    },
  ],
  base: './',
  publicDir: 'public',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  define: {
    __AURUNE_TARGET__: JSON.stringify('android'),
  },
  build: {
    outDir: androidOutDir,
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    // 场景小图按需取，不拼进脚本里
    assetsInlineLimit: (file) => (file.endsWith('.webp') ? false : undefined),
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'vendor-three';
          if (id.includes('node_modules/react') || id.includes('node_modules/zustand')) return 'vendor-react';
          if (id.includes('node_modules/music-metadata') || id.includes('node_modules/strtok3')) {
            return 'vendor-audio-meta';
          }
          if (id.includes('node_modules/pinyin-pro') || id.includes('node_modules/lucide-react')) {
            return 'vendor-ui-utils';
          }
          return undefined;
        },
      },
    },
  },
});
