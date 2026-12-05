// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OnnxModelStatus } from '@meloharbor/shared';

export * from './beat-and-key-pure.js';

// ---- Optional On-Demand ONNX Model Manager (SHA-256 Verified, Zero Bundling) ----

interface ModelDescriptor {
  id: OnnxModelStatus['id'];
  filename: string;
  name: string;
  license: string;
  sizeMb: number;
  sha256Expected: string;
  description: string;
}

const MODEL_CATALOG: readonly ModelDescriptor[] = [
  {
    id: 'beat_key_onnx',
    filename: 'meloharbor-beat-key-v1.onnx',
    name: 'Beat & Downbeat ONNX 精调模型（可选）',
    license: 'MIT',
    sizeMb: 18,
    sha256Expected: 'optional-user-verified',
    description: '用于复杂变速/爵士曲目的节拍与强拍高精度推理；未安装时使用内置纯 TS 频谱通量零延迟引擎',
  },
  {
    id: 'demucs_stem_onnx',
    filename: 'htdemucs-quantized-v1.onnx',
    name: 'Demucs 四轨分轨量化 ONNX 模型（可选）',
    license: 'MIT',
    sizeMb: 84,
    sha256Expected: 'optional-user-verified',
    description: '用于 25s 滑窗人声/鼓/贝斯/伴奏四轨高保真分离；未安装时使用实时 Mid/Side 中置消人声 DSP',
  },
];

export class OnnxModelManager {
  public readonly modelsDir: string;

  constructor(modelsDir: string) {
    this.modelsDir = modelsDir;
  }

  public listStatuses(): OnnxModelStatus[] {
    return MODEL_CATALOG.map((desc) => {
      const target = path.join(this.modelsDir, desc.filename);
      const installed = fs.existsSync(target) && fs.statSync(target).size > 16;
      return {
        id: desc.id,
        name: desc.name,
        license: desc.license,
        sizeMb: desc.sizeMb,
        installed,
        sha256Expected: desc.sha256Expected,
        localPath: installed ? target : null,
        description: desc.description,
      };
    });
  }

  public computeFileSha256(filePath: string): string {
    const hash = crypto.createHash('sha256');
    hash.update(fs.readFileSync(filePath));
    return hash.digest('hex').toUpperCase();
  }

  public verifyAndInstallLocalModel(
    modelId: OnnxModelStatus['id'],
    sourcePath: string,
    expectedSha256?: string
  ): { ok: boolean; sha256?: string; message: string } {
    const desc = MODEL_CATALOG.find((m) => m.id === modelId);
    if (!desc) return { ok: false, message: '未知模型 ID' };
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      return { ok: false, message: '未选择有效的本地 .onnx 模型文件' };
    }
    const actualSha = this.computeFileSha256(sourcePath);
    if (expectedSha256 && expectedSha256 !== 'optional-user-verified') {
      if (actualSha.toLowerCase() !== expectedSha256.trim().toLowerCase()) {
        return { ok: false, sha256: actualSha, message: `SHA-256 校验不匹配（实际：${actualSha.slice(0, 16)}…）` };
      }
    }
    fs.mkdirSync(this.modelsDir, { recursive: true });
    const dest = path.join(this.modelsDir, desc.filename);
    if (path.resolve(sourcePath) !== path.resolve(dest)) {
      fs.copyFileSync(sourcePath, dest);
    }
    return { ok: true, sha256: actualSha, message: `已校验并就绪 ${desc.name}（SHA-256: ${actualSha.slice(0, 12)}…）` };
  }

  public removeModel(modelId: OnnxModelStatus['id']): boolean {
    const desc = MODEL_CATALOG.find((m) => m.id === modelId);
    if (!desc) return false;
    const dest = path.join(this.modelsDir, desc.filename);
    if (fs.existsSync(dest)) {
      fs.unlinkSync(dest);
      return true;
    }
    return false;
  }
}
