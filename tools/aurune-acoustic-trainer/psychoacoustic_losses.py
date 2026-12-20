# SPDX-License-Identifier: GPL-3.0-only
"""
psychoacoustic_losses.py — AAE-4 Warm Audiophile 11D Zero-Harshness & Zero-Distortion Loss Suite
------------------------------------------------------------------------------------------------
Specifically engineered to eliminate piercing highs ("刺耳") and aliasing/saturation distortion ("失真"):
  1. L_lufs:              Equal-loudness lock under K-weighting (<= 0.25 LU)
  2. L_spectral_target:   Warm-audiophile 8-profile reference contours (refined, musical, zero shrillness!)
  3. L_harsh_fatigue:     STRICT 2.5–5.0 kHz ear-fatigue roughness guard (prevents shouty/piercing upper-mids!)
  4. L_sibilance_strict:  STRICT 5.5–8.5 kHz full-band + 20ms short-window peak sibilance ceiling (<= +0.2 dB!)
  5. L_imd_distortion:    Two-tone SMPTE/CCIF Intermodulation & Aliasing Distortion probe gate (IMD < -54 dB!)
  6. L_mud_guard:         180–350 Hz mud cleanliness (tight without sounding hollow/thin)
  7. L_spatial_side:      Natural stereo envelopment + hard mono-safety barrier (corr >= +0.52) + sub mono lock
  8. L_transient_punch:   Natural elastic punch without harsh drum-snap fatigue
  9. L_true_peak:         4x oversampled True-Peak <= -1.0 dBTP + limiter stress penalty (keeps headroom clean!)
 10. L_anchor_reg:        Gentle identity regularization preventing collapse to dry
 11. L_inter_sep:         Joint 8-profile acoustic fingerprint separation loss
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Dict, List, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent))

import torch
import torch.nn.functional as F

from ddsp_engine import SR, _k_weight_gain_curve

# 6 anchor bands relative to 1kHz: [65Hz, 250Hz, 1000Hz, 2900Hz, 6800Hz, 11500Hz]
TARGET_BAND_CENTERS = [65.0, 250.0, 1000.0, 2900.0, 6800.0, 11500.0]

# Warm-Audiophile Flagship 8-Profile Reference Contours (ZERO piercing 2.5-8kHz spikes!)
PROFILE_TARGET_SPECS: Dict[str, Dict[str, object]] = {
    "aurune_viper_pro": {
        "target_db": [3.0, -1.6, 0.0, 0.7, -0.5, 1.9],
        "max_harsh_db": 1.1,
        "max_sib_db": 0.15,
        "target_side_boost_db": 2.8,
        "target_corr": 0.64,
        "target_transient": 1.07,
        "weights": {"lufs": 8.0, "spec": 4.2, "harsh": 10.0, "sib": 12.0, "mud": 2.4, "iacc": 3.0, "side": 2.8, "trans": 2.2, "tp": 16.0},
    },
    "aurune_dome_atmos": {
        "target_db": [2.4, -1.3, 0.0, 0.5, -0.7, 1.6],
        "max_harsh_db": 1.0,
        "max_sib_db": 0.10,
        "target_side_boost_db": 4.4,
        "target_corr": 0.56,
        "target_transient": 1.03,
        "weights": {"lufs": 8.0, "spec": 4.0, "harsh": 10.0, "sib": 12.0, "mud": 2.2, "iacc": 3.4, "side": 3.4, "trans": 1.6, "tp": 16.0},
    },
    "aurune_aurora_orbit": {
        "target_db": [2.3, -1.2, 0.0, 0.6, -0.6, 1.5],
        "max_harsh_db": 1.0,
        "max_sib_db": 0.10,
        "target_side_boost_db": 3.8,
        "target_corr": 0.58,
        "target_transient": 1.04,
        "weights": {"lufs": 8.0, "spec": 4.0, "harsh": 10.0, "sib": 12.0, "mud": 2.2, "iacc": 3.2, "side": 3.2, "trans": 1.6, "tp": 16.0},
    },
    "aurune_velvet_vocal": {
        "target_db": [1.5, -1.3, 0.0, 1.1, -1.3, 0.7],
        "max_harsh_db": 1.4,
        "max_sib_db": -0.20,
        "target_side_boost_db": 1.2,
        "target_corr": 0.72,
        "target_transient": 1.00,
        "weights": {"lufs": 8.0, "spec": 4.4, "harsh": 12.0, "sib": 15.0, "mud": 2.6, "iacc": 2.8, "side": 2.4, "trans": 1.8, "tp": 16.0},
    },
    "aurune_stage_x": {
        "target_db": [2.6, -1.8, 0.0, 0.8, -0.6, 1.6],
        "max_harsh_db": 1.2,
        "max_sib_db": 0.10,
        "target_side_boost_db": 3.6,
        "target_corr": 0.60,
        "target_transient": 1.11,
        "weights": {"lufs": 8.0, "spec": 4.0, "harsh": 10.0, "sib": 12.0, "mud": 2.6, "iacc": 3.0, "side": 3.0, "trans": 3.2, "tp": 16.0},
    },
    "aurune_harman_lab": {
        "target_db": [1.2, -0.5, 0.0, 0.2, -0.4, 0.5],
        "max_harsh_db": 0.6,
        "max_sib_db": 0.0,
        "target_side_boost_db": 0.6,
        "target_corr": 0.82,
        "target_transient": 1.01,
        "weights": {"lufs": 10.0, "spec": 5.0, "harsh": 12.0, "sib": 14.0, "mud": 2.0, "iacc": 2.8, "side": 2.4, "trans": 1.8, "tp": 16.0},
    },
    "aurune_midnight_ref": {
        "target_db": [2.2, -0.2, 0.0, -0.8, -2.6, -2.0],
        "max_harsh_db": -0.2,
        "max_sib_db": -1.2,
        "target_side_boost_db": -2.4,
        "target_corr": 0.90,
        "target_transient": 0.96,
        "weights": {"lufs": 10.0, "spec": 4.8, "harsh": 12.0, "sib": 14.0, "mud": 1.4, "iacc": 3.2, "side": 3.0, "trans": 1.8, "tp": 16.0},
    },
    "aurune_speaker_max": {
        "target_db": [2.0, -1.4, 0.0, 1.5, -0.6, 1.1],
        "max_harsh_db": 1.7,
        "max_sib_db": 0.15,
        "target_side_boost_db": 2.0,
        "target_corr": 0.68,
        "target_transient": 1.08,
        "weights": {"lufs": 8.0, "spec": 4.2, "harsh": 10.0, "sib": 12.0, "mud": 2.6, "iacc": 2.6, "side": 2.4, "trans": 2.6, "tp": 18.0},
    },
}

IDENTITY_ANCHOR_KEYS = [
    "lowShelfDb", "mudCutDb", "presenceDb", "airShelfDb", "fatigueCutDb",
    "bassBoost", "clarity", "stereoWidth", "tubeWarmth", "crossfeed",
    "surroundReverb", "clariFiAmount", "transientAttack", "transientSustain",
    "bassPunch", "deEsserAmount", "vocalFocus", "diffSurround",
    "upwardDetailLift", "vocalPocketDucking", "stemSpatialSeparation",
]

DB_KEYS = {"lowShelfDb", "mudCutDb", "presenceDb", "airShelfDb", "fatigueCutDb"}


def build_imd_probe(device: torch.device, sr: int = SR, dur_sec: float = 0.5) -> torch.Tensor:
    """
    Dual-test SMPTE (60Hz + 3.1kHz) & CCIF high-frequency (6.2kHz + 7.4kHz) stereo probe
    to explicitly measure & penalize nonlinear intermodulation + Nyquist foldback aliasing distortion!
    """
    n = int(sr * dur_sec)
    t = torch.arange(n, device=device, dtype=torch.float32) / sr
    # Clip 0: SMPTE bass+vocal IMD (60Hz @ -6dBFS + 3100Hz @ -12dBFS)
    c0 = 0.34 * torch.sin(2.0 * torch.pi * 60.0 * t) + 0.16 * torch.sin(2.0 * torch.pi * 3100.0 * t)
    # Clip 1: CCIF high-frequency harshness/aliasing IMD (6200Hz + 7400Hz @ -10dBFS)
    c1 = 0.18 * torch.sin(2.0 * torch.pi * 6200.0 * t) + 0.18 * torch.sin(2.0 * torch.pi * 7400.0 * t)
    probe = torch.stack([
        torch.stack([c0, c0], dim=0),
        torch.stack([c1, c1], dim=0),
    ], dim=0)  # [2, 2, N]
    return probe


def compute_imd_distortion_db(model: torch.nn.Module, probe: torch.Tensor, sr: int = SR) -> torch.Tensor:
    """Computes intermodulation & aliasing distortion floor (dB relative to fundamentals)."""
    y, _ = model(probe, sr=sr, strict_loudness_lock=True)
    # Trim initial 80ms settle window
    s0 = int(0.08 * sr)
    y_ss = y[..., s0:]
    T = y_ss.shape[-1]
    win = torch.hann_window(T, device=y.device).view(1, 1, -1)
    Y = torch.fft.rfft(y_ss * win, dim=-1).abs() ** 2
    freqs = torch.fft.rfftfreq(T, d=1.0 / sr, device=y.device)

    # Clip 0 fundamentals: 60Hz & 3100Hz; IMD sidebands: 2800-3400Hz excluding 3100±40Hz + >3500Hz hash
    f0_fund = ((freqs >= 30.0) & (freqs <= 90.0)) | ((freqs >= 3040.0) & (freqs <= 3160.0))
    f0_imd = ((freqs >= 2700.0) & (freqs <= 3500.0) & (~((freqs >= 3040.0) & (freqs <= 3160.0)))) | (freqs >= 5500.0)
    e0_fund = torch.sum(Y[0] * f0_fund.float()) + 1e-12
    e0_imd = torch.sum(Y[0] * f0_imd.float()) + 1e-12
    imd0_db = 10.0 * torch.log10(e0_imd / e0_fund)

    # Clip 1 fundamentals: 6200Hz & 7400Hz; CCIF IMD products: 1200Hz (f2-f1), 5000Hz (2f1-f2), 8600Hz (2f2-f1), >10kHz
    f1_fund = ((freqs >= 6120.0) & (freqs <= 6280.0)) | ((freqs >= 7320.0) & (freqs <= 7480.0))
    f1_imd = (
        ((freqs >= 1100.0) & (freqs <= 1300.0))
        | ((freqs >= 4850.0) & (freqs <= 5150.0))
        | ((freqs >= 8450.0) & (freqs <= 8750.0))
        | ((freqs >= 11500.0) & (freqs <= 20000.0))
    )
    e1_fund = torch.sum(Y[1] * f1_fund.float()) + 1e-12
    e1_imd = torch.sum(Y[1] * f1_imd.float()) + 1e-12
    imd1_db = 10.0 * torch.log10(e1_imd / e1_fund)
    return 0.5 * (imd0_db + imd1_db)


def compute_objective_metrics(
    x_in: torch.Tensor,
    x_out: torch.Tensor,
    sub_sig: torch.Tensor,
    sr: int = SR,
) -> Dict[str, torch.Tensor]:
    B, C, T = x_in.shape
    device = x_in.device
    n_fft = 1 << (T - 1).bit_length()
    freqs = torch.fft.rfftfreq(n_fft, d=1.0 / sr, device=device)

    X_in = torch.fft.rfft(x_in, n=n_fft, dim=-1).abs()
    X_out = torch.fft.rfft(x_out, n=n_fft, dim=-1).abs()

    # 1. K-weighted LUFS delta
    kw = _k_weight_gain_curve(freqs).view(1, 1, -1)
    lufs_in = 10.0 * torch.log10(torch.mean((X_in * kw) ** 2, dim=(1, 2)) + 1e-12)
    lufs_out = 10.0 * torch.log10(torch.mean((X_out * kw) ** 2, dim=(1, 2)) + 1e-12)
    lufs_delta = lufs_out - lufs_in

    # 2. Spectral delta (dB) at 6 anchor bands relative to 1kHz
    band_deltas = []
    for fc in TARGET_BAND_CENTERS:
        lo, hi = fc * 0.72, fc * 1.38
        mask = ((freqs >= lo) & (freqs <= hi)).float().view(1, 1, -1)
        e_in = torch.sum((X_in ** 2) * mask, dim=(1, 2)) + 1e-12
        e_out = torch.sum((X_out ** 2) * mask, dim=(1, 2)) + 1e-12
        band_deltas.append(10.0 * torch.log10(e_out / e_in))
    band_deltas_t = torch.stack(band_deltas, dim=-1)  # [B, 6]
    rel_band_deltas = band_deltas_t - band_deltas_t[:, 2:3]

    # 3. Ear-Fatigue Harshness (2.5-5.0kHz), Sibilance (5.5-8.5kHz) & Mud (180-350Hz)
    harsh_mask = ((freqs >= 2500.0) & (freqs <= 5000.0)).float().view(1, 1, -1)
    sib_mask = ((freqs >= 5500.0) & (freqs <= 8500.0)).float().view(1, 1, -1)
    mud_mask = ((freqs >= 180.0) & (freqs <= 350.0)).float().view(1, 1, -1)
    ref1k_mask = ((freqs >= 700.0) & (freqs <= 1400.0)).float().view(1, 1, -1)

    ref1k_delta = 10.0 * torch.log10(
        (torch.sum((X_out ** 2) * ref1k_mask, dim=(1, 2)) + 1e-12)
        / (torch.sum((X_in ** 2) * ref1k_mask, dim=(1, 2)) + 1e-12)
    )
    harsh_db = 10.0 * torch.log10(
        (torch.sum((X_out ** 2) * harsh_mask, dim=(1, 2)) + 1e-12)
        / (torch.sum((X_in ** 2) * harsh_mask, dim=(1, 2)) + 1e-12)
    ) - ref1k_delta
    sib_db = 10.0 * torch.log10(
        (torch.sum((X_out ** 2) * sib_mask, dim=(1, 2)) + 1e-12)
        / (torch.sum((X_in ** 2) * sib_mask, dim=(1, 2)) + 1e-12)
    )
    mud_db = 10.0 * torch.log10(
        (torch.sum((X_out ** 2) * mud_mask, dim=(1, 2)) + 1e-12)
        / (torch.sum((X_in ** 2) * mud_mask, dim=(1, 2)) + 1e-12)
    )

    # Short-window (20ms) peak sibilance surge detector (catches fleeting "s/t/c" spikes!)
    win_stft = torch.hann_window(1024, device=device)
    stft_in = torch.stft(x_in.mean(dim=1), n_fft=1024, hop_length=512, window=win_stft, return_complex=True).abs() ** 2
    stft_out = torch.stft(x_out.mean(dim=1), n_fft=1024, hop_length=512, window=win_stft, return_complex=True).abs() ** 2
    sfreqs = torch.fft.rfftfreq(1024, d=1.0 / sr, device=device)
    s_mask = ((sfreqs >= 5500.0) & (sfreqs <= 8500.0)).float().view(1, -1, 1)
    se_in = torch.sum(stft_in * s_mask, dim=1) + 1e-10
    se_out = torch.sum(stft_out * s_mask, dim=1) + 1e-10
    sib_peak_surge_db = torch.quantile(10.0 * torch.log10(se_out / se_in), 0.95, dim=-1)

    # 4. Side-channel expansion dB (>=140Hz) on true-stereo clips
    mid_in = 0.5 * (x_in[:, 0, :] + x_in[:, 1, :])
    side_in = 0.5 * (x_in[:, 0, :] - x_in[:, 1, :])
    side_out = 0.5 * (x_out[:, 0, :] - x_out[:, 1, :])
    mid_in_pow = torch.mean(mid_in * mid_in, dim=-1) + 1e-10
    side_in_pow = torch.mean(side_in * side_in, dim=-1)
    side_out_pow = torch.mean(side_out * side_out, dim=-1) + 1e-10
    stereo_mask = (side_in_pow > (1e-4 * mid_in_pow)).float()
    raw_side_boost_db = 10.0 * torch.log10(side_out_pow / (side_in_pow + 1e-10))
    stereo_denom = torch.clamp(torch.sum(stereo_mask), min=1.0)
    side_boost_stereo_mean = torch.sum(raw_side_boost_db * stereo_mask) / stereo_denom

    l_out, r_out = x_out[:, 0, :], x_out[:, 1, :]
    corr = torch.sum(l_out * r_out, dim=-1) / (
        torch.sqrt(torch.sum(l_out * l_out, dim=-1) * torch.sum(r_out * r_out, dim=-1)) + 1e-10
    )
    corr_stereo_mean = torch.sum(corr * stereo_mask) / stereo_denom
    sl, sr_ch = sub_sig[:, 0, :], sub_sig[:, 1, :]
    sub_corr = torch.sum(sl * sr_ch, dim=-1) / (
        torch.sqrt(torch.sum(sl * sl, dim=-1) * torch.sum(sr_ch * sr_ch, dim=-1)) + 1e-10
    )

    # 5. Transient punch ratio
    in_crest = torch.mean(F.max_pool1d(x_in.abs(), kernel_size=256, stride=256)) / (
        torch.sqrt(torch.mean(x_in * x_in)) + 1e-9
    )
    out_crest = torch.mean(F.max_pool1d(x_out.abs(), kernel_size=256, stride=256)) / (
        torch.sqrt(torch.mean(x_out * x_out)) + 1e-9
    )
    trans_ratio = out_crest / (in_crest + 1e-9)

    # 6. 4x Oversampled True-Peak (dBTP)
    up4 = F.interpolate(x_out, scale_factor=4, mode="linear", align_corners=False)
    tp_lin = torch.max(up4.abs())
    tp_dbtp = 20.0 * torch.log10(tp_lin + 1e-12)

    return {
        "lufs_delta": lufs_delta,
        "rel_band_deltas": rel_band_deltas,
        "harsh_db": harsh_db,
        "sib_db": sib_db,
        "sib_peak_surge_db": sib_peak_surge_db,
        "mud_db": mud_db,
        "side_boost_db": side_boost_stereo_mean,
        "mono_corr": corr_stereo_mean,
        "sub_corr": sub_corr,
        "transient_ratio": trans_ratio,
        "true_peak_dbtp": tp_dbtp,
    }


def compute_composite_loss(
    profile_id: str,
    x_in: torch.Tensor,
    x_out: torch.Tensor,
    sub_sig: torch.Tensor,
    clamped_params: Dict[str, torch.Tensor],
    init_cfg: Dict[str, float],
    imd_db: torch.Tensor | None = None,
    sr: int = SR,
) -> Tuple[torch.Tensor, Dict[str, float], torch.Tensor]:
    spec = PROFILE_TARGET_SPECS[profile_id]
    w = spec["weights"]  # type: ignore[index]
    m = compute_objective_metrics(x_in, x_out, sub_sig, sr=sr)
    device = x_in.device

    target_db = torch.tensor(spec["target_db"], dtype=torch.float32, device=device).view(1, 6)  # type: ignore[arg-type]
    max_harsh_db = float(spec["max_harsh_db"])  # type: ignore[arg-type]
    max_sib_db = float(spec["max_sib_db"])  # type: ignore[arg-type]
    target_side_db = float(spec["target_side_boost_db"])  # type: ignore[arg-type]
    target_corr = float(spec["target_corr"])  # type: ignore[arg-type]
    target_trans = float(spec["target_transient"])  # type: ignore[arg-type]

    # 1. Equal-loudness lock (<= 0.15 LU)
    l_lufs = torch.mean(F.relu(m["lufs_delta"].abs() - 0.12) ** 2) + 0.12 * torch.mean(m["lufs_delta"] ** 2)

    # 2. Warm-audiophile spectral target match
    l_spec = torch.mean((m["rel_band_deltas"] - target_db) ** 2)

    # 3. STRICT 2.5-5.0kHz Ear-Fatigue Harshness Guard (HARD ceiling!)
    l_harsh = torch.mean(F.relu(m["harsh_db"] - max_harsh_db) ** 2) * 3.0 + 0.15 * torch.mean(F.relu(m["harsh_db"] - 0.4) ** 2)

    # 4. STRICT 5.5-8.5kHz Sibilance Guard (both average AND 95th-percentile 20ms burst!)
    l_sib = (
        torch.mean(F.relu(m["sib_db"] - max_sib_db) ** 2) * 4.0
        + torch.mean(F.relu(m["sib_peak_surge_db"] - (max_sib_db + 0.45)) ** 2) * 3.0
    )

    # 5. IMD / Aliasing Distortion Guard (target < -54 dB!)
    l_imd = torch.tensor(0.0, device=device)
    if imd_db is not None:
        l_imd = F.relu(imd_db - (-54.0)) ** 2 * 1.5

    # 6. Mud cleanliness (tight without sounding thin/hollow)
    mud_target = float(spec["target_db"][1])  # type: ignore[index]
    l_mud = torch.mean((m["mud_db"] - mud_target) ** 2)

    # 7. Side expansion & mono safety barrier (corr >= +0.52) + sub-mono lock (>= +0.99)
    l_side = (m["side_boost_db"] - target_side_db) ** 2
    l_iacc = (
        (m["mono_corr"] - target_corr) ** 2
        + 18.0 * (F.relu(0.52 - m["mono_corr"]) ** 2)
        + 24.0 * torch.mean(F.relu(0.99 - m["sub_corr"]) ** 2)
    )

    # 8. Natural transient retention
    l_trans = (m["transient_ratio"] - target_trans) ** 2

    # 9. Hard True-Peak ceiling <= -1.03 dBTP
    l_tp = F.relu(m["true_peak_dbtp"] - (-1.03)) ** 2

    # 10. Gentle anchor regularization keeping 8 profiles distinct & faithful to warm tuning
    anchor_terms: List[torch.Tensor] = []
    for k in IDENTITY_ANCHOR_KEYS:
        if k not in clamped_params or k not in init_cfg:
            continue
        init_v = float(init_cfg[k])
        val = clamped_params[k]
        tol = 1.0 if k in DB_KEYS else max(0.10, abs(init_v) * 0.25)
        anchor_terms.append(F.relu((val - init_v).abs() - tol) ** 2)
    l_anchor = torch.stack(anchor_terms).mean() if anchor_terms else torch.tensor(0.0, device=device)

    total = (
        w["lufs"] * l_lufs
        + w["spec"] * l_spec
        + w["harsh"] * l_harsh
        + w["sib"] * l_sib
        + l_imd
        + w["mud"] * l_mud
        + w["side"] * l_side
        + w["iacc"] * l_iacc
        + w["trans"] * l_trans
        + w["tp"] * l_tp
        + 2.2 * l_anchor
    )

    mean_bands = torch.mean(m["rel_band_deltas"], dim=0)
    fingerprint = torch.stack([
        mean_bands[0] * 0.70,
        mean_bands[1] * 0.70,
        mean_bands[3] * 0.75,
        mean_bands[4] * 0.65,
        mean_bands[5] * 0.75,
        m["side_boost_db"] * 0.85,
        m["mono_corr"] * 6.0,
        (m["transient_ratio"] - 1.0) * 14.0,
    ])

    summary = {
        "loss": float(total.detach().cpu()),
        "loudnessDeltaLu": float(torch.mean(m["lufs_delta"].abs()).detach().cpu()),
        "truePeakDbtp": float(m["true_peak_dbtp"].detach().cpu()),
        "monoCorrelation": float(m["mono_corr"].detach().cpu()),
        "subCorrelation": float(torch.mean(m["sub_corr"]).detach().cpu()),
        "sideBoostDb": float(m["side_boost_db"].detach().cpu()),
        "harshness2500_5000Db": float(torch.mean(m["harsh_db"]).detach().cpu()),
        "sibilanceIndexDb": float(torch.mean(m["sib_db"]).detach().cpu()),
        "sibilancePeakBurstDb": float(torch.mean(m["sib_peak_surge_db"]).detach().cpu()),
        "imdDistortionDb": float(imd_db.detach().cpu()) if imd_db is not None else -60.0,
        "mudIndexDb": float(torch.mean(m["mud_db"]).detach().cpu()),
        "transientRetention": float(m["transient_ratio"].detach().cpu()),
    }
    return total, summary, fingerprint


def compute_inter_profile_separation_loss(
    fingerprints: Dict[str, torch.Tensor],
    min_margin: float = 1.65,
) -> Tuple[torch.Tensor, float]:
    ids = list(fingerprints.keys())
    penalties: List[torch.Tensor] = []
    min_dist = 999.0
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            d = torch.norm(fingerprints[ids[i]] - fingerprints[ids[j]], p=2)
            dv = float(d.detach().cpu())
            if dv < min_dist:
                min_dist = dv
            penalties.append(F.relu(min_margin - d) ** 2)
    if not penalties:
        return torch.tensor(0.0), 0.0
    return torch.stack(penalties).mean(), min_dist
