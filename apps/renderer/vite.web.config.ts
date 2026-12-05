// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

function injectWebPwaLinks(): Plugin {
  const pwaHeadLinks = [
    '    <link rel="manifest" href="./manifest.webmanifest" />',
    '    <link rel="icon" type="image/png" sizes="64x64" href="./icons/aurune-icon-64.png" />',
    '    <link rel="apple-touch-icon" sizes="256x256" href="./icons/aurune-icon-256.png" />',
  ].join('\n');

  return {
    name: 'aurune-web-pwa-links',
    transformIndexHtml(html) {
      return html.replace('<!-- WEB_PWA_LINKS_INJECTED_BY_VITE -->', pwaHeadLinks);
    },
  };
}

export default defineConfig({
  plugins: [react(), injectWebPwaLinks()],
  base: './',
  publicDir: 'public',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../../dist-web'),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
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
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:4290',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
});
