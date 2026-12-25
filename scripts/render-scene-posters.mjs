// SPDX-License-Identifier: GPL-3.0-only
//
// 重新生成场景库里的实景小图（apps/renderer/src/assets/scene-posters/*.webp）。
// 新增或改动场景后运行：
//   1. pnpm --filter @meloharbor/renderer exec vite --host 127.0.0.1 --port 5199
//   2. node scripts/render-scene-posters.mjs [场景id ...]      不带 id 时只补缺失的小图；--all 全部重做
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'apps/renderer/src/assets/scene-posters');
const page = process.env.SCENE_POSTER_URL ?? 'http://127.0.0.1:5199/dev/scene-posters/index.html';
const args = process.argv.slice(2);
const all = args.includes('--all');
const wanted = args.filter((a) => !a.startsWith('--'));
const WORKERS = Number(process.env.SCENE_POSTER_WORKERS ?? 4);
const VIEW = { width: 960, height: 540 };
const POSTER = { width: 288, height: 162, quality: 0.72 };
/** 逐步走到要截的那一刻：有些场景的画面由前面的帧累积而来。 */
const STEPS = [0.9, 1.6, 2.2, 3.4, 4.1, 4.5, 4.8, 5.0];

fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const open = async () => {
  const tab = await browser.newPage({ viewport: VIEW });
  await tab.goto(page);
  await tab.waitForFunction('window.auruneScenePosters', null, { timeout: 60000 });
  return tab;
};

const first = await open();
const ids = await first.evaluate(() => window.auruneScenePosters.ids);
const jobs = Object.entries(ids)
  .flatMap(([kind, list]) => list.map((id) => ({ kind, id })))
  .filter(({ id }) => (wanted.length ? wanted.includes(id) : all || !fs.existsSync(path.join(outDir, `${id}.webp`))));
console.log(`共 ${jobs.length} 张待生成`);

const failed = [];
await Promise.all(
  Array.from({ length: Math.min(WORKERS, jobs.length) }, async (_, n) => {
    let tab = n === 0 ? first : await open();
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      try {
        await tab.evaluate(([k, i, w, h]) => window.auruneScenePosters.mount(k, i, w, h), [job.kind, job.id, VIEW.width, VIEW.height]);
        for (const t of STEPS) {
          await tab.evaluate((sec) => window.auruneScenePosters.seek(sec), t);
          await tab.waitForTimeout(30);
        }
        const shot = await tab.screenshot({ type: 'png', timeout: 45000 });
        const webp = await tab.evaluate(
          async ([b64, p]) => {
            const img = new Image();
            img.src = `data:image/png;base64,${b64}`;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = p.width;
            c.height = p.height;
            const g = c.getContext('2d');
            g.imageSmoothingQuality = 'high';
            g.drawImage(img, 0, 0, p.width, p.height);
            return c.toDataURL('image/webp', p.quality).split(',')[1];
          },
          [shot.toString('base64'), POSTER]
        );
        fs.writeFileSync(path.join(outDir, `${job.id}.webp`), Buffer.from(webp, 'base64'));
      } catch (err) {
        failed.push(`${job.id}: ${String(err.message).split('\n')[0]}`);
        await tab.close().catch(() => {});
        tab = await open();
      }
    }
  })
);
await browser.close();
if (failed.length) {
  console.error(`失败 ${failed.length} 张：\n${failed.join('\n')}`);
  process.exitCode = 1;
}
