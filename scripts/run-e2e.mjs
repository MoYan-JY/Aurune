import { spawnSync } from 'node:child_process';
import path from 'node:path';

const res = spawnSync(process.execPath, [path.resolve('tests/e2e/meloharbor.e2e.mjs')], {
  stdio: 'inherit',
  env: process.env,
});
process.exit(res.status ?? 1);
