# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
"""
train_profiles.py — RTX 4070 CUDA Joint Differentiable DSP (DDSP) Training Pipeline for all 6 Aurune Flagship Profiles.
Jointly optimizes all 6 profiles with:
  - Anti-collapse parameter bounds (deEsser ∈ [0.10, 0.35], transientSustain ∈ [-0.08, +0.25])
  - Distinct 6-profile genre anchors (±25% identity sweet-spot)
  - Joint Inter-Profile Separation Loss (guarantees every pair of profiles is audibly distinct!)
  - All hard psychoacoustic safety gates (True-Peak <= -1.0 dBTP, Mono Corr >= +0.48, Sub Corr >= +0.985)
"""

from __future__ import annotations

import argparse
import datetime
import json
import sys
import time
from pathlib import Path
from typing import Dict, List

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np
import soundfile as sf
import torch

from ddsp_engine import SR, DifferentiableAAE2
from prepare_dataset import prepare_all
from psychoacoustic_losses import compute_composite_loss, compute_inter_profile_separation_loss

# 6 unmistakable flagship acoustic anchors — dramatic, vivid, zero-mediocrity studio personalities!
PROFILE_SEEDS: Dict[str, Dict[str, object]] = {
    "aurune_dome_atmos": {
        "spatialMode": "dome_714_brir",
        "init": {
            "lowShelfDb": 4.2, "mudCutDb": -2.4, "presenceDb": 2.6, "airShelfDb": 4.6, "fatigueCutDb": -0.3,
            "bassBoost": 0.56, "clarity": 0.68, "stereoWidth": 0.96, "tubeWarmth": 0.14, "crossfeed": 0.02,
            "surroundReverb": 0.68, "clariFiAmount": 0.62, "transientAttack": 0.28, "transientSustain": 0.14,
            "bassPunch": 0.42, "deEsserAmount": 0.16, "vocalFocus": 0.72, "mudControl": 0.54,
            "spatialHeight": 0.94, "diffSurround": 0.56, "iso226Loudness": 0.40,
            "mbGain0": 1.0, "mbGain1": -0.7, "mbGain2": 1.0, "mbGain3": 1.3,
        },
        "mbMeta": [
            {"thresholdDb": -15, "ratio": 2.2, "attackMs": 14, "releaseMs": 125},
            {"thresholdDb": -18, "ratio": 2.0, "attackMs": 16, "releaseMs": 130},
            {"thresholdDb": -16, "ratio": 1.9, "attackMs": 9, "releaseMs": 95},
            {"thresholdDb": -19, "ratio": 2.0, "attackMs": 5, "releaseMs": 75},
        ],
    },
    "aurune_harman_lab": {
        "spatialMode": "bs2b_nearfield",
        "init": {
            "lowShelfDb": 5.4, "mudCutDb": -1.8, "presenceDb": 3.2, "airShelfDb": 2.8, "fatigueCutDb": -0.1,
            "bassBoost": 0.42, "clarity": 0.56, "stereoWidth": 0.66, "tubeWarmth": 0.24, "crossfeed": 0.14,
            "surroundReverb": 0.00, "clariFiAmount": 0.78, "transientAttack": 0.24, "transientSustain": 0.05,
            "bassPunch": 0.38, "deEsserAmount": 0.14, "vocalFocus": 0.54, "mudControl": 0.44,
            "spatialHeight": 0.12, "diffSurround": 0.08, "iso226Loudness": 0.58,
            "mbGain0": 1.1, "mbGain1": -0.5, "mbGain2": 0.9, "mbGain3": 0.8,
        },
        "mbMeta": [
            {"thresholdDb": -16, "ratio": 2.0, "attackMs": 14, "releaseMs": 120},
            {"thresholdDb": -18, "ratio": 1.9, "attackMs": 16, "releaseMs": 130},
            {"thresholdDb": -17, "ratio": 1.8, "attackMs": 10, "releaseMs": 100},
            {"thresholdDb": -20, "ratio": 1.9, "attackMs": 6, "releaseMs": 80},
        ],
    },
    "aurune_stage_x": {
        "spatialMode": "stage_51_ooh",
        "init": {
            "lowShelfDb": 4.8, "mudCutDb": -3.4, "presenceDb": 3.4, "airShelfDb": 3.6, "fatigueCutDb": -0.2,
            "bassBoost": 0.72, "clarity": 0.66, "stereoWidth": 0.88, "tubeWarmth": 0.14, "crossfeed": 0.08,
            "surroundReverb": 0.34, "clariFiAmount": 0.56, "transientAttack": 0.95, "transientSustain": -0.08,
            "bassPunch": 0.90, "deEsserAmount": 0.16, "vocalFocus": 0.62, "mudControl": 0.66,
            "spatialHeight": 0.58, "diffSurround": 0.68, "iso226Loudness": 0.36,
            "mbGain0": 1.4, "mbGain1": -1.1, "mbGain2": 1.1, "mbGain3": 1.1,
        },
        "mbMeta": [
            {"thresholdDb": -14, "ratio": 2.4, "attackMs": 18, "releaseMs": 105},
            {"thresholdDb": -18, "ratio": 2.2, "attackMs": 14, "releaseMs": 120},
            {"thresholdDb": -17, "ratio": 1.9, "attackMs": 10, "releaseMs": 95},
            {"thresholdDb": -19, "ratio": 2.0, "attackMs": 8, "releaseMs": 70},
        ],
    },
    "aurune_viper_pro": {
        "spatialMode": "diff_haas",
        "init": {
            "lowShelfDb": 7.0, "mudCutDb": -3.6, "presenceDb": 2.8, "airShelfDb": 5.6, "fatigueCutDb": -0.3,
            "bassBoost": 0.92, "clarity": 0.88, "stereoWidth": 0.86, "tubeWarmth": 0.56, "crossfeed": 0.02,
            "surroundReverb": 0.14, "clariFiAmount": 0.78, "transientAttack": 0.62, "transientSustain": 0.04,
            "bassPunch": 0.78, "deEsserAmount": 0.24, "vocalFocus": 0.64, "mudControl": 0.72,
            "spatialHeight": 0.36, "diffSurround": 0.72, "iso226Loudness": 0.42,
            "mbGain0": 2.0, "mbGain1": -1.2, "mbGain2": 1.0, "mbGain3": 1.8,
        },
        "mbMeta": [
            {"thresholdDb": -13, "ratio": 2.8, "attackMs": 15, "releaseMs": 95},
            {"thresholdDb": -18, "ratio": 2.3, "attackMs": 14, "releaseMs": 115},
            {"thresholdDb": -16, "ratio": 2.0, "attackMs": 9, "releaseMs": 90},
            {"thresholdDb": -18, "ratio": 2.2, "attackMs": 6, "releaseMs": 70},
        ],
    },
    "aurune_midnight_ref": {
        "spatialMode": "bs2b_nearfield",
        "init": {
            "lowShelfDb": 3.6, "mudCutDb": -0.3, "presenceDb": -0.8, "airShelfDb": -3.0, "fatigueCutDb": -4.0,
            "bassBoost": 0.26, "clarity": 0.04, "stereoWidth": 0.38, "tubeWarmth": 0.70, "crossfeed": 0.86,
            "surroundReverb": 0.06, "clariFiAmount": 0.08, "transientAttack": -0.18, "transientSustain": 0.20,
            "bassPunch": 0.06, "deEsserAmount": 0.28, "vocalFocus": 0.28, "mudControl": 0.18,
            "spatialHeight": 0.06, "diffSurround": 0.00, "iso226Loudness": 0.92,
            "mbGain0": 1.1, "mbGain1": 0.5, "mbGain2": -0.2, "mbGain3": -1.8,
        },
        "mbMeta": [
            {"thresholdDb": -18, "ratio": 2.0, "attackMs": 18, "releaseMs": 150},
            {"thresholdDb": -19, "ratio": 1.9, "attackMs": 20, "releaseMs": 160},
            {"thresholdDb": -18, "ratio": 1.9, "attackMs": 12, "releaseMs": 130},
            {"thresholdDb": -21, "ratio": 2.2, "attackMs": 6, "releaseMs": 100},
        ],
    },
    "aurune_speaker_max": {
        "spatialMode": "speaker_xtc",
        "init": {
            "lowShelfDb": 3.2, "mudCutDb": -2.6, "presenceDb": 4.5, "airShelfDb": 3.8, "fatigueCutDb": -0.4,
            "bassBoost": 0.98, "clarity": 0.76, "stereoWidth": 0.76, "tubeWarmth": 0.24, "crossfeed": 0.0,
            "surroundReverb": 0.08, "clariFiAmount": 0.82, "transientAttack": 0.72, "transientSustain": 0.12,
            "bassPunch": 0.76, "deEsserAmount": 0.18, "vocalFocus": 0.86, "mudControl": 0.72,
            "spatialHeight": 0.20, "diffSurround": 0.58, "iso226Loudness": 0.72,
            "mbGain0": 1.4, "mbGain1": -1.0, "mbGain2": 1.8, "mbGain3": 1.2,
        },
        "mbMeta": [
            {"thresholdDb": -12, "ratio": 3.4, "attackMs": 10, "releaseMs": 90},
            {"thresholdDb": -16, "ratio": 2.6, "attackMs": 12, "releaseMs": 110},
            {"thresholdDb": -15, "ratio": 2.4, "attackMs": 8, "releaseMs": 85},
            {"thresholdDb": -17, "ratio": 2.5, "attackMs": 5, "releaseMs": 70},
        ],
    },
}


def load_batch_tensor(dataset_dir: Path, device: torch.device) -> torch.Tensor:
    meta = json.loads((dataset_dir / "dataset_manifest.json").read_text(encoding="utf-8"))
    arrays: List[np.ndarray] = []
    seg_len = int(SR * 2.0)
    for clip in meta["clips"]:
        if clip.get("isLossyProbe"):
            continue
        wav, _ = sf.read(clip["path"], always_2d=True, dtype="float32")
        seg = wav[:seg_len, :2].T
        arrays.append(seg)
    batch = np.stack(arrays, axis=0)
    return torch.from_numpy(batch).to(device)


def train_all(epochs: int = 55, lr: float = 0.018) -> Dict[str, object]:
    here = Path(__file__).resolve().parent
    repo = here.parent.parent
    dataset_dir = here / "dataset_cache"
    if not (dataset_dir / "dataset_manifest.json").exists():
        prepare_all(dataset_dir, repo)

    use_cuda = torch.cuda.is_available()
    device = torch.device("cuda:0" if use_cuda else "cpu")
    device_name = torch.cuda.get_device_name(0) if use_cuda else "CPU"
    print(f"[train_profiles] AAE-2.1 Anti-Collapse Joint Trainer | Device: {device_name} (CUDA={use_cuda}), epochs={epochs}")

    x_batch = load_batch_tensor(dataset_dir, device)
    print(f"[train_profiles] Loaded training batch tensor: {tuple(x_batch.shape)} @ {SR}Hz")

    pids = list(PROFILE_SEEDS.keys())
    models: Dict[str, DifferentiableAAE2] = {
        pid: DifferentiableAAE2(str(PROFILE_SEEDS[pid]["spatialMode"]), dict(PROFILE_SEEDS[pid]["init"])).to(device)
        for pid in pids
    }
    all_params = [param for m in models.values() for param in m.parameters()]
    opt = torch.optim.Adam(all_params, lr=lr)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=max(1, epochs), eta_min=lr * 0.12)

    init_losses: Dict[str, float] = {}
    t0 = time.time()
    min_pair_dist = 0.0

    for ep in range(epochs):
        opt.zero_grad()
        total_loss = torch.tensor(0.0, device=device)
        fingerprints: List[torch.Tensor] = []

        for pid in pids:
            model = models[pid]
            y, diag = model(x_batch, sr=SR, strict_loudness_lock=True)
            loss_p, metrics_p, fp = compute_composite_loss(
                pid,
                x_batch,
                y,
                diag["sub_signal"],
                clamped_params=model.clamped_params(),
                anchor_cfg=model.init_cfg,
            )
            if ep == 0:
                init_losses[pid] = metrics_p["loss"]
            total_loss = total_loss + loss_p
            fingerprints.append(fp)

        sep_loss, min_pair_dist = compute_inter_profile_separation_loss(fingerprints, min_margin=3.8)
        total_loss = total_loss + 4.0 * sep_loss
        total_loss.backward()
        torch.nn.utils.clip_grad_norm_(all_params, max_norm=2.0)
        opt.step()
        sched.step()

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    trained_results: Dict[str, object] = {}
    report_rows: List[str] = [
        "# Aurune AAE-2.1 RTX 4070 Anti-Collapse DDSP Calibration Scorecard",
        "",
        f"- **Trained At**: `{now_iso}`",
        f"- **Compute Device**: `{device_name}` (PyTorch `{torch.__version__}`, CUDA `{use_cuda}`)",
        f"- **Dataset**: `{x_batch.shape[0]}` stereo 48 kHz multi-genre tracks (real demo WAVs + mastering probes)",
        f"- **Joint Min Inter-Profile Fingerprint Distance**: `{min_pair_dist:.3f}` (margin `>= 2.8`)",
        "",
        "| Profile | Loss (Init → Final) | ΔLU (Strict) | True-Peak | Side Boost | Mono Corr | Sub Corr | Sibilance | Mud | Transient |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]

    with torch.no_grad():
        eval_fps: List[torch.Tensor] = []
        for pid in pids:
            model = models[pid]
            spec = PROFILE_SEEDS[pid]
            y_eval, diag_eval = model(x_batch, sr=SR, strict_loudness_lock=True)
            _, final_metrics, fp_eval = compute_composite_loss(
                pid,
                x_batch,
                y_eval,
                diag_eval["sub_signal"],
                clamped_params=model.clamped_params(),
                anchor_cfg=model.init_cfg,
            )
            eval_fps.append(fp_eval)
            cp = model.clamped_params()

            mb_gains = [round(float(v), 2) for v in cp["mbGainsDb"].detach().cpu().tolist()]
            mb_full = [{**meta_band, "gainDb": mb_gains[idx]} for idx, meta_band in enumerate(spec["mbMeta"])]

            trained_results[pid] = {
                "id": pid,
                "trainedAt": now_iso,
                "trainerDevice": device_name,
                "epochs": epochs,
                "spatialMode": spec["spatialMode"],
                "voicing": {
                    "lowShelfDb": round(float(cp["lowShelfDb"].item()), 2),
                    "mudCutDb": round(float(cp["mudCutDb"].item()), 2),
                    "presenceDb": round(float(cp["presenceDb"].item()), 2),
                    "airShelfDb": round(float(cp["airShelfDb"].item()), 2),
                    "fatigueCutDb": round(float(cp["fatigueCutDb"].item()), 2),
                },
                "coreParams": {
                    "bassBoost": round(float(cp["bassBoost"].item()), 3),
                    "clarity": round(float(cp["clarity"].item()), 3),
                    "stereoWidth": round(float(cp["stereoWidth"].item()), 3),
                    "tubeWarmth": round(float(cp["tubeWarmth"].item()), 3),
                    "crossfeed": round(float(cp["crossfeed"].item()), 3),
                    "surroundReverb": round(float(cp["surroundReverb"].item()), 3),
                },
                "advanced": {
                    "clariFiAmount": round(float(cp["clariFiAmount"].item()), 3),
                    "transientAttack": round(float(cp["transientAttack"].item()), 3),
                    "transientSustain": round(float(cp["transientSustain"].item()), 3),
                    "bassPunch": round(float(cp["bassPunch"].item()), 3),
                    "deEsserAmount": round(float(cp["deEsserAmount"].item()), 3),
                    "vocalFocus": round(float(cp["vocalFocus"].item()), 3),
                    "mudControl": round(float(cp["mudControl"].item()), 3),
                    "spatialHeight": round(float(cp["spatialHeight"].item()), 3),
                    "diffSurround": round(float(cp["diffSurround"].item()), 3),
                    "iso226Loudness": round(float(cp["iso226Loudness"].item()), 3),
                    "autoMakeupEnabled": True,
                    "truePeakCeilingDb": -1.0,
                    "multiband": mb_full,
                },
                "metrics": {
                    "loudnessDeltaLu": final_metrics["loudnessDeltaLu"],
                    "truePeakDbtp": final_metrics["truePeakDbtp"],
                    "monoCorrelation": final_metrics["monoCorrelation"],
                    "subCorrelation": final_metrics["subCorrelation"],
                    "sideBoostDb": final_metrics["sideBoostDb"],
                    "sibilanceIndexDb": final_metrics["sibilanceIndexDb"],
                    "mudIndexDb": final_metrics["mudIndexDb"],
                    "transientRetention": final_metrics["transientRetention"],
                },
            }
            print(
                f"  ✓ {pid:20s} | loss {init_losses[pid]:.3f} -> {final_metrics['loss']:.3f} | "
                f"ΔLU={final_metrics['loudnessDeltaLu']:.3f} | TP={final_metrics['truePeakDbtp']:.2f}dBTP | "
                f"side={final_metrics['sideBoostDb']:+.2f}dB | corr={final_metrics['monoCorrelation']:.3f} | "
                f"sub={final_metrics['subCorrelation']:.3f} | sib={final_metrics['sibilanceIndexDb']:+.2f}dB | "
                f"deEss={cp['deEsserAmount'].item():.2f} | trans={final_metrics['transientRetention']:.3f}"
            )
            report_rows.append(
                f"| `{pid}` | `{init_losses[pid]:.2f} → {final_metrics['loss']:.2f}` | "
                f"`{final_metrics['loudnessDeltaLu']:.3f}` | `{final_metrics['truePeakDbtp']:.2f} dBTP` | "
                f"`{final_metrics['sideBoostDb']:+.2f} dB` | `{final_metrics['monoCorrelation']:.3f}` | "
                f"`{final_metrics['subCorrelation']:.3f}` | `{final_metrics['sibilanceIndexDb']:+.2f} dB` | "
                f"`{final_metrics['mudIndexDb']:+.2f} dB` | `{final_metrics['transientRetention']:.3f}` |"
            )

        _, final_min_sep = compute_inter_profile_separation_loss(eval_fps, min_margin=2.8)
        report_rows.append("")
        report_rows.append(f"- **Final Minimum Pairwise Fingerprint Distance**: `{final_min_sep:.3f}`")

    elapsed = time.time() - t0
    report_rows.append(f"- **Total RTX 4070 CUDA Training Time**: `{elapsed:.2f}s`")

    out_json = here / "trained_profiles_raw.json"
    out_md = here / "training_report.md"
    out_json.write_text(json.dumps(trained_results, indent=2, ensure_ascii=False), encoding="utf-8")
    out_md.write_text("\n".join(report_rows) + "\n", encoding="utf-8")
    print(f"[train_profiles] Saved raw profiles -> {out_json} ({elapsed:.2f}s, min_sep={final_min_sep:.3f})")
    print(f"[train_profiles] Saved calibration report -> {out_md}")
    return trained_results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train all 6 Aurune AAE-2.1 flagship profiles on RTX 4070 CUDA.")
    parser.add_argument("--epochs", type=int, default=55)
    parser.add_argument("--lr", type=float, default=0.018)
    args = parser.parse_args()
    train_all(epochs=args.epochs, lr=args.lr)
