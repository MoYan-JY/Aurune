// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import {
  AiDjService as AiDjServicePure,
  computeHarmonicFlowScore,
  type AiDjStorePort,
} from './planner-pure.js';

export { computeHarmonicFlowScore, type AiDjStorePort };

export class AiDjService extends AiDjServicePure {
  constructor(store: AiDjStorePort) {
    super({
      ...store,
      fileExists: store.fileExists ?? ((p: string) => fs.existsSync(p)),
    });
  }
}
