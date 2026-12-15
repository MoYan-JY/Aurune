import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  allowLocalFile,
  allowRootDirectory,
  buildLocalMediaUrl,
  createLocalProtocolPolicy,
  handleLocalProtocolRequest,
} from '../../apps/desktop/src/protocol-core.js';
import { writeSyntheticWavFile } from '../helpers/synthetic-wav.js';

describe('M0: meloharbor-local:// capability token, Range 206 & anti-traversal', () => {
  let fixtureDir = '';
  let sampleWav = '';

  beforeAll(() => {
    fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-proto-wav-'));
    sampleWav = writeSyntheticWavFile(path.join(fixtureDir, 'sample.wav'), { durationSec: 1.0, baseFreqHz: 220 });
  });

  afterAll(() => {
    if (fixtureDir) fs.rmSync(fixtureDir, { recursive: true, force: true });
  });

  it('rejects requests without capability token or with wrong token (403)', async () => {
    const policy = createLocalProtocolPolicy([fixtureDir]);
    const encoded = Buffer.from(sampleWav, 'utf8').toString('base64url');

    const resMissing = handleLocalProtocolRequest(
      new Request(`meloharbor-local://media/file?p=${encoded}`),
      policy
    );
    expect(resMissing.status).toBe(403);

    const resTampered = handleLocalProtocolRequest(
      new Request(`meloharbor-local://media/file?p=${encoded}&token=deadbeef0000`),
      policy
    );
    expect(resTampered.status).toBe(403);
  });

  it('blocks path traversal, UNC paths, null bytes, and non-allowlisted files (403)', () => {
    const policy = createLocalProtocolPolicy([path.resolve('assets')]);
    const badPaths = [
      `${path.resolve('assets')}\\..\\package.json`,
      '\\\\127.0.0.1\\c$\\Windows\\System32\\drivers\\etc\\hosts',
      `${sampleWav}\0.mp3`,
      path.resolve('package.json'), // exists on disk but NOT allowlisted!
    ];

    for (const p of badPaths) {
      const encoded = Buffer.from(p, 'utf8').toString('base64url');
      const res = handleLocalProtocolRequest(
        new Request(`meloharbor-local://media/file?p=${encoded}&token=${policy.capabilityToken}`),
        policy
      );
      expect(res.status).toBe(403);
    }
  });

  it('serves exact HTTP 206 Partial Content byte slices for Range seeking and 200 for full reads', async () => {
    const policy = createLocalProtocolPolicy();
    allowLocalFile(policy, sampleWav);

    const fileBytes = fs.readFileSync(sampleWav);
    const url = buildLocalMediaUrl(sampleWav, policy.capabilityToken);

    // Full read -> 200 (+ CORS headers so WebGL/Canvas cover textures never fail from file://!)
    const fullRes = handleLocalProtocolRequest(new Request(url), policy);
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get('Accept-Ranges')).toBe('bytes');
    expect(fullRes.headers.get('Content-Type')).toBe('audio/wav');
    expect(fullRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(fullRes.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
    expect(Number(fullRes.headers.get('Content-Length'))).toBe(fileBytes.length);

    // Partial Range read -> 206
    const start = 44;
    const end = 4095;
    const rangeRes = handleLocalProtocolRequest(
      new Request(url, { headers: { Range: `bytes=${start}-${end}` } }),
      policy
    );
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(rangeRes.headers.get('Content-Range')).toBe(`bytes ${start}-${end}/${fileBytes.length}`);
    const body = Buffer.from(await rangeRes.arrayBuffer());
    expect(body.length).toBe(end - start + 1);
    expect(body.equals(fileBytes.subarray(start, end + 1))).toBe(true);

    // Suffix range -> 206
    const suffixRes = handleLocalProtocolRequest(
      new Request(url, { headers: { Range: 'bytes=-128' } }),
      policy
    );
    expect(suffixRes.status).toBe(206);
    const suffixBody = Buffer.from(await suffixRes.arrayBuffer());
    expect(suffixBody.length).toBe(128);
    expect(suffixBody.equals(fileBytes.subarray(fileBytes.length - 128))).toBe(true);

    // Out-of-bounds range -> 416
    const badRange = handleLocalProtocolRequest(
      new Request(url, { headers: { Range: `bytes=${fileBytes.length + 100}-` } }),
      policy
    );
    expect(badRange.status).toBe(416);
  });

  it('returns 404 for allowlisted directory file that does not exist', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-proto-'));
    try {
      const policy = createLocalProtocolPolicy();
      allowRootDirectory(policy, tmpDir);
      const missing = path.join(tmpDir, 'nonexistent.flac');
      const res = handleLocalProtocolRequest(
        new Request(buildLocalMediaUrl(missing, policy.capabilityToken)),
        policy
      );
      expect(res.status).toBe(404);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
