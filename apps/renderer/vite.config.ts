// SPDX-License-Identifier: GPL-3.0-only

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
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
