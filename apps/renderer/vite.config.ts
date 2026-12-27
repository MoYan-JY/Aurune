// SPDX-License-Identifier: GPL-3.0-only

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { bootSplashPlugin } from './src/boot/bootSplashPlugin';

export default defineConfig({
  // 只有桌面端播放开场动画；网页和手机版准备好就直接进入，不等动画
  plugins: [react(), bootSplashPlugin()],
  base: './',
  publicDir: false,
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome134',
    sourcemap: false,
    // 场景小图按需取，不拼进脚本里
    assetsInlineLimit: (file) => (file.endsWith('.webp') ? false : undefined),
  },
  server: {
    port: 5179,
    strictPort: true,
  },
});
