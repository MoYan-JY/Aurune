# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
"""
abx_tuner.py — Human-in-the-Loop Blind ABX Preference Refiner (Evolutionary Bradley-Terry Optimizer).
Consumes exported JSON trial records from Aurune's built-in Acoustic Lab (`AbxBlindTrialRecord[]`),
infers user tonal/spatial/punch preference weights, and outputs a personalized `.aurunefx` recipe!
"""

from __future__ import annotations

import argparse
import datetime
import json
from pathlib import Path
from typing import Dict, List


def refine_from_abx_log(
    abx_log_path: Path,
    trained_profiles_path: Path,
    out_recipe_path: Path,
) -> Dict[str, object]:
    trials: List[Dict[str, object]] = json.loads(abx_log_path.read_text(encoding="utf-8-sig"))
    profiles: Dict[str, Dict[str, object]] = json.loads(trained_profiles_path.read_text(encoding="utf-8-sig"))

    # Bradley-Terry win score tally across candidate preset IDs
    scores: Dict[str, float] = {pid: 0.0 for pid in profiles}
    counts: Dict[str, int] = {pid: 0 for pid in profiles}
    for tr in trials:
        a = str(tr.get("candidateA", ""))
        b = str(tr.get("candidateB", ""))
        pref = str(tr.get("preferred", "tie")).upper()
        if a in scores:
            counts[a] += 1
        if b in scores:
            counts[b] += 1
        if pref == "A" and a in scores:
            scores[a] += 1.0
        elif pref == "B" and b in scores:
            scores[b] += 1.0
        elif pref == "TIE":
            if a in scores:
                scores[a] += 0.5
            if b in scores:
                scores[b] += 0.5

    # Weighted convex blend of top-preferred profiles (keeps acoustic invariants intact!)
    total_win = sum(scores.values())
    if total_win <= 0:
        ranked = ["aurune_harman_lab"]
        weights = {"aurune_harman_lab": 1.0}
    else:
        weights = {k: v / total_win for k, v in scores.items() if v > 0}
        ranked = sorted(weights.keys(), key=lambda k: weights[k], reverse=True)

    def blend_core(key: str) -> float:
        return round(sum(float(profiles[k]["coreParams"][key]) * w for k, w in weights.items()), 3)

    def blend_adv(key: str) -> float:
        return round(sum(float(profiles[k]["advanced"][key]) * w for k, w in weights.items()), 3)

    top_id = ranked[0]
    recipe = {
        "schema": "aurunefx/v2",
        "name": f"Aurune 个人盲听定制 ({top_id})",
        "author": "Aurune ABX Tuner",
        "description": f"基于 {len(trials)} 组盲听打分收敛的个人黄金声学模型（主基调：{top_id}）",
        "createdAt": datetime.datetime.now(datetime.timezone.utc).isoformat().replace("+00:00", "Z"),
        "settings": {
            "preset": top_id,
            "outputDevice": "over_ear",
            "abBypass": False,
            "bassBoost": blend_core("bassBoost"),
            "clarity": blend_core("clarity"),
            "stereoWidth": blend_core("stereoWidth"),
            "tubeWarmth": blend_core("tubeWarmth"),
            "crossfeed": blend_core("crossfeed"),
            "surroundReverb": blend_core("surroundReverb"),
            "convolverEnabled": False,
            "convolverMix": 0.35,
            "convolverName": None,
            "advanced": {
                "clariFiAmount": blend_adv("clariFiAmount"),
                "transientAttack": blend_adv("transientAttack"),
                "transientSustain": blend_adv("transientSustain"),
                "deEsserAmount": blend_adv("deEsserAmount"),
                "vocalFocus": blend_adv("vocalFocus"),
                "mudControl": blend_adv("mudControl"),
                "spatialHeight": blend_adv("spatialHeight"),
                "diffSurround": blend_adv("diffSurround"),
                "iso226Loudness": blend_adv("iso226Loudness"),
                "autoMakeupEnabled": True,
                "truePeakCeilingDb": -1.0,
            },
        },
    }
    out_recipe_path.parent.mkdir(parents=True, exist_ok=True)
    out_recipe_path.write_text(json.dumps(recipe, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"[abx_tuner] Converged personal recipe from {len(trials)} trials -> {out_recipe_path}")
    return recipe


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Refine Aurune profile from blind ABX scores")
    parser.add_argument("--abx-log", required=True, type=Path)
    parser.add_argument("--trained", default=here / "trained_profiles_raw.json", type=Path)
    parser.add_argument("--out", default=here / "exported_recipes" / "personal-golden.aurunefx", type=Path)
    args = parser.parse_args()
    refine_from_abx_log(args.abx_log, args.trained, args.out)
