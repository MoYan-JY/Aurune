import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const qaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meloharbor-qa-'));
console.log(`[MeloHarbor QA] Isolated --user-data-dir: ${qaDir}`);

const mainEntry = path.resolve('apps/desktop/dist/main.cjs');
const child = spawn(
  electronPath,
  [mainEntry, `--user-data-dir=${qaDir}`],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      MELOHARBOR_SKIP_V0_MIGRATION: process.env.MELOHARBOR_SKIP_V0_MIGRATION ?? '1',
    },
  }
);

child.on('exit', (code) => {
  console.log(`[MeloHarbor QA] exited with code ${code}`);
  process.exit(code ?? 0);
});
