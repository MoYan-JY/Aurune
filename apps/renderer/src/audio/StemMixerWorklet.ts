import type { StemGains, StemPresetId } from '@meloharbor/shared';

/**
 * Sprint 2 (T2.3) Real-Time 4-Stem AudioWorklet Engine (100% Clean-Room):
 * - 8-Channel Int16Array ±2.0 full-scale quantized stem buffer:
 *     [origL, origR, drumsL, drumsR, bassL, bassR, vocalsL, vocalsR]
 * - Zero-redundancy exact per-sample derivation:
 *     other = orig - drums - bass - vocals
 * - 15ms exponential gain smoothing (anti-zipper)
 * - 0.95 knee C1-continuous tanh soft limiter (strictly bounded in (-1, 1))
 * - Dual-generation `gen` / `playGen` 5ms click-free transition
 * - Zero-download real-time Mid/Side + 3-band crossover vocal suppression DSP fallback
 */

export const STEM_INT16_FULL_SCALE = 2.0;
export const STEM_INT16_QUANT_FACTOR = 32767 / STEM_INT16_FULL_SCALE; // 16383.5
export const STEM_SOFT_LIMIT_KNEE = 0.95;
export const STEM_GAIN_SMOOTH_SEC = 0.015;
export const STEM_GEN_FADE_SEC = 0.005;

export const STEM_PRESET_GAINS: Record<Exclude<StemPresetId, 'custom'>, StemGains> = {
  original: { vocals: 1.0, drums: 1.0, bass: 1.0, other: 1.0 },
  ktv: { vocals: 0.04, drums: 1.0, bass: 1.0, other: 1.12 },
  vocals_only: { vocals: 1.25, drums: 0.08, bass: 0.08, other: 0.1 },
  rhythm_only: { vocals: 0.08, drums: 1.25, bass: 1.2, other: 0.22 },
};

/**
 * Quantizes an 8-channel stereo stem frame (`±2.0` full-scale) into `Int16Array`.
 */
export function quantizeStemSampleToInt16(value: number): number {
  const clamped = Math.max(-STEM_INT16_FULL_SCALE, Math.min(STEM_INT16_FULL_SCALE, value));
  return Math.max(-32768, Math.min(32767, Math.round(clamped * STEM_INT16_QUANT_FACTOR)));
}

export function dequantizeStemInt16ToFloat(q: number): number {
  return q / STEM_INT16_QUANT_FACTOR;
}

export function packStemFrameInt16(
  target: Int16Array,
  frameIndex: number,
  frame: {
    origL: number;
    origR: number;
    drumsL: number;
    drumsR: number;
    bassL: number;
    bassR: number;
    vocalsL: number;
    vocalsR: number;
  }
): void {
  const off = frameIndex * 8;
  target[off] = quantizeStemSampleToInt16(frame.origL);
  target[off + 1] = quantizeStemSampleToInt16(frame.origR);
  target[off + 2] = quantizeStemSampleToInt16(frame.drumsL);
  target[off + 3] = quantizeStemSampleToInt16(frame.drumsR);
  target[off + 4] = quantizeStemSampleToInt16(frame.bassL);
  target[off + 5] = quantizeStemSampleToInt16(frame.bassR);
  target[off + 6] = quantizeStemSampleToInt16(frame.vocalsL);
  target[off + 7] = quantizeStemSampleToInt16(frame.vocalsR);
}

/**
 * Zero-redundancy 4-stem mix equation with exact identity reconstruction when all gains == 1:
 *   other = orig - drums - bass - vocals
 *   out = drums*gD + bass*gB + vocals*gV + other*gO
 */
export function mixStemFrameWithSoftLimit(
  buf: Int16Array,
  frameIndex: number,
  gains: StemGains
): [number, number] {
  const off = frameIndex * 8;
  const origL = dequantizeStemInt16ToFloat(buf[off]);
  const origR = dequantizeStemInt16ToFloat(buf[off + 1]);
  const drumsL = dequantizeStemInt16ToFloat(buf[off + 2]);
  const drumsR = dequantizeStemInt16ToFloat(buf[off + 3]);
  const bassL = dequantizeStemInt16ToFloat(buf[off + 4]);
  const bassR = dequantizeStemInt16ToFloat(buf[off + 5]);
  const vocalsL = dequantizeStemInt16ToFloat(buf[off + 6]);
  const vocalsR = dequantizeStemInt16ToFloat(buf[off + 7]);

  const otherL = origL - drumsL - bassL - vocalsL;
  const otherR = origR - drumsR - bassR - vocalsR;

  const mixL =
    drumsL * gains.drums + bassL * gains.bass + vocalsL * gains.vocals + otherL * gains.other;
  const mixR =
    drumsR * gains.drums + bassR * gains.bass + vocalsR * gains.vocals + otherR * gains.other;

  return [softLimitTanh(mixL), softLimitTanh(mixR)];
}

/**
 * C1-continuous 0.95-knee tanh soft limiter:
 * - Bit-transparent for |x| <= 0.95
 * - Smoothly saturates above 0.95, strictly bounded inside (-1.0, 1.0)
 */
export function softLimitTanh(x: number, knee = STEM_SOFT_LIMIT_KNEE): number {
  const ax = Math.abs(x);
  if (ax <= knee) return x;
  const ceiling = 0.999999;
  const headroom = Math.max(1e-5, ceiling - knee);
  const shaped = knee + headroom * Math.tanh((ax - knee) / headroom);
  return x >= 0 ? shaped : -shaped;
}

export function computeGainSmoothingCoeff(sampleRate: number, tauSec = STEM_GAIN_SMOOTH_SEC): number {
  return 1 - Math.exp(-1 / Math.max(1, sampleRate * tauSec));
}

/**
 * Self-contained AudioWorkletProcessor script source loaded via Blob URL
 * (works identically in dev Vite & packaged Electron asar with zero external worker path bugs).
 */
const WORKLET_PROCESSOR_SOURCE = `
class MeloHarborStemMixerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.enabled = false;
    this.targetGains = { vocals: 1, drums: 1, bass: 1, other: 1 };
    this.curGains = { vocals: 1, drums: 1, bass: 1, other: 1 };
    this.smoothCoeff = 1 - Math.exp(-1 / Math.max(1, sampleRate * 0.015));

    // Dual-generation (gen / playGen) 5ms click-free transition state
    this.gen = 1;
    this.playGen = 1;
    this.fadeTotal = Math.max(16, Math.round(sampleRate * 0.005));
    this.fadeCounter = 0;

    // Optional 8-channel Int16 stem chunk queue (Demucs ONNX 25s lookahead ring)
    this.stemChunks = [];
    this.chunkFrameOffset = 0;
    this.invQuant = 2.0 / 32767.0;

    // Zero-download real-time Mid/Side + 3-band crossover DSP filter states
    this.lp210Coeff = 1 - Math.exp(-2 * Math.PI * 210 / sampleRate);
    this.lp3400Coeff = 1 - Math.exp(-2 * Math.PI * 3400 / sampleRate);
    this.lpBassL = 0; this.lpBassR = 0;
    this.lpMidM = 0; this.lpHiM = 0;
    this.lpHiL = 0; this.lpHiR = 0;

    this.port.onmessage = (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'setConfig') {
        this.enabled = Boolean(msg.enabled);
        if (msg.gains) {
          this.targetGains.vocals = Number(msg.gains.vocals ?? 1);
          this.targetGains.drums = Number(msg.gains.drums ?? 1);
          this.targetGains.bass = Number(msg.gains.bass ?? 1);
          this.targetGains.other = Number(msg.gains.other ?? 1);
        }
      } else if (msg.type === 'bumpGen') {
        this.gen = (msg.gen || this.gen + 1);
        this.fadeCounter = this.fadeTotal;
        this.stemChunks = [];
        this.chunkFrameOffset = 0;
      } else if (msg.type === 'pushChunk' && msg.pcmInt16 && msg.gen === this.gen) {
        this.stemChunks.push(new Int16Array(msg.pcmInt16));
      }
    };
  }

  softLimit(x) {
    const ax = Math.abs(x);
    if (ax <= 0.95) return x;
    const headroom = 0.049999;
    const s = 0.95 + headroom * Math.tanh((ax - 0.95) / headroom);
    return x >= 0 ? s : -s;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || !output || output.length === 0) return true;

    const inL = input[0];
    const inR = input[1] || input[0];
    const outL = output[0];
    const outR = output[1] || output[0];
    if (!inL || !outL) return true;

    const n = outL.length;
    const alpha = this.smoothCoeff;

    for (let i = 0; i < n; i++) {
      // 15ms exponential per-sample gain smoothing (anti-zipper)
      this.curGains.vocals += (this.targetGains.vocals - this.curGains.vocals) * alpha;
      this.curGains.drums += (this.targetGains.drums - this.curGains.drums) * alpha;
      this.curGains.bass += (this.targetGains.bass - this.curGains.bass) * alpha;
      this.curGains.other += (this.targetGains.other - this.curGains.other) * alpha;

      const xL = inL[i] || 0;
      const xR = inR ? (inR[i] || 0) : xL;

      if (!this.enabled) {
        outL[i] = xL;
        if (outR !== outL) outR[i] = xR;
        continue;
      }

      let mixL = xL;
      let mixR = xR;

      // Mode A: Pre-computed 8-channel Int16 neural stem buffer (zero-redundancy exact residual)
      if (this.stemChunks.length > 0 && this.playGen === this.gen) {
        const chunk = this.stemChunks[0];
        const off = this.chunkFrameOffset * 8;
        if (off + 7 < chunk.length) {
          const origL = chunk[off] * this.invQuant;
          const origR = chunk[off + 1] * this.invQuant;
          const drumsL = chunk[off + 2] * this.invQuant;
          const drumsR = chunk[off + 3] * this.invQuant;
          const bassL = chunk[off + 4] * this.invQuant;
          const bassR = chunk[off + 5] * this.invQuant;
          const vocalsL = chunk[off + 6] * this.invQuant;
          const vocalsR = chunk[off + 7] * this.invQuant;

          const otherL = origL - drumsL - bassL - vocalsL;
          const otherR = origR - drumsR - bassR - vocalsR;

          mixL = drumsL * this.curGains.drums + bassL * this.curGains.bass + vocalsL * this.curGains.vocals + otherL * this.curGains.other;
          mixR = drumsR * this.curGains.drums + bassR * this.curGains.bass + vocalsR * this.curGains.vocals + otherR * this.curGains.other;

          this.chunkFrameOffset += 1;
          if (this.chunkFrameOffset * 8 >= chunk.length) {
            this.stemChunks.shift();
            this.chunkFrameOffset = 0;
          }
        }
      } else {
        // Mode B: Zero-download real-time Mid/Side + 3-band crossover vocal suppression DSP
        // Exact decomposition guarantees unity pass-through when all 4 gains == 1.0!
        this.lpBassL += (xL - this.lpBassL) * this.lp210Coeff;
        this.lpBassR += (xR - this.lpBassR) * this.lp210Coeff;
        const bassL = this.lpBassL;
        const bassR = this.lpBassR;

        const remL = xL - bassL;
        const remR = xR - bassR;

        // Center mono (Mid) carries lead vocal in 210Hz..3400Hz band
        const mid = 0.5 * (remL + remR);
        this.lpMidM += (mid - this.lpMidM) * this.lp3400Coeff;
        const vocalEst = this.lpMidM;

        // High-frequency crisp percussion/hi-hats (>3400Hz)
        this.lpHiL += (remL - this.lpHiL) * this.lp3400Coeff;
        this.lpHiR += (remR - this.lpHiR) * this.lp3400Coeff;
        const drumsL = remL - this.lpHiL;
        const drumsR = remR - this.lpHiR;

        // Exact zero-redundancy residual: other = orig - bass - drums - vocals
        const otherL = xL - bassL - drumsL - vocalEst;
        const otherR = xR - bassR - drumsR - vocalEst;

        mixL = drumsL * this.curGains.drums + bassL * this.curGains.bass + vocalEst * this.curGains.vocals + otherL * this.curGains.other;
        mixR = drumsR * this.curGains.drums + bassR * this.curGains.bass + vocalEst * this.curGains.vocals + otherR * this.curGains.other;
      }

      // 5ms click-free dual-generation crossfade envelope on seek/track-switch
      let env = 1.0;
      if (this.fadeCounter > 0) {
        this.fadeCounter -= 1;
        const half = this.fadeTotal * 0.5;
        if (this.fadeCounter > half) {
          env = (this.fadeCounter - half) / Math.max(1, half);
        } else {
          this.playGen = this.gen;
          env = 1.0 - this.fadeCounter / Math.max(1, half);
        }
      }

      outL[i] = this.softLimit(mixL * env);
      if (outR !== outL) outR[i] = this.softLimit(mixR * env);
    }
    return true;
  }
}
registerProcessor('meloharbor-stem-mixer', MeloHarborStemMixerProcessor);
`;

export function createStemMixerWorkletBlobUrl(): string {
  const blob = new Blob([WORKLET_PROCESSOR_SOURCE], { type: 'application/javascript' });
  return URL.createObjectURL(blob);
}

export async function createStemMixerNode(ctx: AudioContext): Promise<AudioWorkletNode | null> {
  if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') {
    return null;
  }
  const url = createStemMixerWorkletBlobUrl();
  try {
    await ctx.audioWorklet.addModule(url);
    return new AudioWorkletNode(ctx, 'meloharbor-stem-mixer', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    });
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
