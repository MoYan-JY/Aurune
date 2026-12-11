// SPDX-License-Identifier: GPL-3.0-only
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const root = process.argv[2] || 'dist-web/lite';
const key = fs.readFileSync('apps/desktop/src/updater-verify.ts','utf8').match(/'([A-Za-z0-9+/]{58,}={0,2})'/)?.[1];
if (!key) throw Error('Missing verification key');
async function load(name) {
  if (!root.startsWith('https://')) return fs.readFileSync(path.join(root,name));
  const response = await fetch(new URL(name,root.replace(/\/?$/, '/')), {cache:'no-store',signal:AbortSignal.timeout(20000)});
  if (!response.ok || !response.url.startsWith('https://')) throw Error(name+' unavailable');
  return Buffer.from(await response.arrayBuffer());
}
const data = await load('aurune-lite-manifest.json');
const sig = Buffer.from((await load('aurune-lite-manifest.sig')).toString().trim(),'base64');
if (sig.length!==64 || !crypto.verify(null,data,{key:Buffer.from(key,'base64'),type:'spki',format:'der'},sig)) throw Error('Invalid Lite signature');
const m=JSON.parse(data);
if(m.product!=='aurune-lite'||m.schemaVersion!==2||m.channel!=='stable'||m.fileName!=='aurune.html') throw Error('Unexpected manifest');
const html=await load(m.fileName);
if(html.length!==m.size || crypto.createHash('sha256').update(html).digest('hex')!==m.sha256.toLowerCase()) throw Error('Lite page mismatch');
if(process.argv[3] && m.version!==process.argv[3]) throw Error('Stale version');
console.log('Lite verified',m.version,html.length);
