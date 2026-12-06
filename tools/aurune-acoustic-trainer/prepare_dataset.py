# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
"""
prepare_dataset.py — Builds a deterministic multi-genre stereo audio benchmark dataset (48 kHz)
combining real workspace lossless WAV demo tracks (`apps/renderer/public/demo/*.wav`) with
acoustically calibrated synthetic mastering probes (vocal sibilance, EDM sub-punch, orchestral wide,
rock mid-dense, and 14kHz brickwall-truncated lossy pairs for Clari-Fi verification).
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np
import soundfile as sf
from scipy import signal

SR = 48000
CLIP_SEC = 4.0
CLIP_SAMPLES = int(SR * CLIP_SEC)


def _normalize_rms(x: np.ndarray, target_dbfs: float = -16.0) -> np.ndarray:
    rms = float(np.sqrt(np.mean(x * x) + 1e-12))
    target = 10.0 ** (target_dbfs / 20.0)
    y = x * (target / rms)
    peak = float(np.max(np.abs(y)) + 1e-12)
    if peak > 0.89:
        y = y * (0.89 / peak)
    return y.astype(np.float32)


def _load_real_demo_wavs(repo_root: Path) -> List[Tuple[str, np.ndarray]]:
    demo_dir = repo_root / "apps" / "renderer" / "public" / "demo"
    clips: List[Tuple[str, np.ndarray]] = []
    if not demo_dir.exists():
        return clips
    for wav_path in sorted(demo_dir.glob("*.wav")):
        try:
            data, sr = sf.read(str(wav_path), always_2d=True, dtype="float32")
            if data.shape[1] == 1:
                data = np.repeat(data, 2, axis=1)
            else:
                data = data[:, :2]
            if sr != SR:
                num = int(round(len(data) * SR / sr))
                data = signal.resample(data, num, axis=0).astype(np.float32)
            # Pick most energetic 4s window
            if len(data) >= CLIP_SAMPLES:
                start = max(0, (len(data) - CLIP_SAMPLES) // 3)
                seg = data[start : start + CLIP_SAMPLES]
            else:
                reps = int(math.ceil(CLIP_SAMPLES / max(1, len(data))))
                seg = np.tile(data, (reps, 1))[:CLIP_SAMPLES]
            clips.append((f"demo_{wav_path.stem}", _normalize_rms(seg, -15.5)))
        except Exception as exc:
            print(f"[prepare_dataset] Warning: skipped {wav_path.name}: {exc}")
    return clips


def _synth_mastering_probes() -> List[Tuple[str, np.ndarray]]:
    rng = np.random.default_rng(20261206)
    t = np.arange(CLIP_SAMPLES, dtype=np.float64) / SR
    probes: List[Tuple[str, np.ndarray]] = []

    # 1. Pop Vocal + Sibilance + Stereo Pad
    f0 = 220.0 * (1.0 + 0.03 * np.sin(2 * np.pi * 5.2 * t))
    phase = 2 * np.pi * np.cumsum(f0) / SR
    vocal = (
        0.55 * np.sin(phase)
        + 0.35 * np.sin(2 * phase)
        + 0.25 * np.sin(3 * phase)
        + 0.16 * np.sin(5 * phase)
        + 0.08 * np.sin(9 * phase)
    )
    # Periodic 6.8kHz sibilance bursts ("s/sh")
    sib_env = np.maximum(0.0, np.sin(2 * np.pi * 2.5 * t)) ** 12
    sos_sib = signal.butter(4, [5800, 8200], btype="bandpass", fs=SR, output="sos")
    sib = signal.sosfilt(sos_sib, rng.standard_normal(CLIP_SAMPLES)) * sib_env * 0.45
    pad_l = 0.22 * np.sin(2 * np.pi * 330.0 * t) + 0.14 * np.sin(2 * np.pi * 495.0 * t + 0.7)
    pad_r = 0.22 * np.sin(2 * np.pi * 331.4 * t + 0.9) + 0.14 * np.sin(2 * np.pi * 496.2 * t + 1.8)
    bass_line = 0.38 * np.sin(2 * np.pi * 73.4 * t) * (0.6 + 0.4 * np.sin(2 * np.pi * 2.0 * t))
    pop = np.stack([vocal + sib + pad_l + bass_line, vocal + sib + pad_r + bass_line], axis=1)
    probes.append(("synth_pop_vocal_sibilance", _normalize_rms(pop, -15.0)))

    # 2. EDM Sub-Bass Kick + Crisp Snare Transient + Wide Supersaw
    beat_phase = (t * 2.1) % 1.0  # 126 BPM
    kick_env = np.exp(-beat_phase * 14.0)
    kick_freq = 48.0 + 115.0 * np.exp(-beat_phase * 38.0)
    kick = np.sin(2 * np.pi * np.cumsum(kick_freq) / SR) * kick_env * 0.95
    snare_phase = ((t * 2.1) + 0.5) % 1.0
    snare_env = np.exp(-snare_phase * 28.0)
    snare = (0.35 * np.sin(2 * np.pi * 195.0 * t) + 0.65 * rng.standard_normal(CLIP_SAMPLES)) * snare_env
    sos_saw = signal.butter(2, [300, 14000], btype="bandpass", fs=SR, output="sos")
    saw_l = signal.sosfilt(sos_saw, np.sin(2 * np.pi * 440.0 * t) + 0.5 * np.sin(2 * np.pi * 882.0 * t)) * 0.28
    saw_r = signal.sosfilt(sos_saw, np.sin(2 * np.pi * 442.5 * t + 1.1) + 0.5 * np.sin(2 * np.pi * 879.0 * t + 2.0)) * 0.28
    edm = np.stack([kick + snare * 0.55 + saw_l, kick + snare * 0.55 + saw_r], axis=1)
    probes.append(("synth_edm_sub_punch", _normalize_rms(edm, -14.0)))

    # 3. Wide Orchestral / Acoustic Broadband + Pink Noise Sheen
    pink_b = [0.049922035, -0.095993537, 0.050612699, -0.004408786]
    pink_a = [1.0, -2.494956002, 2.017265875, -0.522189400]
    pink_l = signal.lfilter(pink_b, pink_a, rng.standard_normal(CLIP_SAMPLES))
    pink_r = signal.lfilter(pink_b, pink_a, rng.standard_normal(CLIP_SAMPLES))
    # Correlate ~0.68 for realistic acoustic room stereo
    orch_l = 0.72 * pink_l + 0.35 * pink_r + 0.25 * np.sin(2 * np.pi * 65.4 * t)
    orch_r = 0.72 * pink_r + 0.35 * pink_l + 0.25 * np.sin(2 * np.pi * 65.4 * t)
    orch = np.stack([orch_l, orch_r], axis=1)
    probes.append(("synth_broadband_acoustic", _normalize_rms(orch, -16.0)))

    # 4. Mud-Heavy Rock Mix (intentional 220-320Hz buildup + sharp hi-hat)
    sos_mud = signal.butter(2, [190, 340], btype="bandpass", fs=SR, output="sos")
    mud = signal.sosfilt(sos_mud, rng.standard_normal(CLIP_SAMPLES)) * 0.65
    hat_env = np.exp(-((t * 8.0) % 1.0) * 45.0)
    sos_hat = signal.butter(3, [7500, 16500], btype="bandpass", fs=SR, output="sos")
    hat_l = signal.sosfilt(sos_hat, rng.standard_normal(CLIP_SAMPLES)) * hat_env * 0.4
    hat_r = signal.sosfilt(sos_hat, rng.standard_normal(CLIP_SAMPLES)) * hat_env * 0.4
    rock = np.stack([mud + hat_l + kick * 0.5, mud * 0.92 + hat_r + kick * 0.5], axis=1)
    probes.append(("synth_rock_mud_heavy", _normalize_rms(rock, -15.0)))

    # 5. Simulated 128kbps MP3 Degraded Pair (brickwall 13.8kHz lowpass for Clari-Fi testing)
    sos_lp14 = signal.butter(8, 13800, btype="lowpass", fs=SR, output="sos")
    degraded = signal.sosfilt(sos_lp14, orch, axis=0)
    probes.append(("synth_lossy_128k_14khz", _normalize_rms(degraded, -16.0)))

    return probes


def prepare_all(out_dir: Path, repo_root: Path) -> Dict[str, object]:
    out_dir.mkdir(parents=True, exist_ok=True)
    clips = _load_real_demo_wavs(repo_root) + _synth_mastering_probes()
    manifest: List[Dict[str, object]] = []
    for name, audio in clips:
        wav_out = out_dir / f"{name}.wav"
        sf.write(str(wav_out), audio, SR, subtype="PCM_24")
        manifest.append(
            {
                "name": name,
                "path": str(wav_out),
                "sampleRate": SR,
                "samples": int(audio.shape[0]),
                "channels": int(audio.shape[1]),
                "isLossyProbe": "lossy" in name,
            }
        )
    meta = {"sampleRate": SR, "clipSec": CLIP_SEC, "clips": manifest}
    (out_dir / "dataset_manifest.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[prepare_dataset] Ready {len(manifest)} stereo 48kHz clips in {out_dir}")
    return meta


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    repo = here.parent.parent
    prepare_all(here / "dataset_cache", repo)
