import { spawn } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const vite = spawn('pnpm.cmd', ['--filter', '@meloharbor/renderer', 'dev', '--port', '5179'], {
  stdio: 'inherit',
  shell: true,
});

await new Promise((r) => setTimeout(r, 2500));

const mainEntry = path.resolve('apps/desktop/dist/main.cjs');
const child = spawn(electronPath, [mainEntry], {
  stdio: 'inherit',
  env: {
    ...process.env,
    MELOHARBOR_DEV_URL: 'http://localhost:5179',
  },
});

child.on('exit', (code) => {
  vite.kill();
  process.exit(code ?? 0);
});
