// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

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
