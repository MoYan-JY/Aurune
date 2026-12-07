// SPDX-License-Identifier: GPL-3.0-only

import fs from 'node:fs';
import type { Track } from '@meloharbor/shared';
import {
  runPlayabilityGatePure,
  type PlayabilityGateOptions,
  type PlayabilityGateResult,
} from './playability-gate-pure.js';

export type { PlayabilityGateOptions, PlayabilityGateResult };

export function runPlayabilityGate(
  pool: Track[],
  options?: PlayabilityGateOptions
): PlayabilityGateResult {
  return runPlayabilityGatePure(pool, {
    ...options,
    fileExists: options?.fileExists ?? ((p) => fs.existsSync(p)),
  });
}
