// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import path from 'node:path';
import { transformWithEsbuild, type Plugin } from 'vite';

const PLACEHOLDER = '<!-- BOOT_SPLASH_INJECTED_BY_VITE -->';
const read = (name: string) => fs.readFileSync(path.resolve(__dirname, name), 'utf8');

/** Puts the opening into index.html as text: it has to run before the first file of the application arrives. */
export function bootSplashPlugin(): Plugin {
  return {
    name: 'aurune-boot-splash',
    configureServer(server) {
      server.watcher.add(__dirname);
      server.watcher.on('change', (file) => {
        if (/bootSplash(Worker)?\.js$/.test(file)) server.ws.send({ type: 'full-reload' });
      });
    },
    transformIndexHtml: {
      order: 'pre',
      async handler(html) {
        if (!html.includes(PLACEHOLDER)) return html;
        const small = async (name: string, define?: Record<string, string>) =>
          (await transformWithEsbuild(read(name), name, { minify: true, target: 'chrome94', sourcemap: false, legalComments: 'none', define })).code;
        const worker = await small('bootSplashWorker.js');
        const page = await small('bootSplash.js', { __BOOT_SPLASH_WORKER__: JSON.stringify(worker) });
        return html.replace(PLACEHOLDER, () => `<script>${page.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')}</script>`);
      },
    },
  };
}
