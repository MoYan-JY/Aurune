// SPDX-License-Identifier: GPL-3.0-only
// Cloudflare Pages Function mounting Aurune Official Release Mirror at:
//   https://aurune.pages.dev/dl/*
//
// Directly shares the allowlisted zero-buffering streaming mirror core with
// `tools/aurune-cf-mirror-worker/src/worker.js` so China mainland clients enjoy
// direct HTTPS access without *.workers.dev DNS poisoning!

import { handleMirrorRequest } from '../../tools/aurune-cf-mirror-worker/src/worker.js';

export async function onRequest(context) {
  return handleMirrorRequest(context.request, {
    basePath: '/dl',
    mirrorHeader: 'cloudflare-pages',
  });
}
