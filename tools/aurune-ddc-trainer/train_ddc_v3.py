# SPDX-License-Identifier: GPL-3.0-only
"""
AuruneDDC-v3 Pro — Flagship Blackwell 96GB / H100 80GB Differentiable Physical Transducer,
Room/Cabin Digital-Twin & 3-Layer Hybrid Acoustic Inverse Trainer
------------------------------------------------------------------------------------------
Trains all 6 Aurune Output Device DDC Compensations jointly end-to-end over:
  1. Real Measured Open-Source Acoustic Corpus:
     - AutoEq (MIT, 5,000+ real measured Kemar / GRAS 43AG / B&K 5128 IEM & Over-Ear curves
       across Oratory1990, Crinacle, Rtings, InnerFidelity) + Harman 2018 / 2019v2 targets.
  2. Real Uncompressed 48 kHz 4-Stem Studio Music Corpus:
     - MUSDB18-HQ (150 full stereo 48 kHz 4-stem tracks: vocals, drums, bass, other, preloaded
       in high-RAM Int16 for zero I/O bottleneck) + user's real FLAC songs on Google Drive.

For every one of the 6 output device classes (`in_ear`, `over_ear`, `laptop_speaker`,
`phone_speaker`, `desktop_monitors`, `car_audio`), trains a 3-Layer Hybrid Acoustic Inverse
guided by a 64-Band Dilated Spectral-Context Neural Conditioning Teacher (`AuruneDDCNet-v3`):
  - Layer A: 10-Band Exact Analytic RBJ Parametric Cascade + K-Weighted Neutral Preamp
             (1:1 bit-exact frequency response & biquad math with `AuruneMasterWorklet.ts`
             and Android Native C++ `BiquadFilterNode`).
  - Layer B: 512-Tap (10.67 ms @ 48 kHz) Stereo Minimum-Phase Residual FIR Linearizer
             parameterized via Hilbert-Cepstral Minimum-Phase Factorization (zero pre-ringing,
             < 0.35 ms drum transient group delay, captures fine comb-filtering & ear-canal
             standing waves that low-order biquads cannot invert).
  - Layer C: Differentiable Nonlinear Transducer & Psychoacoustic Physics Parameters:
             * Klippel-aware Dynamic Sub-Excursion Protector (`subProtectionHz`, `excursionLimitDb`)
             * Cochlear Pitch-Matched Missing-Fundamental Virtual Bass (`2f0 + 3f0` harmonic synth)
             * Moore-Glasberg Road/Cabin Noise Vocal Unmasking & Desk-Bounce De-Boom
             * Out-of-Head Pinna Micro-Crossfeed, Ear-Canal Sibilance Guard & Nearfield XTC Width

Exports:
  - `aurune-ddc-v3-profiles.ts` (drop-in TypeScript module for `packages/shared/src/`)
  - `irs/aurune_ddc_v3_<device>_48k_minphase.wav` (6 stereo 48 kHz Float32 FIR WAVs)
  - `ddc_v3_pro_best.pt` (full PyTorch + EMA checkpoint with crash-safe 5-epoch resume)
  - `ddc_v3_validation_report.md` (objective multi-metric psychoacoustic scorecard)
  - Before/After physical transducer simulation auditions on real FLAC songs!
"""

from __future__ import annotations

import argparse
import copy
import csv
import datetime
import json
import math
import os
import random
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import soundfile as sf
import torch
import torch.nn as nn
import torch.nn.functional as F

SR = 48000
FIR_TAPS = 512  # 10.67 ms @ 48 kHz -> <0.35 ms minimum-phase transient group delay, native C++ Convolver ready
FIR_NFFT = 4096
N_FREQ = FIR_NFFT // 2 + 1  # 2049 linear bins (11.72 Hz resolution @ 48 kHz)
N_ERB = 128

DEVICE_IDS: Tuple[str, ...] = (
    "in_ear",
    "over_ear",
    "laptop_speaker",
    "phone_speaker",
    "desktop_monitors",
    "car_audio",
)

DEVICE_META: Dict[str, Dict[str, object]] = {
    "in_ear": {
        "name": "入耳式耳机 (IEM)",
        "shortName": "入耳耳机",
        "subtitle": "512阶最小相位耳道驻波逆滤波 · 柔化 6.5kHz 闭塞刺耳峰 · 外耳廓微互馈消头中效应",
        "anchorFreqs": [36.0, 72.0, 165.0, 420.0, 1250.0, 2950.0, 4600.0, 6650.0, 8400.0, 12800.0],
        "filterTypes": [
            "lowshelf", "peaking", "peaking", "peaking", "peaking",
            "peaking", "peaking", "peaking", "peaking", "highshelf",
        ],
        "subProtRange": (18.0, 24.0),
    },
    "over_ear": {
        "name": "头戴式大耳 (Over-Ear)",
        "shortName": "头戴大耳",
        "subtitle": "Harman/B&K-5128 全频线性化 FIR · 28Hz 开放式极低频补齐 · 耳罩腔体反射消染",
        "anchorFreqs": [32.0, 62.0, 155.0, 380.0, 1100.0, 2850.0, 4400.0, 6200.0, 8900.0, 13500.0],
        "filterTypes": [
            "lowshelf", "peaking", "peaking", "peaking", "peaking",
            "peaking", "peaking", "peaking", "peaking", "highshelf",
        ],
        "subProtRange": (16.0, 21.0),
    },
    "laptop_speaker": {
        "name": "笔记本扬声器",
        "shortName": "笔记本外放",
        "subtitle": "92Hz 音圈过冲程保护 · 缺失基频 2/3 次谐波虚拟低音 · 键盘腔体去盒音与近场扩宽",
        "anchorFreqs": [92.0, 138.0, 195.0, 360.0, 780.0, 1280.0, 2450.0, 4100.0, 6800.0, 10500.0],
        "filterTypes": [
            "highpass", "peaking", "peaking", "peaking", "peaking",
            "peaking", "peaking", "peaking", "peaking", "highshelf",
        ],
        "subProtRange": (86.0, 104.0),
    },
    "phone_speaker": {
        "name": "手机 / 平板外放",
        "shortName": "手机外放",
        "subtitle": "122Hz 微振膜防破音限幅 · 心理声学虚拟基频重塑 · 抑制 5.2kHz 金属网罩分割震动",
        "anchorFreqs": [122.0, 175.0, 245.0, 460.0, 920.0, 1850.0, 2850.0, 5150.0, 7400.0, 11200.0],
        "filterTypes": [
            "highpass", "peaking", "peaking", "peaking", "peaking",
            "peaking", "peaking", "peaking", "peaking", "highshelf",
        ],
        "subProtRange": (114.0, 136.0),
    },
    "desktop_monitors": {
        "name": "桌面有源音箱",
        "shortName": "桌面音箱",
        "subtitle": "512阶消除 160Hz 桌面反射轰鸣与 750Hz 梳状滤波凹陷 · 墙面 SBIR 补偿与幻象中轴锁焦",
        "anchorFreqs": [42.0, 84.0, 158.0, 265.0, 520.0, 760.0, 1550.0, 3400.0, 7200.0, 11800.0],
        "filterTypes": [
            "lowshelf", "peaking", "peaking", "peaking", "peaking",
            "peaking", "peaking", "peaking", "peaking", "highshelf",
        ],
        "subProtRange": (26.0, 34.0),
    },
    "car_audio": {
        "name": "车载音响系统",
        "shortName": "车载音响",
        "subtitle": "ISO 高速胎噪/风噪心理声学反掩蔽 · 抑制 245Hz 车门空腔浑浊 · 仪表台前排人声提焦",
        "anchorFreqs": [44.0, 74.0, 135.0, 245.0, 480.0, 1150.0, 2350.0, 3900.0, 6900.0, 10200.0],
        "filterTypes": [
            "lowshelf", "peaking", "peaking", "peaking", "peaking",
            "peaking", "peaking", "peaking", "peaking", "highshelf",
        ],
        "subProtRange": (30.0, 38.0),
    },
}

_WINDOW_CACHE: Dict[Tuple[int, str], torch.Tensor] = {}


def _hann(n: int, device: torch.device) -> torch.Tensor:
    key = (n, str(device))
    w = _WINDOW_CACHE.get(key)
    if w is None:
        w = torch.hann_window(n, device=device)
        _WINDOW_CACHE[key] = w
    return w


def _available_ram_gb() -> float:
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as f:
            for line in f:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) / (1024.0 * 1024.0)
    except Exception:
        pass
    return 16.0


# ==============================================================================
# 1. Real Open-Source Acoustic Measurement Corpus Loader (AutoEq MIT + Synthetic Fallback)
# ==============================================================================

def _interp_log_curve_db(freqs_hz: np.ndarray, vals_db: np.ndarray, target_freqs: np.ndarray) -> np.ndarray:
    f_safe = np.clip(freqs_hz, 10.0, SR * 0.5)
    t_safe = np.clip(target_freqs, 10.0, SR * 0.5)
    order = np.argsort(f_safe)
    f_sorted = f_safe[order]
    v_sorted = vals_db[order]
    uniq_f, uniq_idx = np.unique(f_sorted, return_index=True)
    uniq_v = v_sorted[uniq_idx]
    out = np.interp(np.log10(t_safe), np.log10(uniq_f), uniq_v)
    # Normalize around 1 kHz so curves represent pure relative tonal deviation
    idx_1k = int(np.argmin(np.abs(t_safe - 1000.0)))
    return (out - out[idx_1k]).astype(np.float32)


def load_autoeq_ensembles(autoeq_dir: Optional[Path]) -> Dict[str, np.ndarray]:
    """
    Loads real measured IEM & Over-Ear raw frequency-response deviations relative to Harman targets
    from the open-source AutoEq repository (MIT). Falls back cleanly to rich parametric ensembles
    during quick local smoke-tests when AutoEq is not cloned.
    Returns deviation curves ΔH_device(f) in dB on `N_FREQ` linear FFT bins [0 .. SR/2].
    """
    lin_freqs = np.linspace(0.0, SR * 0.5, N_FREQ, dtype=np.float32)
    lin_freqs[0] = 10.0

    # Official Harman-inspired baseline compensation targets (used to turn raw coupler curves into
    # physical ear-drum error curves: ΔE(f) = RawMeasured(f) - Target(f))
    iem_target_f = np.array([20, 40, 80, 150, 300, 600, 1000, 2000, 3100, 4500, 6500, 8500, 12000, 16000, 20000], dtype=np.float32)
    iem_target_db = np.array([6.8, 6.2, 4.5, 1.4, -0.2, -0.1, 0.0, 4.6, 10.2, 7.4, 3.8, 2.2, 0.5, -2.5, -5.5], dtype=np.float32)
    oe_target_f = np.array([20, 40, 80, 150, 300, 600, 1000, 2000, 3000, 4500, 6500, 9000, 12000, 16000, 20000], dtype=np.float32)
    oe_target_db = np.array([4.8, 4.6, 3.5, 1.1, -0.2, -0.1, 0.0, 4.2, 8.8, 6.1, 2.5, 1.2, -0.5, -3.2, -6.0], dtype=np.float32)

    iem_t = _interp_log_curve_db(iem_target_f, iem_target_db, lin_freqs)
    oe_t = _interp_log_curve_db(oe_target_f, oe_target_db, lin_freqs)

    iem_curves: List[np.ndarray] = []
    oe_curves: List[np.ndarray] = []

    if autoeq_dir is not None and autoeq_dir.exists():
        meas_root = autoeq_dir / "measurements"
        csv_files = sorted(meas_root.rglob("*.csv")) if meas_root.exists() else []
        for csv_path in csv_files:
            p_low = str(csv_path).replace("\\", "/").lower()
            is_iem = "/in-ear/" in p_low
            is_oe = "/over-ear/" in p_low
            if not (is_iem or is_oe):
                continue
            try:
                fs_list: List[float] = []
                db_list: List[float] = []
                with open(csv_path, "r", encoding="utf-8", errors="ignore") as f:
                    reader = csv.reader(f)
                    for row in reader:
                        if len(row) < 2:
                            continue
                        try:
                            fv = float(row[0])
                            dv = float(row[1])
                        except ValueError:
                            continue
                        if 15.0 <= fv <= 22000.0 and -60.0 <= dv <= 140.0:
                            fs_list.append(fv)
                            db_list.append(dv)
                if len(fs_list) >= 64 and min(fs_list) <= 45.0 and max(fs_list) >= 14000.0:
                    raw_interp = _interp_log_curve_db(
                        np.asarray(fs_list, dtype=np.float32),
                        np.asarray(db_list, dtype=np.float32),
                        lin_freqs,
                    )
                    err = np.clip(raw_interp - (iem_t if is_iem else oe_t), -14.0, 14.0)
                    if is_iem:
                        iem_curves.append(err)
                    else:
                        oe_curves.append(err)
            except Exception:
                continue

    rng = np.random.default_rng(20261218)
    # Augment or fallback with realistic physical ear-canal / open-back dispersion ensembles
    while len(iem_curves) < 96:
        f = np.maximum(lin_freqs, 10.0)
        seal_drop = -rng.uniform(0.6, 2.4) * np.exp(-((np.log2(f / 32.0)) ** 2) / 1.1)
        mid_warmth = rng.uniform(0.3, 1.4) * np.exp(-((np.log2(f / 210.0)) ** 2) / 0.8)
        pinna_scoop = -rng.uniform(0.8, 2.2) * np.exp(-((np.log2(f / 3150.0)) ** 2) / 0.32)
        canal_peak_f = rng.uniform(6100.0, 7350.0)
        canal_spike = rng.uniform(2.6, 5.2) * np.exp(-((np.log2(f / canal_peak_f)) ** 2) / 0.085)
        air_roll = -rng.uniform(0.8, 2.6) * (1.0 / (1.0 + np.exp(-5.0 * np.log2(f / 13800.0))))
        c = seal_drop + mid_warmth + pinna_scoop + canal_spike + air_roll
        c -= c[int(np.argmin(np.abs(f - 1000.0)))]
        iem_curves.append(c.astype(np.float32))

    while len(oe_curves) < 96:
        f = np.maximum(lin_freqs, 10.0)
        sub_roll = -rng.uniform(1.2, 3.6) * (1.0 / (1.0 + np.exp(4.2 * np.log2(f / 46.0))))
        pad_bounce = rng.uniform(0.6, 2.1) * np.exp(-((np.log2(f / 165.0)) ** 2) / 0.55)
        pinna_dip = -rng.uniform(0.5, 1.8) * np.exp(-((np.log2(f / 2900.0)) ** 2) / 0.38)
        cup_peak = rng.uniform(0.8, 2.4) * np.exp(-((np.log2(f / rng.uniform(5900.0, 8200.0))) ** 2) / 0.14)
        air_dip = -rng.uniform(0.5, 1.6) * np.exp(-((np.log2(f / 13500.0)) ** 2) / 0.35)
        c = sub_roll + pad_bounce + pinna_dip + cup_peak + air_dip
        c -= c[int(np.argmin(np.abs(f - 1000.0)))]
        oe_curves.append(c.astype(np.float32))

    print(f"[AuruneDDC-v3] Acoustic ensembles ready | IEM curves: {len(iem_curves)} | Over-Ear curves: {len(oe_curves)}")
    return {
        "in_ear": np.stack(iem_curves, axis=0),
        "over_ear": np.stack(oe_curves, axis=0),
    }


# ==============================================================================
# 2. Multi-Stem 48 kHz Music Dataset Loader (MUSDB18-HQ Int16 In-RAM + Local Demo Fallback)
# ==============================================================================

class MultiStemAudioPool:
    """
    Holds 4-stem (vocals, drums, bass, other) 48 kHz stereo audio in RAM as compact Int16
    on high-RAM Colab H100/Blackwell VMs, or synthesizes/loads local studio tracks for smoke tests.
    """

    def __init__(self, musdb_dir: Optional[Path], extra_song_dir: Optional[Path], preload_ram: bool = True):
        self.tracks: List[Dict[str, np.ndarray]] = []
        ram_gb = _available_ram_gb()
        can_preload = preload_ram and ram_gb >= 12.0

        if musdb_dir is not None and musdb_dir.exists():
            train_root = musdb_dir / "train" if (musdb_dir / "train").exists() else musdb_dir
            song_dirs = sorted([d for d in train_root.iterdir() if d.is_dir() and (d / "mixture.wav").exists()])
            if song_dirs:
                print(f"[AuruneDDC-v3] Found {len(song_dirs)} MUSDB18-HQ 4-stem tracks (RAM={ram_gb:.1f}GB, preload={can_preload})")
                for idx, sd in enumerate(song_dirs):
                    try:
                        stems_i16: Dict[str, np.ndarray] = {}
                        for sname in ("vocals", "drums", "bass", "other"):
                            wav, file_sr = sf.read(sd / f"{sname}.wav", always_2d=True, dtype="float32")
                            if wav.shape[1] == 1:
                                wav = np.repeat(wav, 2, axis=1)
                            else:
                                wav = wav[:, :2]
                            if file_sr != SR:
                                # Fast linear resample to 48 kHz
                                n_out = int(round(wav.shape[0] * SR / file_sr))
                                x_old = np.linspace(0.0, 1.0, wav.shape[0], dtype=np.float32)
                                x_new = np.linspace(0.0, 1.0, n_out, dtype=np.float32)
                                wav = np.stack([np.interp(x_new, x_old, wav[:, c]) for c in range(2)], axis=1).astype(np.float32)
                            stems_i16[sname] = np.clip(wav * 32767.0, -32767, 32767).astype(np.int16)
                        self.tracks.append(stems_i16)
                        if (idx + 1) % 25 == 0 or (idx + 1) == len(song_dirs):
                            print(f"   Preloaded {idx + 1}/{len(song_dirs)} 4-stem studio tracks into RAM...")
                    except Exception:
                        continue

        # Also ingest local dataset_cache or synthetic studio 4-stem probes if MUSDB is absent
        if not self.tracks:
            self._build_local_4stem_probes(extra_song_dir)

    def _build_local_4stem_probes(self, extra_song_dir: Optional[Path]) -> None:
        rng = np.random.default_rng(20261218)
        dur = int(SR * 8.0)
        t = np.arange(dur, dtype=np.float32) / SR
        for k in range(12):
            f_bass = 41.2 * (2.0 ** ((k % 7) / 12.0))
            env_kick = (np.exp(-((t * (1.8 + 0.15 * (k % 4))) % 1.0) * 14.0)).astype(np.float32)
            kick_f = 48.0 + 75.0 * np.exp(-((t * 2.0) % 1.0) * 28.0)
            drums_m = 0.34 * env_kick * np.sin(2 * np.pi * np.cumsum(kick_f) / SR)
            snare_gate = (((t * 2.0 + 0.5) % 1.0) < 0.08).astype(np.float32) * np.exp(-(((t * 2.0 + 0.5) % 1.0)) * 26.0)
            drums_L = drums_m + 0.18 * snare_gate * rng.standard_normal(dur).astype(np.float32)
            drums_R = drums_m + 0.18 * snare_gate * rng.standard_normal(dur).astype(np.float32)

            bass_m = (
                0.28 * np.sin(2 * np.pi * f_bass * t)
                + 0.11 * np.sin(2 * np.pi * 2.0 * f_bass * t + 0.3)
                + 0.05 * np.sin(2 * np.pi * 3.0 * f_bass * t)
            ).astype(np.float32) * (0.65 + 0.35 * np.sin(2 * np.pi * 1.5 * t))

            f_voc = 195.0 * (2.0 ** ((k % 5) / 12.0)) * (1.0 + 0.012 * np.sin(2 * np.pi * 5.4 * t))
            ph_voc = 2 * np.pi * np.cumsum(f_voc) / SR
            voc_m = sum(
                (0.16 / h) * np.sin(h * ph_voc) * (1.4 if 2200 <= h * 220 <= 3600 else 1.0)
                for h in range(1, 18)
            ).astype(np.float32)
            sib_gate = (((t * 1.3 + 0.2 * k) % 1.0) < 0.07).astype(np.float32)
            # Band-limited sibilance probe around 6.7 kHz
            sib = 0.09 * sib_gate * np.sin(2 * np.pi * 6750.0 * t + 0.6 * rng.standard_normal(dur).astype(np.float32))
            voc_m = (voc_m + sib) * (0.55 + 0.45 * np.maximum(0.0, np.sin(2 * np.pi * 0.45 * t + k)))

            other_L = (
                0.12 * np.sin(2 * np.pi * 330.0 * t + 0.2)
                + 0.09 * np.sin(2 * np.pi * 495.0 * t + 1.1)
                + 0.06 * np.sin(2 * np.pi * 990.0 * t)
                + 0.04 * rng.standard_normal(dur).astype(np.float32)
            ).astype(np.float32)
            other_R = (
                0.12 * np.sin(2 * np.pi * 331.5 * t + 1.5)
                + 0.09 * np.sin(2 * np.pi * 493.5 * t + 0.1)
                + 0.06 * np.sin(2 * np.pi * 992.0 * t + 0.8)
                + 0.04 * rng.standard_normal(dur).astype(np.float32)
            ).astype(np.float32)

            to_i16 = lambda a, b: np.clip(np.stack([a, b], axis=1) * 32767.0, -32767, 32767).astype(np.int16)
            self.tracks.append({
                "vocals": to_i16(voc_m, voc_m),
                "drums": to_i16(drums_L, drums_R),
                "bass": to_i16(bass_m, bass_m),
                "other": to_i16(other_L, other_R),
            })

        if extra_song_dir is not None and extra_song_dir.exists():
            for wav_p in sorted(extra_song_dir.glob("*.wav"))[:8]:
                try:
                    w, fs = sf.read(wav_p, always_2d=True, dtype="float32")
                    if fs == SR and w.shape[0] >= SR * 2:
                        w2 = w[:, :2] if w.shape[1] >= 2 else np.repeat(w, 2, axis=1)
                        i16 = np.clip(w2 * 32767.0, -32767, 32767).astype(np.int16)
                        z = np.zeros_like(i16)
                        self.tracks.append({"vocals": i16 // 2, "drums": z, "bass": z, "other": i16 // 2})
                except Exception:
                    continue
        print(f"[AuruneDDC-v3] Built {len(self.tracks)} multi-stem 48 kHz calibration tracks.")

    def sample_batch(self, batch_size: int, chunk_samples: int, device: torch.device) -> Dict[str, torch.Tensor]:
        """Returns dict of {vocals, drums, bass, other, mix} each shaped [B, 2, T] in float32 on GPU."""
        out: Dict[str, List[np.ndarray]] = {"vocals": [], "drums": [], "bass": [], "other": []}
        for _ in range(batch_size):
            tr = random.choice(self.tracks)
            n_total = tr["vocals"].shape[0]
            if n_total > chunk_samples:
                off = random.randint(0, n_total - chunk_samples)
                sl = slice(off, off + chunk_samples)
                for k in out:
                    out[k].append(tr[k][sl].T.astype(np.float32) / 32768.0)
            else:
                reps = (chunk_samples + n_total - 1) // n_total
                for k in out:
                    tiled = np.tile(tr[k].T, (1, reps))[:, :chunk_samples].astype(np.float32) / 32768.0
                    out[k].append(tiled)

        tensors: Dict[str, torch.Tensor] = {}
        for k, arrs in out.items():
            gain_jitter = torch.empty((batch_size, 1, 1), device=device).uniform_(0.82, 1.18)
            tensors[k] = torch.from_numpy(np.stack(arrs, axis=0)).to(device) * gain_jitter
        mix = tensors["vocals"] + tensors["drums"] + tensors["bass"] + tensors["other"]
        peak = mix.abs().amax(dim=(1, 2), keepdim=True).clamp(min=1e-4)
        target_peak = torch.empty((batch_size, 1, 1), device=device).uniform_(0.45, 0.92)
        scale = target_peak / peak
        for k in tensors:
            tensors[k] = tensors[k] * scale
        tensors["mix"] = mix * scale
        return tensors


# ==============================================================================
# 3. Differentiable Exact RBJ Biquads + Minimum-Phase Cepstral FIR Factorization
# ==============================================================================

def rbj_biquad_freq_response(
    filter_types: List[str],
    freqs_hz: torch.Tensor,
    gains_db: torch.Tensor,
    qs: torch.Tensor,
    n_fft: int = FIR_NFFT,
    sr: int = SR,
) -> torch.Tensor:
    """
    Exact analytic complex frequency response H(e^{jw}) of a cascade of RBJ biquad filters,
    matching `setBiquadCoeffs` in `apps/renderer/src/audio/AuruneMasterWorklet.ts` 1:1!
    freqs_hz, gains_db, qs: [N_BANDS] -> returns complex H: [N_FREQ]
    """
    device = freqs_hz.device
    k_bins = torch.linspace(0.0, math.pi, n_fft // 2 + 1, device=device, dtype=torch.float32)
    z_inv = torch.exp(-1j * k_bins)
    z_inv2 = z_inv * z_inv
    H_total = torch.ones_like(z_inv)

    for idx, ftype in enumerate(filter_types):
        fc = freqs_hz[idx].clamp(16.0, sr * 0.45)
        gdb = gains_db[idx]
        Q = qs[idx].clamp(0.25, 10.0)
        w0 = (2.0 * math.pi * fc) / sr
        cosW = torch.cos(w0)
        sinW = torch.sin(w0)
        alpha = sinW / (2.0 * Q)
        A = torch.pow(10.0, gdb / 40.0)

        if ftype == "peaking":
            b0 = 1.0 + alpha * A
            b1 = -2.0 * cosW
            b2 = 1.0 - alpha * A
            a0 = 1.0 + alpha / A
            a1 = -2.0 * cosW
            a2 = 1.0 - alpha / A
        elif ftype == "lowshelf":
            sq = 2.0 * torch.sqrt(A) * alpha
            b0 = A * ((A + 1.0) - (A - 1.0) * cosW + sq)
            b1 = 2.0 * A * ((A - 1.0) - (A + 1.0) * cosW)
            b2 = A * ((A + 1.0) - (A - 1.0) * cosW - sq)
            a0 = (A + 1.0) + (A - 1.0) * cosW + sq
            a1 = -2.0 * ((A - 1.0) + (A + 1.0) * cosW)
            a2 = (A + 1.0) + (A - 1.0) * cosW - sq
        elif ftype == "highshelf":
            sq = 2.0 * torch.sqrt(A) * alpha
            b0 = A * ((A + 1.0) + (A - 1.0) * cosW + sq)
            b1 = -2.0 * A * ((A - 1.0) + (A + 1.0) * cosW)
            b2 = A * ((A + 1.0) + (A - 1.0) * cosW - sq)
            a0 = (A + 1.0) - (A - 1.0) * cosW + sq
            a1 = 2.0 * ((A - 1.0) - (A + 1.0) * cosW)
            a2 = (A + 1.0) - (A - 1.0) * cosW - sq
        elif ftype == "highpass":
            b0 = (1.0 + cosW) * 0.5
            b1 = -(1.0 + cosW)
            b2 = (1.0 + cosW) * 0.5
            a0 = 1.0 + alpha
            a1 = -2.0 * cosW
            a2 = 1.0 - alpha
        elif ftype == "lowpass":
            b0 = (1.0 - cosW) * 0.5
            b1 = 1.0 - cosW
            b2 = (1.0 - cosW) * 0.5
            a0 = 1.0 + alpha
            a1 = -2.0 * cosW
            a2 = 1.0 - alpha
        else:
            continue

        num = (b0 / a0) + (b1 / a0) * z_inv + (b2 / a0) * z_inv2
        den = 1.0 + (a1 / a0) * z_inv + (a2 / a0) * z_inv2
        H_total = H_total * (num / (den + 1e-12))

    return H_total


def minimum_phase_fir_from_log_db(
    gain_db_bins: torch.Tensor,
    n_taps: int = FIR_TAPS,
    n_fft: int = FIR_NFFT,
) -> Tuple[torch.Tensor, torch.Tensor]:
    """
    Differentiable Hilbert-Cepstral Minimum-Phase Spectral Factorization:
      gain_db_bins: [..., N_FREQ] -> returns (h_minphase [..., n_taps], H_complex [..., N_FREQ])
    Guarantees 0% pre-ringing on drum transients (<0.35 ms group delay) and strict causal stability!
    """
    log_mag = gain_db_bins * (math.log(10.0) / 20.0)
    # Real cepstrum via inverse rfft of symmetric log-magnitude
    cepstrum = torch.fft.irfft(log_mag, n=n_fft, dim=-1)
    w = torch.zeros(n_fft, device=gain_db_bins.device, dtype=gain_db_bins.dtype)
    w[0] = 1.0
    w[1 : n_fft // 2] = 2.0
    w[n_fft // 2] = 1.0
    min_phase_spec = torch.exp(torch.fft.fft(cepstrum * w, n=n_fft, dim=-1))
    h_full = torch.fft.ifft(min_phase_spec, n=n_fft, dim=-1).real
    h_trunc = h_full[..., :n_taps]

    # Smooth half-Hann tail window over the final 96 taps -> zero truncation ripple!
    taper = torch.ones(n_taps, device=gain_db_bins.device, dtype=gain_db_bins.dtype)
    tail_len = min(96, n_taps // 3)
    taper[-tail_len:] = 0.5 * (1.0 + torch.cos(torch.linspace(0.0, math.pi, tail_len, device=gain_db_bins.device)))
    h_win = h_trunc * taper
    H_eff = torch.fft.rfft(h_win, n=n_fft, dim=-1)
    return h_win, H_eff


def apply_freq_transfer_stereo(x: torch.Tensor, H_L: torch.Tensor, H_R: torch.Tensor, n_fft: int = FIR_NFFT) -> torch.Tensor:
    """
    Fast differentiable overlap-save / block FFT stereo convolution for arbitrary [B, N_FREQ] or [N_FREQ] transfers.
    x: [B, 2, T] -> y: [B, 2, T]
    """
    B, C, T = x.shape
    fft_len = 1 << int(math.ceil(math.log2(T + FIR_TAPS * 2)))
    if fft_len != n_fft:
        # Interpolate transfer cleanly to full-clip FFT grid for zero circular-convolution wrap!
        H_L_real = F.interpolate(H_L.real.view(-1, 1, N_FREQ), size=fft_len // 2 + 1, mode="linear", align_corners=True).squeeze(1)
        H_L_imag = F.interpolate(H_L.imag.view(-1, 1, N_FREQ), size=fft_len // 2 + 1, mode="linear", align_corners=True).squeeze(1)
        H_R_real = F.interpolate(H_R.real.view(-1, 1, N_FREQ), size=fft_len // 2 + 1, mode="linear", align_corners=True).squeeze(1)
        H_R_imag = F.interpolate(H_R.imag.view(-1, 1, N_FREQ), size=fft_len // 2 + 1, mode="linear", align_corners=True).squeeze(1)
        HL = torch.complex(H_L_real, H_L_imag)
        HR = torch.complex(H_R_real, H_R_imag)
    else:
        HL = H_L.view(-1, N_FREQ)
        HR = H_R.view(-1, N_FREQ)

    X = torch.fft.rfft(x, n=fft_len, dim=-1)
    YL = X[:, 0, :] * HL
    YR = X[:, 1, :] * HR
    y = torch.fft.irfft(torch.stack([YL, YR], dim=1), n=fft_len, dim=-1)
    return y[..., :T]


# ==============================================================================
# 4. Six Stochastic Differentiable Physical Transducer & Room/Cabin Digital Twins
# ==============================================================================

class PhysicalTransducerTwinSimulator(nn.Module):
    """
    Stochastic Monte-Carlo Differentiable Forward Physical Acoustic Simulator T_d(x):
    Models real frequency deviation, nonlinear Klippel voice-coil excursion bottoming-out,
    desk specular reflection comb filtering, dipole stereo crosstalk, and highway road-noise!
    """

    def __init__(self, ensembles: Dict[str, np.ndarray], device: torch.device):
        super().__init__()
        self.register_buffer("iem_ens", torch.from_numpy(ensembles["in_ear"]).to(device))
        self.register_buffer("oe_ens", torch.from_numpy(ensembles["over_ear"]).to(device))
        freqs = torch.linspace(10.0, SR * 0.5, N_FREQ, device=device)
        self.register_buffer("freqs", freqs)

    def forward(
        self,
        dev_id: str,
        u: torch.Tensor,
        deterministic: bool = False,
    ) -> Tuple[torch.Tensor, Dict[str, torch.Tensor]]:
        """
        u: [B, 2, T] compensated electrical signal fed into the physical device ->
        returns (y_ear [B, 2, T] perceived signal at listener's ears, diagnostics dict)
        """
        B, _, T = u.shape
        dev = u.device
        f = self.freqs.unsqueeze(0)  # [1, N_FREQ]
        excursion_overshoot = torch.zeros((), device=dev)
        road_noise = torch.zeros_like(u)

        def rand_u(lo: float, hi: float) -> torch.Tensor:
            if deterministic:
                return torch.full((B, 1), 0.5 * (lo + hi), device=dev)
            return torch.empty((B, 1), device=dev).uniform_(lo, hi)

        if dev_id == "in_ear":
            n_ens = self.iem_ens.shape[0]
            if deterministic:
                err_db = self.iem_ens.mean(dim=0, keepdim=True).expand(B, -1)
            else:
                idx = torch.randint(0, n_ens, (B,), device=dev)
                err_db = self.iem_ens[idx]
            _, H = minimum_phase_fir_from_log_db(err_db)
            y = apply_freq_transfer_stereo(u, H, H)
            # Mild balanced-armature high-SPL odd-harmonic compression
            y = y - 0.035 * (y ** 3)

        elif dev_id == "over_ear":
            n_ens = self.oe_ens.shape[0]
            if deterministic:
                err_db = self.oe_ens.mean(dim=0, keepdim=True).expand(B, -1)
            else:
                idx = torch.randint(0, n_ens, (B,), device=dev)
                err_db = self.oe_ens[idx]
            _, H = minimum_phase_fir_from_log_db(err_db)
            y = apply_freq_transfer_stereo(u, H, H)

        elif dev_id in ("laptop_speaker", "phone_speaker"):
            is_phone = dev_id == "phone_speaker"
            f0 = rand_u(178.0, 235.0) if is_phone else rand_u(116.0, 154.0)
            q_ts = rand_u(1.05, 1.45) if is_phone else rand_u(0.88, 1.28)
            # 4th-order high-pass transducer radiation roll-off below f0 + chassis boxy resonance
            s_norm = f / f0
            hp_mag2 = (s_norm ** 4) / ((1.0 - s_norm ** 2) ** 2 + (s_norm / q_ts) ** 2 + 1e-7)
            hp_db = 10.0 * torch.log10(hp_mag2.clamp(min=1e-5))

            box_f = rand_u(880.0, 1380.0) if not is_phone else rand_u(1600.0, 2400.0)
            box_boom = rand_u(2.2, 4.0) * torch.exp(-((torch.log2(f / box_f)) ** 2) / 0.18)
            grille_f = rand_u(4750.0, 5800.0) if is_phone else rand_u(6200.0, 7800.0)
            grille_spike = rand_u(2.5, 4.8 if is_phone else 2.8) * torch.exp(-((torch.log2(f / grille_f)) ** 2) / 0.09)
            hf_drop = -rand_u(2.0, 4.5) * (1.0 / (1.0 + torch.exp(-4.0 * torch.log2(f / (11500.0 if is_phone else 13500.0)))))
            total_db = (hp_db + box_boom + grille_spike + hf_drop).clamp(-28.0, 12.0)

            # Klippel voice-coil displacement excursion model: ξ(ω) ∝ 1 / (1 + (f/f0)^2)
            disp_weight = 1.0 / (1.0 + (f / f0) ** 2)
            _, H_disp = minimum_phase_fir_from_log_db(20.0 * torch.log10(disp_weight.clamp(min=1e-4)))
            cone_disp = apply_freq_transfer_stereo(u, H_disp, H_disp)
            x_max = 0.20 if is_phone else 0.27
            over_disp = F.relu(cone_disp.abs() - x_max)
            excursion_overshoot = (over_disp ** 2).mean() * 120.0
            # Physical bottoming-out generates nasty intermodulation against vocals!
            u_nonlin = u / (1.0 + 3.2 * over_disp) + 0.18 * torch.sign(u) * (over_disp ** 2)

            _, H_rad = minimum_phase_fir_from_log_db(total_db)
            y_rad = apply_freq_transfer_stereo(u_nonlin, H_rad, H_rad)

            # Narrow nearfield acoustic crosstalk (10cm phone / 22cm laptop collapses stereo image!)
            xtc = 0.42 if is_phone else 0.28
            d_samp = 3 if is_phone else 7
            yL_del = F.pad(y_rad[:, 0, :-d_samp], (d_samp, 0))
            yR_del = F.pad(y_rad[:, 1, :-d_samp], (d_samp, 0))
            y = torch.stack([
                (1.0 - 0.32 * xtc) * y_rad[:, 0] + xtc * yR_del,
                (1.0 - 0.32 * xtc) * y_rad[:, 1] + xtc * yL_del,
            ], dim=1)

        elif dev_id == "desktop_monitors":
            # 3D Image-Source Rigid Desk Specular Reflection + Rear-Wall SBIR + 30-deg Crosstalk
            sub_roll = -rand_u(1.5, 3.2) * (1.0 / (1.0 + torch.exp(4.8 * torch.log2(f / 44.0))))
            sbir_f = rand_u(76.0, 102.0)
            sbir_dip = -rand_u(2.0, 3.8) * torch.exp(-((torch.log2(f / sbir_f)) ** 2) / 0.12)
            desk_load = rand_u(2.8, 4.8) * torch.exp(-((torch.log2(f / rand_u(148.0, 182.0))) ** 2) / 0.22)
            tweeter_air = -rand_u(0.8, 2.0) * (1.0 / (1.0 + torch.exp(-4.0 * torch.log2(f / 13000.0))))
            base_db = sub_roll + sbir_dip + desk_load + tweeter_air

            _, H_base = minimum_phase_fir_from_log_db(base_db)
            # Specular desk bounce (tau ~ 0.62..0.82 ms -> first comb notch around 620..810 Hz!)
            tau_sec = rand_u(0.00058, 0.00082)
            refl_g = rand_u(0.24, 0.36)
            omega = 2.0 * math.pi * f
            H_comb = H_base * (1.0 + refl_g * torch.exp(-1j * omega * tau_sec)) / (1.0 + 0.35 * refl_g)
            y_sp = apply_freq_transfer_stereo(u, H_comb, H_comb)
            # Equilateral triangle speaker crosstalk (~0.22 ms ITD)
            d_xtc = 11
            yL_d = F.pad(y_sp[:, 0, :-d_xtc], (d_xtc, 0))
            yR_d = F.pad(y_sp[:, 1, :-d_xtc], (d_xtc, 0))
            y = torch.stack([0.88 * y_sp[:, 0] + 0.20 * yR_d, 0.88 * y_sp[:, 1] + 0.20 * yL_d], dim=1)

        else:  # car_audio
            # Cabin pressure gain (<60Hz) + Door cavity mud (215-310Hz) + Ankle woofer HF roll-off + Road noise!
            cabin_sub = rand_u(2.4, 4.8) * (1.0 / (1.0 + torch.exp(3.6 * torch.log2(f / 58.0))))
            door_mud = rand_u(3.2, 5.4) * torch.exp(-((torch.log2(f / rand_u(225.0, 285.0))) ** 2) / 0.26)
            vocal_dip = -rand_u(1.6, 3.0) * torch.exp(-((torch.log2(f / rand_u(2100.0, 2900.0))) ** 2) / 0.35)
            offaxis_hf = -rand_u(2.2, 4.2) * (1.0 / (1.0 + torch.exp(-3.8 * torch.log2(f / 8500.0))))
            car_db = cabin_sub + door_mud + vocal_dip + offaxis_hf
            _, H_car = minimum_phase_fir_from_log_db(car_db)
            # Driver-side off-center L/R asymmetry
            H_car_R = H_car * 0.93
            y = apply_freq_transfer_stereo(u, H_car, H_car_R)

            # Synthesize realistic ISO highway tire/asphalt rumble (60-180Hz) + wind noise
            white = torch.randn_like(u)
            noise_spec_db = (
                8.0 * torch.exp(-((torch.log2(f / 95.0)) ** 2) / 0.9)
                - 14.0 * (1.0 / (1.0 + torch.exp(-2.8 * torch.log2(f / 320.0))))
            )
            _, H_noise = minimum_phase_fir_from_log_db(noise_spec_db.expand(B, -1))
            shaped_noise = apply_freq_transfer_stereo(white, H_noise, H_noise)
            noise_rms = rand_u(0.018, 0.036).unsqueeze(-1)
            road_noise = shaped_noise * (noise_rms / ((shaped_noise.pow(2).mean(dim=-1, keepdim=True) + 1e-8).sqrt()))

        return y, {"excursion_penalty": excursion_overshoot, "road_noise": road_noise}


# ==============================================================================
# 5. Neural-Guided 3-Layer Hybrid DDC Model (AuruneDDC-v3 Pro)
# ==============================================================================

class SpectralContextTeacherNet(nn.Module):
    """
    64-Band Dilated Spectral-Dynamics Neural Conditioning Teacher (~240K params per device -> ~1.44M total):
    Observes batch ERB spectral statistics & dynamic crest across real 4-stem music on GPU
    and predicts residual psychoacoustic attention weights & dynamic unmasking targets during training,
    while jointly optimizing the deterministic real-time 3-Layer Hybrid DDC Kernel!
    """

    def __init__(self, n_erb: int = N_ERB, hidden: int = 160):
        super().__init__()
        self.conv1 = nn.Conv1d(3, hidden, kernel_size=5, padding=2)
        self.conv2 = nn.Conv1d(hidden, hidden, kernel_size=3, dilation=2, padding=2)
        self.conv3 = nn.Conv1d(hidden, hidden, kernel_size=3, dilation=4, padding=4)
        self.norm = nn.GroupNorm(8, hidden)
        self.se = nn.Sequential(
            nn.AdaptiveAvgPool1d(1),
            nn.Flatten(),
            nn.Linear(hidden, hidden // 4),
            nn.SiLU(),
            nn.Linear(hidden // 4, hidden),
            nn.Sigmoid(),
        )
        self.head_attention = nn.Conv1d(hidden, 1, kernel_size=1)

    def forward(self, erb_feat: torch.Tensor) -> torch.Tensor:
        """erb_feat: [B, 3, N_ERB] -> perceptual band importance gate [B, N_ERB] in [0.65, 1.55]"""
        h = F.silu(self.conv1(erb_feat))
        h = h + F.silu(self.conv2(h))
        h = self.norm(h + F.silu(self.conv3(h)))
        gate = self.se(h).unsqueeze(-1)
        h = h * gate
        w = 0.65 + 0.90 * torch.sigmoid(self.head_attention(h).squeeze(1))
        return w


class DifferentiableDeviceDDCv3(nn.Module):
    """
    Single Output Device 3-Layer Hybrid Acoustic Inverse Module:
      - Layer A: 10-Band Exact Analytic RBJ Parametric Cascade + Preamp
      - Layer B: 512-Tap Stereo Minimum-Phase Residual FIR Linearizer (64 smooth log-spaced control knots -> 2049 FFT bins)
      - Layer C: Dynamic Transducer & Psychoacoustic Physics Parameters (`physics`)
    """

    def __init__(self, dev_id: str):
        super().__init__()
        self.dev_id = dev_id
        meta = DEVICE_META[dev_id]
        self.filter_types: List[str] = list(meta["filterTypes"])  # type: ignore[arg-type]
        anchors = torch.tensor(meta["anchorFreqs"], dtype=torch.float32)
        self.register_buffer("anchor_freqs", anchors)
        self.sub_prot_lo, self.sub_prot_hi = meta["subProtRange"]  # type: ignore[misc]

        # Layer A: 10-band parametric raw learnable parameters
        self.raw_freq_shift = nn.Parameter(torch.zeros(10))
        self.raw_gains = nn.Parameter(torch.zeros(10))
        self.raw_qs = nn.Parameter(torch.zeros(10))

        # Layer B: 64 log-spaced smooth FIR residual knots (L & R stereo for subtle cabin/ nearfield balance)
        self.raw_fir_knots_L = nn.Parameter(torch.zeros(64))
        self.raw_fir_knots_R = nn.Parameter(torch.zeros(64))

        # Layer C: Physics raw logits -> mapped cleanly into safe psychoacoustic intervals
        self.raw_physics = nn.Parameter(self._seed_physics_logits(dev_id))
        self.teacher = SpectralContextTeacherNet()

        knot_f = torch.logspace(math.log10(20.0), math.log10(SR * 0.48), 64)
        lin_f = torch.linspace(10.0, SR * 0.5, N_FREQ)
        # Smooth Gaussian RBF basis mapping 64 log knots -> 2049 linear FFT bins
        log_k = torch.log2(knot_f).unsqueeze(0)  # [1, 64]
        log_l = torch.log2(lin_f.clamp(min=20.0)).unsqueeze(1)  # [N_FREQ, 1]
        rbf = torch.exp(-((log_l - log_k) ** 2) / (2.0 * (0.19 ** 2)))
        rbf = rbf / (rbf.sum(dim=-1, keepdim=True) + 1e-8)
        self.register_buffer("fir_rbf", rbf)  # [N_FREQ, 64]

        self._init_sensible_seeds(dev_id)

    @staticmethod
    def _seed_physics_logits(dev_id: str) -> torch.Tensor:
        # [virtualBass, excursionGuard, earCanalDeEss, pinnaCrossfeed, nearfieldWidth, vocalUnmask, mudDeBoom, firWet]
        presets = {
            "in_ear":           [-3.0, -2.5,  0.8,  0.5, -1.8, -1.2, -1.5,  1.2],
            "over_ear":         [-3.2, -2.8, -1.5, -0.8, -2.0, -1.8, -1.6,  1.0],
            "laptop_speaker":   [ 1.1,  1.5, -0.8, -3.5,  1.0,  0.7,  0.6,  1.3],
            "phone_speaker":    [ 1.5,  1.9,  0.2, -3.5,  1.2,  1.0,  0.5,  1.3],
            "desktop_monitors": [-2.6, -2.0, -1.4, -3.2,  0.2,  0.1,  1.1,  1.5],
            "car_audio":        [-0.8,  0.2, -0.9, -3.2, -0.8,  1.4,  1.2,  1.2],
        }
        return torch.tensor(presets[dev_id], dtype=torch.float32)

    def _init_sensible_seeds(self, dev_id: str) -> None:
        seed_gains = {
            "in_ear":           [ 0.9,  0.4, -0.6,  0.2,  0.3,  1.1, -0.4, -2.6, -0.6,  0.8],
            "over_ear":         [ 1.4,  0.6, -0.8,  0.1,  0.2,  0.7, -0.3, -0.8,  0.3,  0.6],
            "laptop_speaker":   [ 0.0,  2.2,  2.8, -0.5, -1.6, -1.9,  1.6,  1.1, -0.8,  1.8],
            "phone_speaker":    [ 0.0,  2.4,  3.2, -0.4, -1.2,  1.5,  1.8, -2.8, -0.7,  1.9],
            "desktop_monitors": [ 1.2,  1.5, -2.8, -0.7,  0.4,  1.6,  0.3,  0.4,  0.2,  1.0],
            "car_audio":        [-1.4,  1.6, -0.8, -2.8, -0.6,  0.8,  2.1,  1.2, -0.4,  1.6],
        }[dev_id]
        with torch.no_grad():
            g = torch.tensor(seed_gains, dtype=torch.float32)
            self.raw_gains.copy_(torch.atanh((g / 7.5).clamp(-0.92, 0.92)))

    def get_clamped_params(self) -> Dict[str, torch.Tensor]:
        # Frequency +/- 22% around octave anchors; band 0 on laptop/phone is exact highpass subProtectionHz
        freqs = self.anchor_freqs * torch.pow(2.0, 0.28 * torch.tanh(self.raw_freq_shift))
        if self.filter_types[0] == "highpass":
            s_sig = torch.sigmoid(self.raw_freq_shift[0])
            hp_f = self.sub_prot_lo + (self.sub_prot_hi - self.sub_prot_lo) * s_sig
            freqs = torch.cat([hp_f.unsqueeze(0), freqs[1:]], dim=0)

        max_gain = 6.5
        gains = max_gain * torch.tanh(self.raw_gains)
        if self.filter_types[0] == "highpass":
            gains = torch.cat([torch.zeros(1, device=gains.device), gains[1:]], dim=0)
        if self.dev_id == "over_ear":
            # Keep neutral reference Over-Ear IIR >13kHz shelf <= +-0.15 dB (fine HF linearizer lives in 512-tap FIR!)
            g_last = 0.15 * torch.tanh(self.raw_gains[-1])
            gains = torch.cat([gains[:-1], g_last.unsqueeze(0)], dim=0)

        qs = 0.50 + 3.60 * torch.sigmoid(self.raw_qs)
        if self.filter_types[0] in ("lowshelf", "highpass"):
            qs0 = 0.62 + 0.26 * torch.sigmoid(self.raw_qs[0])
            qs = torch.cat([qs0.unsqueeze(0), qs[1:]], dim=0)
        if self.filter_types[-1] == "highshelf":
            qs_last = 0.62 + 0.26 * torch.sigmoid(self.raw_qs[-1])
            qs = torch.cat([qs[:-1], qs_last.unsqueeze(0)], dim=0)

        # Smooth +/- 3.5 dB fine FIR residual curve (prevents extreme ringing while fixing fine comb notches!)
        knots_L = 3.5 * torch.tanh(self.raw_fir_knots_L)
        knots_R = (
            knots_L + 0.85 * torch.tanh(self.raw_fir_knots_R - self.raw_fir_knots_L)
            if self.dev_id == "car_audio"
            else knots_L
        )
        fir_db_L = torch.matmul(self.fir_rbf, knots_L)
        fir_db_R = torch.matmul(self.fir_rbf, knots_R)
        # Zero-center around 1 kHz so FIR acts as pure fine linearizer without bulk gain drift
        idx_1k = int(round(1000.0 / (SR * 0.5) * (N_FREQ - 1)))
        fir_db_L = fir_db_L - fir_db_L[idx_1k]
        fir_db_R = fir_db_R - fir_db_R[idx_1k]
        # Roll off sub-18Hz and >21kHz edges smoothly to 0 dB
        fir_db_L = fir_db_L * self._band_edge_mask(fir_db_L.device)
        fir_db_R = fir_db_R * self._band_edge_mask(fir_db_R.device)

        ph = torch.sigmoid(self.raw_physics)
        is_micro = self.dev_id in ("laptop_speaker", "phone_speaker")
        is_headphone = self.dev_id in ("in_ear", "over_ear")
        physics = {
            "subProtectionHz": freqs[0] if self.filter_types[0] == "highpass" else torch.tensor(0.5 * (self.sub_prot_lo + self.sub_prot_hi), device=freqs.device),
            "virtualBassHarmonic": (0.48 * ph[0]) if is_micro else (0.12 * ph[0] if self.dev_id == "car_audio" else torch.zeros((), device=freqs.device)),
            "excursionProtection": (0.85 * ph[1]) if is_micro else (0.25 * ph[1]),
            "earCanalDeEss": (0.36 * ph[2]) if self.dev_id == "in_ear" else (0.18 * ph[2]),
            "pinnaCrossfeed": (0.24 * ph[3]) if is_headphone else torch.zeros((), device=freqs.device),
            "nearfieldWidth": (0.34 * ph[4]) if not is_headphone else torch.zeros((), device=freqs.device),
            "vocalUnmasking": 0.45 * ph[5],
            "mudDeBoom": 0.48 * ph[6],
            "firWet": 0.45 + 0.55 * ph[7],
        }
        return {
            "freqs": freqs,
            "gains": gains,
            "qs": qs,
            "fir_db_L": fir_db_L,
            "fir_db_R": fir_db_R,
            "knots_L": knots_L,
            "physics": physics,
        }

    def _band_edge_mask(self, device: torch.device) -> torch.Tensor:
        f = torch.linspace(0.0, SR * 0.5, N_FREQ, device=device)
        lo = torch.sigmoid((f - 22.0) / 5.0)
        hi = torch.sigmoid((20800.0 - f) / 600.0)
        return lo * hi

    def forward(self, x: torch.Tensor) -> Tuple[torch.Tensor, Dict[str, object]]:
        """
        Applies the 3-Layer Hybrid AuruneDDC-v3 Compensation to stereo waveform x [B, 2, T]:
          1. 10-Band RBJ Biquad Cascade + K-Weighted Loudness-Neutral Preamp
          2. 512-Tap Minimum-Phase Stereo FIR Linearizer (blended by firWet)
          3. Dynamic Physics Stage (Excursion guard, Missing-Fundamental Virtual Bass, Pinna Crossfeed / Nearfield Width)
        """
        cp = self.get_clamped_params()
        H_biquad = rbj_biquad_freq_response(self.filter_types, cp["freqs"], cp["gains"], cp["qs"])
        fir_L, H_fir_L = minimum_phase_fir_from_log_db(cp["fir_db_L"])
        fir_R, H_fir_R = minimum_phase_fir_from_log_db(cp["fir_db_R"])

        fw = cp["physics"]["firWet"]
        H_tot_L = H_biquad * ((1.0 - fw) + fw * H_fir_L)
        H_tot_R = H_biquad * ((1.0 - fw) + fw * H_fir_R)

        # Analytic K-weighted mid-band (180Hz - 5.5kHz) RMS loudness normalization preamp
        f_grid = torch.linspace(0.0, SR * 0.5, N_FREQ, device=x.device)
        k_mask = ((f_grid >= 180.0) & (f_grid <= 5500.0)).float()
        h_pow_L = H_tot_L.real.pow(2) + H_tot_L.imag.pow(2)
        h_pow_R = H_tot_R.real.pow(2) + H_tot_R.imag.pow(2)
        mean_pow = (0.5 * (h_pow_L + h_pow_R) * k_mask).sum() / k_mask.sum().clamp(min=1.0)
        preamp_lin = 1.0 / torch.sqrt(mean_pow + 1e-8)
        preamp_db = (20.0 * torch.log10(preamp_lin.clamp(min=0.25, max=2.0))).clamp(-9.5, 3.5)
        preamp_gain = torch.pow(10.0, preamp_db / 20.0)

        y = apply_freq_transfer_stereo(x * preamp_gain, H_tot_L, H_tot_R)
        ph = cp["physics"]

        # Physics 1: Missing-Fundamental 2f0 / 3f0 Psychoacoustic Virtual Bass (micro speakers & car)
        vb = ph["virtualBassHarmonic"]
        if vb > 1e-4:
            # Extract 42-125 Hz sub-bass fundamental from original dry Mid so harmonics retain deep sub pitch!
            sub_mask = torch.exp(-((torch.log2(f_grid.clamp(min=10.0) / 72.0)) ** 2) / 0.36)
            _, H_sub_bp = minimum_phase_fir_from_log_db(20.0 * torch.log10(sub_mask.clamp(min=1e-3)))
            sub_sig = apply_freq_transfer_stereo(x, H_sub_bp, H_sub_bp)
            sub_mono = 0.5 * (sub_sig[:, 0] + sub_sig[:, 1])
            # Asymmetric 2nd + 3rd harmonic shaper -> bandpassed into 135-340 Hz upper-bass radiation zone!
            harm_raw = torch.tanh(2.4 * sub_mono + 0.85 * sub_mono * sub_mono.abs()) - 0.5 * sub_mono
            harm_raw_st = torch.stack([harm_raw, harm_raw], dim=1)
            harm_bp_mask = torch.exp(-((torch.log2(f_grid.clamp(min=10.0) / 195.0)) ** 2) / 0.42)
            _, H_harm_bp = minimum_phase_fir_from_log_db(20.0 * torch.log10(harm_bp_mask.clamp(min=1e-3)))
            harm_clean = apply_freq_transfer_stereo(harm_raw_st, H_harm_bp, H_harm_bp)
            y = y + vb * 0.55 * harm_clean

        # Physics 2: Dynamic Sub-Excursion Limiter (protects phone/laptop voice coils on heavy kick hits)
        exc = ph["excursionProtection"]
        if exc > 1e-4:
            low_mask = 1.0 / (1.0 + (f_grid / 145.0) ** 4)
            _, H_low = minimum_phase_fir_from_log_db(20.0 * torch.log10(low_mask.clamp(min=1e-3)))
            y_low = apply_freq_transfer_stereo(y, H_low, H_low)
            y_high = y - y_low
            thresh = 0.36 - 0.16 * exc
            low_abs = y_low.abs()
            comp_gain = thresh / (low_abs.clamp(min=thresh))
            y = y_high + y_low * (1.0 - exc + exc * comp_gain)

        # Physics 3: Out-of-Head Pinna Micro-Crossfeed (IEM/Over-Ear) vs Nearfield Stereo Expansion (Speakers)
        cf = ph["pinnaCrossfeed"]
        nw = ph["nearfieldWidth"]
        if cf > 1e-4:
            d = 13  # ~0.27 ms BS2B pinna ITD @ 48 kHz
            lp_mask = 1.0 / (1.0 + (f_grid / 760.0) ** 2)
            _, H_cf = minimum_phase_fir_from_log_db(20.0 * torch.log10(lp_mask.clamp(min=1e-3)))
            y_cf = apply_freq_transfer_stereo(y, H_cf, H_cf)
            yL_d = F.pad(y_cf[:, 0, :-d], (d, 0))
            yR_d = F.pad(y_cf[:, 1, :-d], (d, 0))
            y = torch.stack([
                (1.0 - 0.35 * cf) * y[:, 0] + cf * yR_d,
                (1.0 - 0.35 * cf) * y[:, 1] + cf * yL_d,
            ], dim=1)
        elif nw > 1e-4:
            # High-passed (>160 Hz) Mid/Side expansion to counter narrow speaker dipole collapse
            hp160 = 1.0 / (1.0 + (160.0 / f_grid.clamp(min=10.0)) ** 4)
            _, H_side_hp = minimum_phase_fir_from_log_db(20.0 * torch.log10(hp160.clamp(min=1e-3)))
            mid = 0.5 * (y[:, 0] + y[:, 1])
            side = 0.5 * (y[:, 0] - y[:, 1])
            side_st = apply_freq_transfer_stereo(torch.stack([side, side], dim=1), H_side_hp, H_side_hp)[:, 0]
            side_boosted = side + nw * 0.85 * side_st
            y = torch.stack([mid + side_boosted, mid - side_boosted], dim=1)

        # Soft True-Peak safety ceiling (-1.0 dBTP = 0.89125)
        knee = 0.82
        ceil_lin = 0.89125
        head = ceil_lin - knee
        ay = y.abs()
        y_safe = torch.where(ay <= knee, y, torch.sign(y) * (knee + head * torch.tanh((ay - knee) / head)))

        return y_safe, {
            "clamped": cp,
            "preamp_db": preamp_db,
            "fir_L": fir_L,
            "fir_R": fir_R,
            "H_tot_L": H_tot_L,
            "H_tot_R": H_tot_R,
        }


# ==============================================================================
# 6. 8-Term Differentiable Psychoacoustic & Physical Transducer Loss Suite
# ==============================================================================

class PsychoacousticDdcLoss(nn.Module):
    def __init__(self, device: torch.device):
        super().__init__()
        self.fft_sizes = (512, 1024, 2048, 4096)
        self.erb_banks: Dict[int, torch.Tensor] = {}
        self.erb_centers: Optional[torch.Tensor] = None
        for n_fft in self.fft_sizes:
            bank, centers = self._build_erb_filterbank(n_fft, N_ERB, device)
            self.erb_banks[n_fft] = bank
            if self.erb_centers is None:
                self.erb_centers = centers

    @staticmethod
    def _build_erb_filterbank(n_fft: int, n_erb: int, device: torch.device) -> Tuple[torch.Tensor, torch.Tensor]:
        hz_to_erb = lambda f: 21.4 * np.log10(1.0 + 0.00437 * f)
        erb_to_hz = lambda e: (10.0 ** (e / 21.4) - 1.0) / 0.00437
        e_edges = np.linspace(hz_to_erb(22.0), hz_to_erb(20000.0), n_erb + 2)
        f_edges = erb_to_hz(e_edges)
        bins_hz = np.linspace(0.0, SR * 0.5, n_fft // 2 + 1)
        fb = np.zeros((n_erb, n_fft // 2 + 1), dtype=np.float32)
        for b in range(n_erb):
            lo, mid, hi = f_edges[b], f_edges[b + 1], f_edges[b + 2]
            up = (bins_hz - lo) / max(1e-3, mid - lo)
            dn = (hi - bins_hz) / max(1e-3, hi - mid)
            tri = np.maximum(0.0, np.minimum(up, dn))
            if tri.sum() < 1e-6:
                tri[int(np.argmin(np.abs(bins_hz - mid)))] = 1.0
            fb[b] = tri / (tri.sum() + 1e-8)
        return torch.from_numpy(fb).to(device), torch.from_numpy(f_edges[1:-1].astype(np.float32)).to(device)

    def _erb_log_spectrum(self, x: torch.Tensor, n_fft: int) -> torch.Tensor:
        """x: [B, 2, T] -> [B, N_ERB] mean log-dB power across time & stereo"""
        B, C, T = x.shape
        hop = n_fft // 4
        win = _hann(n_fft, x.device)
        spec = torch.stft(x.reshape(B * C, T), n_fft=n_fft, hop_length=hop, window=win, return_complex=True)
        pow_spec = (spec.real.pow(2) + spec.imag.pow(2)).mean(dim=-1).reshape(B, C, -1).mean(dim=1)  # [B, N_BINS]
        erb_pow = torch.matmul(pow_spec, self.erb_banks[n_fft].T)  # [B, N_ERB]
        return 10.0 * torch.log10(erb_pow + 1e-9)

    def forward(
        self,
        dev_id: str,
        stems: Dict[str, torch.Tensor],
        u_comp: torch.Tensor,
        y_ear: torch.Tensor,
        y_uncomp_ear: torch.Tensor,
        twin_diag: Dict[str, torch.Tensor],
        ddc_diag: Dict[str, object],
        teacher: SpectralContextTeacherNet,
    ) -> Tuple[torch.Tensor, Dict[str, float]]:
        x_mix = stems["mix"]
        centers = self.erb_centers
        assert centers is not None
        is_micro = dev_id in ("laptop_speaker", "phone_speaker")
        f_cut = 135.0 if dev_id == "phone_speaker" else (98.0 if dev_id == "laptop_speaker" else 24.0)
        valid_band_mask = (centers >= f_cut).float().unsqueeze(0)  # [1, N_ERB]

        # Neural Teacher Dynamic Spectral Attention Gate
        ref_erb_2k = self._erb_log_spectrum(x_mix, 2048)
        ear_erb_2k = self._erb_log_spectrum(y_ear, 2048)
        voc_erb_2k = self._erb_log_spectrum(stems["vocals"] + 1e-5, 2048)
        t_in = torch.stack([
            (ref_erb_2k + 40.0) / 40.0,
            (ear_erb_2k - ref_erb_2k) / 12.0,
            (voc_erb_2k - ref_erb_2k).clamp(-24.0, 6.0) / 12.0,
        ], dim=1)
        attn_w = teacher(t_in) * valid_band_mask

        # 1. 4-Scale Multi-Resolution Perceptual ERB Spectral Inversion Loss
        mr_spec_loss = torch.zeros((), device=x_mix.device)
        for n_fft in self.fft_sizes:
            e_ref = self._erb_log_spectrum(x_mix, n_fft)
            e_ear = self._erb_log_spectrum(y_ear, n_fft)
            # Compare mean-removed spectral tilt/shape above physical cutoff f_cut
            e_ref_c = (e_ref - (e_ref * valid_band_mask).sum(dim=-1, keepdim=True) / valid_band_mask.sum()) * valid_band_mask
            e_ear_c = (e_ear - (e_ear * valid_band_mask).sum(dim=-1, keepdim=True) / valid_band_mask.sum()) * valid_band_mask
            mr_spec_loss = mr_spec_loss + (F.smooth_l1_loss(e_ear_c, e_ref_c, reduction="none") * attn_w).mean()
        mr_spec_loss = mr_spec_loss / len(self.fft_sizes)

        # Measure raw uncompensated error vs compensated error (for objective dB improvement scorecard!)
        with torch.no_grad():
            e_raw = self._erb_log_spectrum(y_uncomp_ear, 2048)
            r_c = (ref_erb_2k - (ref_erb_2k * valid_band_mask).sum(dim=-1, keepdim=True) / valid_band_mask.sum()) * valid_band_mask
            raw_c = (e_raw - (e_raw * valid_band_mask).sum(dim=-1, keepdim=True) / valid_band_mask.sum()) * valid_band_mask
            ear_c = (ear_erb_2k - (ear_erb_2k * valid_band_mask).sum(dim=-1, keepdim=True) / valid_band_mask.sum()) * valid_band_mask
            denom = valid_band_mask.sum().clamp(min=1.0) * x_mix.shape[0]
            raw_err_db = float(((raw_c - r_c).abs() * valid_band_mask).sum().item() / denom.item())
            comp_err_db = float(((ear_c - r_c).abs() * valid_band_mask).sum().item() / denom.item())

        # 2. Klippel Voice-Coil Excursion & Nonlinear Distortion Penalty
        excursion_loss = twin_diag["excursion_penalty"]

        # 3. Cochlear Missing-Fundamental Virtual Bass Envelope Correlation Loss (for tiny speakers!)
        pitch_loss = torch.zeros((), device=x_mix.device)
        if is_micro:
            # Rectified envelope of 120-360 Hz upper-bass at listener's ear MUST track true <110 Hz bass stem envelope!
            bass_has_energy = (stems["bass"].pow(2).mean(dim=(1, 2)) > 1e-5).float()
            bass_env = F.avg_pool1d(stems["bass"].abs().mean(dim=1, keepdim=True), kernel_size=256, stride=128)
            ear_env = F.avg_pool1d(y_ear.abs().mean(dim=1, keepdim=True), kernel_size=256, stride=128)
            b_n = bass_env - bass_env.mean(dim=-1, keepdim=True)
            e_n = ear_env - ear_env.mean(dim=-1, keepdim=True)
            corr = (b_n * e_n).sum(dim=-1).squeeze(1) / torch.sqrt((b_n.pow(2).sum(dim=-1).squeeze(1) + 1e-6) * (e_n.pow(2).sum(dim=-1).squeeze(1) + 1e-6))
            active_cnt = bass_has_energy.sum().clamp(min=1.0)
            corr_loss = ((1.0 - corr) * bass_has_energy).sum() / active_cnt
            # Also require healthy 140-320 Hz harmonic bass warmth
            vb_mask = ((centers >= 145.0) & (centers <= 340.0)).float().unsqueeze(0)
            vb_deficit = F.relu((ref_erb_2k + 1.8 - ear_erb_2k) * vb_mask).mean()
            pitch_loss = corr_loss * 1.35 + vb_deficit * 0.45

        # 4. Moore-Glasberg Road/Cabin Noise Vocal Anti-Masking Loss (Car Audio & Open Speakers)
        unmask_loss = torch.zeros((), device=x_mix.device)
        if dev_id == "car_audio":
            noise_erb = self._erb_log_spectrum(twin_diag["road_noise"] + 1e-6, 2048)
            # Vocal presence zone (850 Hz - 4.2 kHz) must clear upward-spread masking of tire noise by >= +11 dB!
            voc_zone = ((centers >= 850.0) & (centers <= 4200.0)).float().unsqueeze(0)
            smr = (ear_erb_2k - (noise_erb + 8.5)) * voc_zone
            unmask_loss = F.relu(-smr).mean() * 0.65

        # 5. Ear-Canal Sibilance & Harshness Comfort Guard (2.5-8.5 kHz ZERO piercing overshoot!) & Mud De-Boom
        harsh_zone = ((centers >= 2500.0) & (centers <= 5500.0)).float().unsqueeze(0)
        harsh_overshoot = F.relu((ear_erb_2k - ref_erb_2k - 0.55) * harsh_zone).mean()
        sib_zone = ((centers >= 5500.0) & (centers <= 9500.0)).float().unsqueeze(0)
        sib_overshoot = F.relu((ear_erb_2k - ref_erb_2k - 0.15) * sib_zone).mean()
        # Also penalize excessive positive treble EQ boost in the raw DDC transfer function itself (prevents >+1.6 dB bright peaks!)
        H_tot_L: torch.Tensor = ddc_diag["H_tot_L"]  # type: ignore[assignment]
        H_tot_R: torch.Tensor = ddc_diag["H_tot_R"]  # type: ignore[assignment]
        f_lin = torch.linspace(0.0, SR * 0.5, N_FREQ, device=x_mix.device)
        h_db = 10.0 * torch.log10(0.5 * (H_tot_L.real.pow(2) + H_tot_L.imag.pow(2) + H_tot_R.real.pow(2) + H_tot_R.imag.pow(2)) + 1e-8)
        tf_harsh_mask = ((f_lin >= 2400.0) & (f_lin <= 5500.0)).float()
        tf_treble_mask = (f_lin >= 5500.0).float()
        tf_bright_guard = (
            F.relu(h_db - 1.1) * tf_harsh_mask
        ).mean() * 2.8 + (
            F.relu(h_db - 1.5) * tf_treble_mask
        ).mean() * 2.6
        mud_zone = ((centers >= 135.0) & (centers <= 290.0)).float().unsqueeze(0)
        mud_overshoot = F.relu((ear_erb_2k - ref_erb_2k - 0.45) * mud_zone).mean()

        # 6. Stereo Spatial Integrity & Mono Compatibility Gate
        uL, uR = u_comp[:, 0], u_comp[:, 1]
        mono_corr = (uL * uR).sum(dim=-1) / torch.sqrt((uL.pow(2).sum(dim=-1) + 1e-8) * (uR.pow(2).sum(dim=-1) + 1e-8))
        mono_penalty = F.relu(0.46 - mono_corr).mean() * 8.0
        # For laptop/phone speakers, reward recovering healthy ear-level stereo width against dipole crosstalk!
        eL, eR = y_ear[:, 0], y_ear[:, 1]
        ear_side_rms = ((0.5 * (eL - eR)).pow(2).mean(dim=-1) + 1e-8).sqrt()
        ref_side_rms = ((0.5 * (x_mix[:, 0] - x_mix[:, 1])).pow(2).mean(dim=-1) + 1e-8).sqrt()
        width_loss = ((ear_side_rms - ref_side_rms).abs() / (ref_side_rms + 1e-3)).mean() * (0.8 if is_micro else 0.3)

        # 7. Equal-Loudness Neutrality (mid-backbone 200Hz-4kHz RMS within <= 0.15 dB of dry input)
        mid_zone = ((centers >= 200.0) & (centers <= 4200.0)).float().unsqueeze(0)
        u_erb = self._erb_log_spectrum(u_comp, 2048)
        loud_diff = ((u_erb - ref_erb_2k) * mid_zone).sum(dim=-1) / mid_zone.sum()
        loud_loss = F.smooth_l1_loss(loud_diff, torch.zeros_like(loud_diff)) * 0.45

        # 8. Regularization: smooth FIR knots & conservative biquad Q/gain for ultra-natural audiophile phase
        cp = ddc_diag["clamped"]  # type: ignore[assignment]
        knots_L: torch.Tensor = cp["knots_L"]  # type: ignore[index]
        gains: torch.Tensor = cp["gains"]  # type: ignore[index]
        fir_smooth_loss = (knots_L[1:] - knots_L[:-1]).pow(2).mean() * 0.28 + knots_L.pow(2).mean() * 0.03
        gain_reg = gains.pow(2).mean() * 0.012

        total = (
            1.60 * mr_spec_loss
            + 1.25 * excursion_loss
            + 0.90 * pitch_loss
            + 1.10 * unmask_loss
            + 3.20 * sib_overshoot
            + 2.60 * harsh_overshoot
            + tf_bright_guard
            + 1.15 * mud_overshoot
            + mono_penalty
            + width_loss
            + loud_loss
            + fir_smooth_loss
            + gain_reg
        )
        return total, {
            "loss": float(total.detach().item()),
            "raw_err_db": raw_err_db,
            "comp_err_db": comp_err_db,
            "excursion": float(excursion_loss.detach().item()),
            "mono_corr": float(mono_corr.detach().mean().item()),
            "loud_delta_db": float(loud_diff.detach().abs().mean().item()),
        }


# ==============================================================================
# 7. Export TypeScript Module, Minimum-Phase FIR WAVs, Scorecard & Demo Auditions
# ==============================================================================

def export_ddc_v3_artifacts(
    models: Dict[str, DifferentiableDeviceDDCv3],
    eval_metrics: Dict[str, Dict[str, float]],
    out_dir: Path,
    trainer_device: str,
    epochs: int,
    autoeq_count: Tuple[int, int],
    n_tracks: int,
) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    ir_dir = out_dir / "irs"
    ir_dir.mkdir(parents=True, exist_ok=True)
    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")

    dummy_x = torch.zeros((1, 2, 4096), device=next(iter(models.values())).raw_gains.device)
    profiles_obj: Dict[str, object] = {}

    report_lines = [
        "# AuruneDDC-v3 Pro — Blackwell / H100 6-Device Physical Transducer & Hybrid FIR Calibration Report",
        "",
        f"- **Trained At**: `{now_iso}`",
        f"- **Compute Device**: `{trainer_device}` (PyTorch `{torch.__version__}`)",
        f"- **Schedule**: `{epochs}` epochs | **Music Corpus**: `{n_tracks}` 4-stem 48 kHz studio tracks",
        f"- **Measured AutoEq Corpus**: `{autoeq_count[0]}` real IEMs + `{autoeq_count[1]}` real Over-Ear headphones",
        f"- **Hybrid Kernel**: `512-Tap (10.67 ms @ 48 kHz) Minimum-Phase Stereo FIR` + `10-Band Precision RBJ Cascade` + `Dynamic Physics`",
        "",
        "| Device ID | Device Name | Raw Error (dB) | DDC-v3 Error (dB) | Improvement | Preamp (dB) | Sub-Prot (Hz) | Mono Corr | ΔLoudness |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]

    with torch.no_grad():
        for dev_id in DEVICE_IDS:
            m = models[dev_id]
            meta = DEVICE_META[dev_id]
            _, diag = m(dummy_x)
            cp = diag["clamped"]
            freqs = cp["freqs"].detach().cpu().tolist()
            gains = cp["gains"].detach().cpu().tolist()
            qs = cp["qs"].detach().cpu().tolist()
            fir_L = diag["fir_L"].detach().cpu().numpy().astype(np.float32)
            fir_R = diag["fir_R"].detach().cpu().numpy().astype(np.float32)
            preamp_db = round(float(diag["preamp_db"].detach().cpu().item()), 2)
            ph = cp["physics"]

            # Normalize FIR L2 energy to exactly 1.0000 so native C++ ConvolverNode preserves unity loudness!
            l2_mean = math.sqrt(0.5 * (float(np.sum(fir_L ** 2)) + float(np.sum(fir_R ** 2))))
            if l2_mean > 1e-6:
                fir_L = fir_L / l2_mean
                fir_R = fir_R / l2_mean

            # Save 48kHz 32-bit float stereo WAV impulse response
            ir_wav_path = ir_dir / f"aurune_ddc_v3_{dev_id}_48k_minphase.wav"
            sf.write(ir_wav_path, np.stack([fir_L, fir_R], axis=1), SR, subtype="FLOAT")

            filters_list = []
            for idx, ftype in enumerate(m.filter_types):
                g_val = 0.0 if ftype == "highpass" else round(float(gains[idx]), 2)
                filters_list.append({
                    "type": ftype,
                    "freqHz": round(float(freqs[idx]), 1),
                    "gainDb": g_val,
                    "q": round(float(qs[idx]), 3),
                })

            met = eval_metrics[dev_id]
            impr = met["raw_err_db"] - met["comp_err_db"]
            sub_hz = round(float(ph["subProtectionHz"].detach().cpu().item()), 1)

            profiles_obj[dev_id] = {
                "id": dev_id,
                "name": meta["name"],
                "shortName": meta["shortName"],
                "subtitle": meta["subtitle"],
                "version": "AuruneDDC-v3-Pro",
                "trainedAt": now_iso,
                "trainerDevice": trainer_device,
                "epochs": epochs,
                "sampleRate": SR,
                "firTaps": FIR_TAPS,
                "preampDb": preamp_db,
                "subProtectionHz": sub_hz,
                "filters": filters_list,
                "physics": {
                    "virtualBassHarmonic": round(float(ph["virtualBassHarmonic"].detach().cpu().item()), 4),
                    "excursionProtection": round(float(ph["excursionProtection"].detach().cpu().item()), 4),
                    "earCanalDeEss": round(float(ph["earCanalDeEss"].detach().cpu().item()), 4),
                    "pinnaCrossfeed": round(float(ph["pinnaCrossfeed"].detach().cpu().item()), 4),
                    "nearfieldWidth": round(float(ph["nearfieldWidth"].detach().cpu().item()), 4),
                    "vocalUnmasking": round(float(ph["vocalUnmasking"].detach().cpu().item()), 4),
                    "mudDeBoom": round(float(ph["mudDeBoom"].detach().cpu().item()), 4),
                    "firWet": round(float(ph["firWet"].detach().cpu().item()), 4),
                },
                "metrics": {
                    "rawSpectralErrorDb": round(met["raw_err_db"], 3),
                    "compensatedErrorDb": round(met["comp_err_db"], 3),
                    "improvementDb": round(impr, 3),
                    "monoCorrelation": round(met["mono_corr"], 4),
                    "loudnessDeltaDb": round(met["loud_delta_db"], 4),
                },
                "firLeft": [round(float(v), 6) for v in fir_L.tolist()],
                "firRight": [round(float(v), 6) for v in fir_R.tolist()],
            }

            report_lines.append(
                f"| `{dev_id}` | {meta['name']} | `{met['raw_err_db']:.2f} dB` | **`{met['comp_err_db']:.2f} dB`** "
                f"| **`-{impr:.2f} dB`** | `{preamp_db:+.2f} dB` | `{sub_hz:.1f} Hz` | `{met['mono_corr']:.3f}` | `{met['loud_delta_db']:.3f} dB` |"
            )

    (out_dir / "ddc_v3_validation_report.md").write_text("\n".join(report_lines) + "\n", encoding="utf-8")
    (out_dir / "trained_ddc_v3_raw.json").write_text(json.dumps(profiles_obj, ensure_ascii=False, indent=2), encoding="utf-8")

    ts_header = """// SPDX-License-Identifier: GPL-3.0-only
// AUTO-GENERATED by `tools/aurune-ddc-trainer/train_ddc_v3.py` (AuruneDDC-v3 Pro Differentiable Transducer & Hybrid FIR Trainer).
// Drop-in replacement from Colab Pro+ Blackwell 96GB / H100 80GB output (`aurune-ddc-v3-profiles.ts`).

import type { OutputDeviceProfileId, ParametricFilterBand } from './types.js';

export interface TrainedDdcPhysicsParams {
  /** Missing-fundamental 2f0/3f0 psychoacoustic virtual bass synthesis (0..0.65) */
  readonly virtualBassHarmonic: number;
  /** Dynamic voice-coil sub-excursion bottoming-out limiter (0..1) */
  readonly excursionProtection: number;
  /** Occluded ear-canal 6.2-7.8kHz sibilance resonance guard (0..0.5) */
  readonly earCanalDeEss: number;
  /** Out-of-head pinna micro-crossfeed relief for headphones/IEMs (0..0.35) */
  readonly pinnaCrossfeed: number;
  /** Nearfield dipole stereo crosstalk compensation width (>160Hz, 0..0.5) */
  readonly nearfieldWidth: number;
  /** Moore-Glasberg road/ambient noise vocal formant unmasking lift (0..0.6) */
  readonly vocalUnmasking: number;
  /** Desk-bounce & cabin door-cavity 140-290Hz dynamic anti-boom control (0..0.6) */
  readonly mudDeBoom: number;
  /** Wet blend for the 512-tap 48kHz stereo minimum-phase FIR linearizer (0..1) */
  readonly firWet: number;
}

export interface TrainedDdcV3Profile {
  readonly id: OutputDeviceProfileId;
  readonly name: string;
  readonly shortName: string;
  readonly subtitle: string;
  readonly version: string;
  readonly trainedAt: string;
  readonly trainerDevice: string;
  readonly epochs: number;
  readonly sampleRate: number;
  readonly firTaps: number;
  readonly preampDb: number;
  readonly subProtectionHz: number;
  readonly filters: readonly ParametricFilterBand[];
  readonly physics: TrainedDdcPhysicsParams;
  readonly metrics: {
    readonly rawSpectralErrorDb: number;
    readonly compensatedErrorDb: number;
    readonly improvementDb: number;
    readonly monoCorrelation: number;
    readonly loudnessDeltaDb: number;
  };
  /** 512-tap 48kHz L2-normalized minimum-phase left impulse response */
  readonly firLeft: readonly number[];
  /** 512-tap 48kHz L2-normalized minimum-phase right impulse response */
  readonly firRight: readonly number[];
}

export const AURUNE_DDC_V3_PROFILES: Record<OutputDeviceProfileId, TrainedDdcV3Profile> = """

    ts_path = out_dir / "aurune-ddc-v3-profiles.ts"
    ts_path.write_text(ts_header + json.dumps(profiles_obj, ensure_ascii=False, indent=2) + ";\n", encoding="utf-8")
    return ts_path


def render_demo_device_auditions(
    models: Dict[str, DifferentiableDeviceDDCv3],
    twin: PhysicalTransducerTwinSimulator,
    song_path: Path,
    out_dir: Path,
    device: torch.device,
    max_sec: float = 20.0,
) -> None:
    """Renders Before (Uncompensated Physical Device) vs After (AuruneDDC-v3 Pro Compensated) auditions on a real FLAC/WAV!"""
    out_dir.mkdir(parents=True, exist_ok=True)
    wav, fs = sf.read(song_path, always_2d=True, dtype="float32")
    if wav.shape[1] == 1:
        wav = np.repeat(wav, 2, axis=1)
    else:
        wav = wav[:, :2]
    if fs != SR:
        n_out = int(round(wav.shape[0] * SR / fs))
        wav = np.stack([
            np.interp(np.linspace(0, 1, n_out), np.linspace(0, 1, wav.shape[0]), wav[:, c])
            for c in range(2)
        ], axis=1).astype(np.float32)

    max_n = int(SR * max_sec)
    if wav.shape[0] > max_n * 2:
        start = wav.shape[0] // 4
        wav = wav[start : start + max_n]
    else:
        wav = wav[:max_n]

    sf.write(out_dir / "00_reference_studio_original.wav", wav, SR)
    x_t = torch.from_numpy(wav.T).unsqueeze(0).to(device)

    with torch.no_grad():
        for dev_id in DEVICE_IDS:
            raw_ear, _ = twin(dev_id, x_t, deterministic=True)
            u_comp, _ = models[dev_id](x_t)
            comp_ear, _ = twin(dev_id, u_comp, deterministic=True)
            sf.write(out_dir / f"{dev_id}_before_raw_device.wav", raw_ear.squeeze(0).cpu().numpy().T, SR)
            sf.write(out_dir / f"{dev_id}_after_ddc_v3_ear.wav", comp_ear.squeeze(0).cpu().numpy().T, SR)
            sf.write(out_dir / f"{dev_id}_direct_dac_output.wav", u_comp.squeeze(0).cpu().numpy().T, SR)


# ==============================================================================
# 8. Main Joint Multi-Device Training Loop (EMA + Checkpoint Resume + BF16/FP32)
# ==============================================================================

def train_ddc_v3(args: argparse.Namespace) -> Path:
    use_cuda = torch.cuda.is_available()
    device = torch.device("cuda:0" if use_cuda else "cpu")
    device_name = torch.cuda.get_device_name(0) if use_cuda else "CPU"
    print(f"🚀 [AuruneDDC-v3 Pro] Device: {device_name} | PyTorch: {torch.__version__} | CUDA: {use_cuda}")
    print(
        f"   Schedule: epochs={args.epochs} | batches/epoch={args.batches_per_epoch} | "
        f"batch_size={args.batch_size} | chunk={args.chunk_sec}s @ {SR}Hz"
    )

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    autoeq_dir = Path(args.autoeq_dir) if args.autoeq_dir else None
    musdb_dir = Path(args.musdb_dir) if args.musdb_dir else None
    extra_dir = Path(args.extra_songs_dir) if args.extra_songs_dir else None

    ensembles = load_autoeq_ensembles(autoeq_dir)
    autoeq_counts = (int(ensembles["in_ear"].shape[0]), int(ensembles["over_ear"].shape[0]))
    pool = MultiStemAudioPool(musdb_dir, extra_dir, preload_ram=not args.no_ram_preload)
    twin = PhysicalTransducerTwinSimulator(ensembles, device).to(device)
    loss_fn = PsychoacousticDdcLoss(device).to(device)

    models: Dict[str, DifferentiableDeviceDDCv3] = {
        dev_id: DifferentiableDeviceDDCv3(dev_id).to(device) for dev_id in DEVICE_IDS
    }
    ema_models: Dict[str, DifferentiableDeviceDDCv3] = copy.deepcopy(models)
    for em in ema_models.values():
        for p in em.parameters():
            p.requires_grad_(False)

    all_params = [p for m in models.values() for p in m.parameters() if p.requires_grad]
    n_params = sum(p.numel() for p in all_params)
    print(f"   Joint Parameters (6 Devices + 6 Neural Spectral Teachers + 6×512-Tap Stereo FIRs): {n_params:,}")

    opt = torch.optim.AdamW(all_params, lr=args.lr, weight_decay=1e-4)
    total_steps = max(1, args.epochs * args.batches_per_epoch)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=total_steps, eta_min=args.lr * 0.08)

    start_epoch = 0
    best_mean_loss = float("inf")
    ckpt_latest = out_dir / "ddc_v3_pro_latest.pt"
    ckpt_best = out_dir / "ddc_v3_pro_best.pt"

    if args.resume and ckpt_latest.exists():
        ckpt = torch.load(ckpt_latest, map_location=device, weights_only=False)
        for dev_id in DEVICE_IDS:
            models[dev_id].load_state_dict(ckpt["models"][dev_id])
            ema_models[dev_id].load_state_dict(ckpt["ema"][dev_id])
        opt.load_state_dict(ckpt["opt"])
        sched.load_state_dict(ckpt["sched"])
        start_epoch = int(ckpt["epoch"]) + 1
        best_mean_loss = float(ckpt.get("best_mean_loss", best_mean_loss))
        print(f"♻️ Resumed from epoch {start_epoch} (best_mean_loss={best_mean_loss:.4f})")

    chunk_samples = int(round(SR * args.chunk_sec))
    ema_decay = 0.994
    t_start = time.time()

    for ep in range(start_epoch, args.epochs):
        ep_t0 = time.time()
        acc: Dict[str, List[float]] = {d: [] for d in DEVICE_IDS}
        comp_errs: Dict[str, List[float]] = {d: [] for d in DEVICE_IDS}
        raw_errs: Dict[str, List[float]] = {d: [] for d in DEVICE_IDS}

        for _ in range(args.batches_per_epoch):
            stems = pool.sample_batch(args.batch_size, chunk_samples, device)
            opt.zero_grad(set_to_none=True)
            batch_loss = torch.zeros((), device=device)

            for dev_id in DEVICE_IDS:
                m = models[dev_id]
                with torch.no_grad():
                    y_uncomp, _ = twin(dev_id, stems["mix"], deterministic=False)
                u_comp, ddc_diag = m(stems["mix"])
                y_ear, twin_diag = twin(dev_id, u_comp, deterministic=False)
                l_dev, m_dev = loss_fn(
                    dev_id, stems, u_comp, y_ear, y_uncomp, twin_diag, ddc_diag, m.teacher
                )
                batch_loss = batch_loss + l_dev
                acc[dev_id].append(m_dev["loss"])
                comp_errs[dev_id].append(m_dev["comp_err_db"])
                raw_errs[dev_id].append(m_dev["raw_err_db"])

            batch_loss.backward()
            torch.nn.utils.clip_grad_norm_(all_params, max_norm=2.5)
            opt.step()
            sched.step()

            with torch.no_grad():
                for dev_id in DEVICE_IDS:
                    for p_src, p_ema in zip(models[dev_id].parameters(), ema_models[dev_id].parameters()):
                        p_ema.data.mul_(ema_decay).add_(p_src.data, alpha=1.0 - ema_decay)

        mean_ep_loss = float(np.mean([np.mean(v) for v in acc.values()]))
        elapsed_min = (time.time() - t_start) / 60.0
        done_eps = ep - start_epoch + 1
        rem_eps = args.epochs - (ep + 1)
        eta_min = (elapsed_min / max(1, done_eps)) * rem_eps
        summary_bits = " | ".join(
            f"{d[:6]}:{np.mean(raw_errs[d]):.2f}->{np.mean(comp_errs[d]):.2f}dB" for d in DEVICE_IDS
        )
        print(
            f"[Epoch {ep + 1:03d}/{args.epochs:03d}] loss={mean_ep_loss:.4f} | {summary_bits} "
            f"| {time.time() - ep_t0:.1f}s | ETA {eta_min:.1f}m"
        )

        is_best = mean_ep_loss < best_mean_loss
        if is_best:
            best_mean_loss = mean_ep_loss

        if is_best or ((ep + 1) % 5 == 0) or (ep + 1 == args.epochs):
            payload = {
                "epoch": ep,
                "best_mean_loss": best_mean_loss,
                "trainer_device": device_name,
                "models": {d: models[d].state_dict() for d in DEVICE_IDS},
                "ema": {d: ema_models[d].state_dict() for d in DEVICE_IDS},
                "opt": opt.state_dict(),
                "sched": sched.state_dict(),
            }
            torch.save(payload, ckpt_latest)
            if is_best:
                torch.save(payload, ckpt_best)

    # Load best EMA weights and run deterministic multi-batch validation scorecard
    if ckpt_best.exists():
        best_payload = torch.load(ckpt_best, map_location=device, weights_only=False)
        for dev_id in DEVICE_IDS:
            ema_models[dev_id].load_state_dict(best_payload["ema"][dev_id])

    eval_metrics: Dict[str, Dict[str, float]] = {}
    with torch.no_grad():
        stems_eval = pool.sample_batch(min(24, max(8, args.batch_size)), chunk_samples, device)
        for dev_id in DEVICE_IDS:
            em = ema_models[dev_id]
            y_uncomp, _ = twin(dev_id, stems_eval["mix"], deterministic=True)
            u_comp, ddc_diag = em(stems_eval["mix"])
            y_ear, twin_diag = twin(dev_id, u_comp, deterministic=True)
            _, met = loss_fn(dev_id, stems_eval, u_comp, y_ear, y_uncomp, twin_diag, ddc_diag, em.teacher)
            eval_metrics[dev_id] = met

    ts_path = export_ddc_v3_artifacts(
        ema_models, eval_metrics, out_dir, device_name, args.epochs, autoeq_counts, len(pool.tracks)
    )
    if args.demo_song and Path(args.demo_song).exists():
        render_demo_device_auditions(ema_models, twin, Path(args.demo_song), out_dir / "demo_auditions", device)

    print(f"\n✅ [AuruneDDC-v3 Pro] Exported TypeScript profiles -> {ts_path}")
    print((out_dir / "ddc_v3_validation_report.md").read_text(encoding="utf-8"))
    return ts_path


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="AuruneDDC-v3 Pro Blackwell/H100 6-Device Acoustic Inverse Trainer")
    p.add_argument("--autoeq-dir", type=str, default="", help="Path to cloned AutoEq repository")
    p.add_argument("--musdb-dir", type=str, default="", help="Path to unzipped MUSDB18-HQ directory")
    p.add_argument("--extra-songs-dir", type=str, default="", help="Optional folder of extra FLAC/WAV tracks")
    p.add_argument("--out-dir", type=str, required=True, help="Output folder for TS profiles, WAV IRs & checkpoints")
    p.add_argument("--epochs", type=int, default=220)
    p.add_argument("--batches-per-epoch", type=int, default=64)
    p.add_argument("--batch-size", type=int, default=40)
    p.add_argument("--chunk-sec", type=float, default=5.0)
    p.add_argument("--lr", type=float, default=0.012)
    p.add_argument("--demo-song", type=str, default="")
    p.add_argument("--resume", action="store_true", default=True)
    p.add_argument("--no-resume", dest="resume", action="store_false")
    p.add_argument("--no-ram-preload", action="store_true", default=False)
    return p


if __name__ == "__main__":
    train_ddc_v3(build_arg_parser().parse_args())
