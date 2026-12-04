import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates an offline Ed25519 key pair for signing MeloHarbor update manifests.
 *
 * Usage:
 *   node scripts/generate-update-keys.mjs
 *   node scripts/generate-update-keys.mjs --out-dir C:\SecureKeys\MeloHarbor
 *
 * SECURITY: NEVER commit the private key PEM to Git!
 */
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--out-dir' && argv[i + 1]) {
      out.outDir = argv[++i];
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

if (args.outDir) {
  const targetDir = path.resolve(args.outDir);
  fs.mkdirSync(targetDir, { recursive: true });
  const privPath = path.join(targetDir, 'meloharbor-update-private.pem');
  const pubPath = path.join(targetDir, 'meloharbor-update-public.pem');
  fs.writeFileSync(privPath, privateKey, { encoding: 'utf8', mode: 0o600 });
  fs.writeFileSync(pubPath, publicKey, 'utf8');
  console.log(`[keys] Ed25519 密钥对已生成至: ${targetDir}`);
  console.log(`  - 私钥 (严禁提交 Git，请离线保管或写入 GitHub Secrets): ${privPath}`);
  console.log(`  - 公钥 (写入 apps/desktop/src/updater-verify.ts): ${pubPath}`);
} else {
  console.log('====================================================================');
  console.log(' 音栈 MeloHarbor · Ed25519 更新签名密钥对（请妥善离线保管私钥）');
  console.log('====================================================================\n');
  console.log('[PUBLIC KEY -> 复制到 apps/desktop/src/updater-verify.ts 的 MELOHARBOR_UPDATE_PUBLIC_KEY_PEM]');
  console.log(publicKey.trim());
  console.log('\n[PRIVATE KEY -> 严禁提交 Git！保存至本机安全目录或环境变量 MELOHARBOR_UPDATE_PRIVATE_KEY]');
  console.log(privateKey.trim());
  console.log('\n[一行环境变量格式 (GitHub Secrets / PowerShell)]');
  console.log(`MELOHARBOR_UPDATE_PRIVATE_KEY="${privateKey.trim().replace(/\r?\n/g, '\\n')}"`);
}
