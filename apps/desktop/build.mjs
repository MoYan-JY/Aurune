import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(__dirname, 'src/main.ts')],
    outfile: path.join(__dirname, 'dist/main.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    sourcemap: true,
    external: ['electron', 'original-fs', 'node:*', 'koffi'],
  }),
  esbuild.build({
    entryPoints: [path.join(__dirname, 'src/preload.ts')],
    outfile: path.join(__dirname, 'dist/preload.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    sourcemap: true,
    external: ['electron', 'node:*'],
  }),
]);

console.log('[desktop] bundled dist/main.cjs & dist/preload.cjs');
