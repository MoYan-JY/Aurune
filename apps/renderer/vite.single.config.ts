// SPDX-License-Identifier: GPL-3.0-only
// Single-File HTML Build Configuration (inlines all JS & CSS into one self-contained aurune.html)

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
    outDir: path.resolve(__dirname, '../../dist-single/.tmp'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    cssCodeSplit: false,
    // Keep tiny icons inlined (<= 32 KB) without base64-bloating large CJK WOFF2 fonts into aurune.html
    assetsInlineLimit: 32 * 1024,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        entryFileNames: 'bundle.js',
        assetFileNames: 'bundle.[ext]',
      },
    },
  },
});
