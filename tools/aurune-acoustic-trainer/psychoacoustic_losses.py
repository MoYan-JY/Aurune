# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
"""
psychoacoustic_losses.py — Anti-Collapse 7D Psychoacoustic Loss + Inter-Profile Separation Suite (AAE-2.1):
  1. L_lufs:            Equal-loudness lock under K-weighting (strict A/B <= 0.25 LU)
  2. L_spectral_target: Distinct 6-profile genre target acoustic contours (audible separation from dry!)
  3. L_sibilance_guard: Rational 5.5–8.5 kHz guard — only penalizes harsh spikes > +3.2 dB (never smothers air!)
  4. L_mud_guard:       180–350 Hz mud suppression
  5. L_spatial_side:    Side-channel energy expansion & IACC target + hard mono-safety barrier (corr >= +0.48) + sub mono lock
  6. L_transient_punch: Sub + Mid-High onset crest/punch target
  7. L_true_peak:       4x oversampled True-Peak <= -1.0 dBTP safety gate
  8. L_anchor_reg:      Gentle ±25% identity regularization preventing collapse back to neutral dry
  9. L_inter_sep:       Joint Inter-Profile Separation Loss enforcing distinct acoustic fingerprints across all 6 profiles!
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

# Bold, unmistakable acoustic target contours — night-and-day signature character across all 6 flagship profiles!
PROFILE_TARGET_SPECS: Dict[str, Dict[str, object]] = {
    "aurune_dome_atmos": {
        "target_db": [4.2, -2.4, 0.0, 2.6, 1.2, 4.6],
        "target_side_boost_db": 6.4,
        "target_corr": 0.56,
        "target_transient": 1.06,
        "weights": {"lufs": 6.0, "spec": 3.0, "sib": 2.0, "mud": 2.4, "iacc": 3.4, "side": 3.4, "trans": 1.6, "tp": 14.0},
    },
    "aurune_harman_lab": {
        "target_db": [5.4, -1.8, 0.0, 3.2, 1.1, 2.8],
        "target_side_boost_db": 2.0,
        "target_corr": 0.80,
        "target_transient": 1.05,
        "weights": {"lufs": 8.0, "spec": 4.2, "sib": 2.0, "mud": 2.4, "iacc": 2.6, "side": 2.4, "trans": 1.6, "tp": 14.0},
    },
    "aurune_stage_x": {
        "target_db": [4.8, -3.4, 0.0, 3.4, 1.4, 3.6],
        "target_side_boost_db": 5.2,
        "target_corr": 0.60,
        "target_transient": 1.28,
        "weights": {"lufs": 6.0, "spec": 3.0, "sib": 2.0, "mud": 3.0, "iacc": 2.8, "side": 3.0, "trans": 4.8, "tp": 14.0},
    },
    "aurune_viper_pro": {
        "target_db": [7.0, -3.6, 0.0, 2.8, 1.8, 5.6],
        "target_side_boost_db": 5.0,
        "target_corr": 0.62,
        "target_transient": 1.22,
        "weights": {"lufs": 6.0, "spec": 3.8, "sib": 2.2, "mud": 3.2, "iacc": 2.6, "side": 2.8, "trans": 3.6, "tp": 14.0},
    },
    "aurune_midnight_ref": {
        "target_db": [3.6, -0.3, 0.0, -0.8, -4.0, -3.0],
        "target_side_boost_db": -3.2,
        "target_corr": 0.94,
        "target_transient": 0.93,
        "weights": {"lufs": 8.0, "spec": 4.2, "sib": 3.4, "mud": 1.2, "iacc": 3.2, "side": 3.0, "trans": 1.8, "tp": 14.0},
    },
    "aurune_speaker_max": {
        "target_db": [3.2, -2.6, 0.0, 4.5, 1.8, 3.8],
        "target_side_boost_db": 3.4,
        "target_corr": 0.70,
        "target_transient": 1.24,
        "weights": {"lufs": 6.0, "spec": 3.6, "sib": 2.0, "mud": 3.2, "iacc": 2.4, "side": 2.4, "trans": 3.8, "tp": 16.0},
    },
}

# Parameters protected by gentle ±25% identity regularization so genre personalities never collapse
IDENTITY_ANCHOR_KEYS = [
    "lowShelfDb",
    "mudCutDb",
    "presenceDb",
    "airShelfDb",
    "fatigueCutDb",
    "bassBoost",
    "clarity",
    "stereoWidth",
    "tubeWarmth",
    "crossfeed",
    "surroundReverb",
    "clariFiAmount",
    "transientAttack",
    "transientSustain",
    "bassPunch",
    "deEsserAmount",
    "vocalFocus",
    "diffSurround",
]

DB_KEYS = {"lowShelfDb", "mudCutDb", "presenceDb", "airShelfDb", "fatigueCutDb"}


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

    # 3. Sibilance (5.5-8.5kHz) & Mud (180-350Hz) indices
    sib_mask = ((freqs >= 5500.0) & (freqs <= 8500.0)).float().view(1, 1, -1)
    mud_mask = ((freqs >= 180.0) & (freqs <= 350.0)).float().view(1, 1, -1)
    sib_db = 10.0 * torch.log10(
        (torch.sum((X_out ** 2) * sib_mask, dim=(1, 2)) + 1e-12)
        / (torch.sum((X_in ** 2) * sib_mask, dim=(1, 2)) + 1e-12)
    )
    mud_db = 10.0 * torch.log10(
        (torch.sum((X_out ** 2) * mud_mask, dim=(1, 2)) + 1e-12)
        / (torch.sum((X_in ** 2) * mud_mask, dim=(1, 2)) + 1e-12)
    )

    # 4. Side-channel expansion dB (>=140Hz) measured strictly on TRUE-STEREO clips (avoid +67dB div-by-zero on mono WAVs!)
    mid_in = 0.5 * (x_in[:, 0, :] + x_in[:, 1, :])
    side_in = 0.5 * (x_in[:, 0, :] - x_in[:, 1, :])
    side_out = 0.5 * (x_out[:, 0, :] - x_out[:, 1, :])
    mid_in_pow = torch.mean(mid_in * mid_in, dim=-1) + 1e-10
    side_in_pow = torch.mean(side_in * side_in, dim=-1)
    side_out_pow = torch.mean(side_out * side_out, dim=-1) + 1e-10
    stereo_mask = (side_in_pow > (1e-4 * mid_in_pow)).float()
    raw_side_boost_db = 10.0 * torch.log10(side_out_pow / (side_in_pow + 1e-10))
    # Weighted mean strictly over true-stereo tracks in the batch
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

    # 5. Transient punch ratio (short-window crest ratio)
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

    # 9-D Acoustic Fingerprint vector for Inter-Profile Separation Loss
    fingerprint = torch.cat(
        [
            torch.mean(rel_band_deltas, dim=0),               # [6] spectral shape (dB)
            side_boost_stereo_mean.unsqueeze(0),              # [1] true-stereo Side boost (dB)
            (trans_ratio - 1.0).unsqueeze(0) * 10.0,          # [1] transient punch index
            corr_stereo_mean.unsqueeze(0) * 5.0,              # [1] true-stereo correlation index
        ],
        dim=0,
    )

    return {
        "lufs_delta": lufs_delta,
        "rel_band_deltas": rel_band_deltas,
        "sib_db": sib_db,
        "mud_db": mud_db,
        "side_boost_db": side_boost_stereo_mean,
        "mono_corr": corr,
        "mono_corr_stereo": corr_stereo_mean,
        "sub_corr": sub_corr,
        "trans_ratio": trans_ratio,
        "true_peak_dbtp": tp_dbtp,
        "fingerprint": fingerprint,
    }


def compute_anchor_regularization(
    clamped: Dict[str, torch.Tensor],
    anchor_cfg: Dict[str, float],
) -> torch.Tensor:
    """Allows ±22% fine optimization around each profile's signature anchor while preventing collapse."""
    reg = torch.tensor(0.0, device=next(iter(clamped.values())).device)
    for key in IDENTITY_ANCHOR_KEYS:
        if key not in clamped or key not in anchor_cfg:
            continue
        target = float(anchor_cfg[key])
        min_band = 0.35 if key in DB_KEYS else 0.055
        scale = max(min_band, abs(target) * 0.20)
        diff = torch.abs(clamped[key] - target)
        # Zero penalty inside ±20% sweet-spot; firm quadratic pull beyond ±20%!
        reg = reg + F.relu(diff - scale) ** 2 / (scale * scale)
    return reg


def compute_inter_profile_separation_loss(
    fingerprints: List[torch.Tensor],
    min_margin: float = 2.6,
) -> Tuple[torch.Tensor, float]:
    """
    Enforces pairwise acoustic separation across all 6 flagship profiles so every pair (i, j)
    remains audibly distinct in spectral contour, stereo width, and transient punch!
    """
    device = fingerprints[0].device
    sep_loss = torch.tensor(0.0, device=device)
    min_dist = 999.0
    n = len(fingerprints)
    for i in range(n):
        for j in range(i + 1, n):
            dist = torch.norm(fingerprints[i] - fingerprints[j], p=2)
            d_val = float(dist.item())
            if d_val < min_dist:
                min_dist = d_val
            sep_loss = sep_loss + F.relu(min_margin - dist) ** 2
    return sep_loss, round(min_dist, 3)


def compute_composite_loss(
    profile_id: str,
    x_in: torch.Tensor,
    x_out: torch.Tensor,
    sub_sig: torch.Tensor,
    clamped_params: Dict[str, torch.Tensor] | None = None,
    anchor_cfg: Dict[str, float] | None = None,
) -> Tuple[torch.Tensor, Dict[str, float], torch.Tensor]:
    spec = PROFILE_TARGET_SPECS[profile_id]
    w = spec["weights"]
    target_db = torch.tensor(spec["target_db"], dtype=torch.float32, device=x_in.device).view(1, 6)
    target_side_db = float(spec["target_side_boost_db"])
    target_corr = float(spec["target_corr"])
    target_trans = float(spec["target_transient"])

    m = compute_objective_metrics(x_in, x_out, sub_sig)

    l_lufs = torch.mean(m["lufs_delta"] ** 2)
    l_spec = torch.mean((m["rel_band_deltas"] - target_db) ** 2)
    # Rational sibilance guard: ONLY penalize truly piercing > +3.2 dB spikes!
    l_sib = torch.mean(F.relu(m["sib_db"] - 3.2) ** 2)
    l_mud = torch.mean(F.relu(m["mud_db"] + 0.4) ** 2)
    l_side = (m["side_boost_db"] - target_side_db) ** 2
    # IACC target on true-stereo tracks + hard mono-safety barrier (>= +0.48) + sub mono lock (>= +0.985)
    l_iacc = (
        (m["mono_corr_stereo"] - target_corr) ** 2
        + 10.0 * torch.mean(F.relu(0.48 - m["mono_corr"]) ** 2)
        + 6.0 * torch.mean(F.relu(0.985 - m["sub_corr"]) ** 2)
    )
    l_trans = (m["trans_ratio"] - target_trans) ** 2
    l_tp = F.relu(m["true_peak_dbtp"] + 1.0) ** 2

    l_anchor = (
        compute_anchor_regularization(clamped_params, anchor_cfg)
        if (clamped_params is not None and anchor_cfg is not None)
        else torch.tensor(0.0, device=x_in.device)
    )

    total = (
        w["lufs"] * l_lufs
        + w["spec"] * l_spec
        + w["sib"] * l_sib
        + w["mud"] * l_mud
        + w["side"] * l_side
        + w["iacc"] * l_iacc
        + w["trans"] * l_trans
        + w["tp"] * l_tp
        + 6.5 * l_anchor
    )

    summary = {
        "loss": float(total.item()),
        "loudnessDeltaLu": round(float(torch.mean(m["lufs_delta"].abs()).item()), 4),
        "truePeakDbtp": round(float(m["true_peak_dbtp"].item()), 3),
        "monoCorrelation": round(float(m["mono_corr_stereo"].item()), 4),
        "subCorrelation": round(float(torch.mean(m["sub_corr"]).item()), 4),
        "sideBoostDb": round(float(m["side_boost_db"].item()), 3),
        "sibilanceIndexDb": round(float(torch.mean(m["sib_db"]).item()), 3),
        "mudIndexDb": round(float(torch.mean(m["mud_db"]).item()), 3),
        "transientRetention": round(float(m["trans_ratio"].item()), 4),
    }
    return total, summary, m["fingerprint"]
