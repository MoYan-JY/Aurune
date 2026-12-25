// SPDX-License-Identifier: GPL-3.0-only

import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { syncSharedAssetsPlugin } from './viteStaticAssetsSync';

function readRootPkgVersion(): string {
  try {
    const pkgPath = path.resolve(__dirname, '../../package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
    return String(pkg.version || '0.0.0').trim() || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function readGitCommitSha(): { fullSha: string; shortSha: string } {
  const envSha = String(process.env.GITHUB_SHA || '').trim();
  if (/^[a-f0-9]{7,40}$/i.test(envSha)) {
    return { fullSha: envSha.toLowerCase(), shortSha: envSha.slice(0, 8).toLowerCase() };
  }
  try {
    const full = execSync('git rev-parse HEAD', {
      cwd: path.resolve(__dirname, '../..'),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString('utf8')
      .trim();
    if (/^[a-f0-9]{7,40}$/i.test(full)) {
      return { fullSha: full.toLowerCase(), shortSha: full.slice(0, 8).toLowerCase() };
    }
  } catch {
    // non-git build fallback
  }
  return { fullSha: 'local', shortSha: 'local' };
}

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

/**
 * Stamps build-unique SW cache versioning (A16) and emits `dist-web/version.json`
 * for automated GitHub Pages deployment verification (A09).
 */
function stampWebReleaseMetadata(outDir: string): Plugin {
  return {
    name: 'aurune-web-release-metadata',
    closeBundle() {
      const version = readRootPkgVersion();
      const { fullSha, shortSha } = readGitCommitSha();
      const buildId = `v${version}-${shortSha}`;
      const swCacheName = `aurune-web-${buildId}`;

      const swPath = path.join(outDir, 'sw.js');
      if (fs.existsSync(swPath)) {
        const rawSw = fs.readFileSync(swPath, 'utf8');
        const nextSw = rawSw.replace(/__AURUNE_SW_BUILD_ID__/g, buildId);
        fs.writeFileSync(swPath, nextSw, 'utf8');
      }

      const displayVersion = version.includes('-beta')
        ? `Beta v${version.replace(/-beta\.\d+$/, '')}`
        : `v${version}`;
      const meta = {
        app: 'Aurune Web Edition',
        version,
        displayVersion,
        commitSha: fullSha,
        shortSha,
        buildId,
        swCacheName,
        builtAt: new Date().toISOString(),
      };
      fs.writeFileSync(
        path.join(outDir, 'version.json'),
        JSON.stringify(meta, null, 2) + '\n',
        'utf8'
      );
    },
  };
}

const webOutDir = path.resolve(__dirname, '../../dist-web');

export default defineConfig({
  plugins: [react(), injectWebPwaLinks(), syncSharedAssetsPlugin(webOutDir), stampWebReleaseMetadata(webOutDir)],
  base: './',
  publicDir: 'public',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: webOutDir,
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
