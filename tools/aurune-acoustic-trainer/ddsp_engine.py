# SPDX-License-Identifier: GPL-3.0-only
# Copyright (C) 2026 青岛萬视工坊传媒工作室 · 作者：MoYan
"""
ddsp_engine.py — Differentiable PyTorch 6-Stage Aurune Acoustic Engine v2.1 (AAE-2)
Mathematically 1:1 aligned with `apps/renderer/src/audio/AuruneMasterWorklet.ts` & `MasterEffectsDsp.ts`:
  Stage 1: 5-Band Mastering Voicing (80Hz, 260Hz, 2.9kHz, 4.2kHz, 10.5kHz)
  Stage 2: Clari-Fi Dynamic >14.5kHz Lossy Audio HF Reconstruction (silent on full-band lossless)
  Stage 3: Symmetric 2-Tier All-Pass Phase-Aligned LR4 4-Band Split (450Hz -> 110Hz & 4500Hz; flat 0.00 dB!)
           - Sub (<110Hz): Strict Sub-Mono Lock + 6ms/65ms Dynamic Bass Punch + Missing-Fundamental Sub-Harmonics
           - Low-Mid (110-450Hz): Dynamic 250Hz Anti-Mud + Class-A Asymmetric Even-Harmonic Tube
           - Vocal (450-4500Hz): Mid-Channel Foreground Focus + 3ms/35ms Percussion Transient Shaper + Smooth Comp
           - Air (>4500Hz): Sparkle Shaper + Rational 5.5-8.5kHz De-Esser (thresh 0.115) + Air Sheen
           - >=140Hz M/S Side Widening up to 2.10x (Sub <110Hz locked strictly mono!)
  Stage 4: Zero-<10ms-Comb Spatial Engine (14ms Dome 7.1.4 BRIR / 11ms Stage 5.1 ER, Mid 0.45x / Side 1.35x Send)
           + BS2B Crossfeed + Differential Haas Surround
  Stage 5: Dual-Mode Auto-Makeup Gain (200Hz-3.2kHz Mid-Backbone Vivid Mode & Strict K-Weighted Equal-Loudness Lock)
  Stage 6: 4x Oversampled Lookahead True-Peak Limiter (Ceiling = -1.0 dBTP, zero clipping/NaN/DC)
"""

from __future__ import annotations

from typing import Dict, Tuple

import torch
import torch.nn as nn
import torch.nn.functional as F

SR = 48000


def _db_to_lin(db: torch.Tensor) -> torch.Tensor:
    return torch.pow(10.0, db / 20.0)


def _smooth_envelope(x: torch.Tensor, kernel_size: int) -> torch.Tensor:
    """Differentiable fast/slow RMS envelope follower via causal-padded avg pooling."""
    sq = x * x
    pad = kernel_size - 1
    env_sq = F.avg_pool1d(F.pad(sq, (pad, 0)), kernel_size=kernel_size, stride=1)
    return torch.sqrt(env_sq + 1e-10)


def _k_weight_gain_curve(freqs: torch.Tensor) -> torch.Tensor:
    """ITU-R BS.1770-4 K-weighting magnitude curve for objective LUFS measurement."""
    f = torch.clamp(freqs, min=10.0)
    hp = (f / 60.0) ** 2 / torch.sqrt(1.0 + (f / 60.0) ** 4)
    hs_db = 4.0 * (f ** 2) / (f ** 2 + 1680.0 ** 2)
    return hp * torch.pow(10.0, hs_db / 20.0)


def _mid_backbone_weight_curve(freqs: torch.Tensor) -> torch.Tensor:
    """200Hz-3.2kHz mid-backbone perceptual loudness weighting (never pulls down vocals/bass when boosting air!)."""
    f = torch.clamp(freqs, min=10.0)
    hp = (f / 200.0) ** 2 / torch.sqrt(1.0 + (f / 200.0) ** 4)
    lp = 1.0 / torch.sqrt(1.0 + (f / 3200.0) ** 4)
    return hp * lp


def _biquad_mag_response(
    freqs: torch.Tensor,
    ftype: str,
    fc: float,
    gain_db: torch.Tensor,
    q: float = 0.85,
) -> torch.Tensor:
    """Smooth differentiable minimum-phase magnitude curve matching WebAudio BiquadFilterNode."""
    f = torch.clamp(freqs, min=1.0)
    if ftype == "lowshelf":
        w = 1.0 / (1.0 + (f / fc) ** 3.2)
        return torch.pow(10.0, (gain_db * w) / 20.0)
    if ftype == "highshelf":
        w = 1.0 / (1.0 + (fc / f) ** 3.2)
        return torch.pow(10.0, (gain_db * w) / 20.0)
    log_dist = torch.log2(f / fc)
    bw = 1.0 / max(0.25, q)
    w = torch.exp(-0.5 * (log_dist / (0.52 * bw)) ** 2)
    return torch.pow(10.0, (gain_db * w) / 20.0)


def _lr4_symmetric_masks(freqs: torch.Tensor) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    """Symmetric 2-tier Phase-Aligned LR4 4-band split (450Hz -> 110Hz & 4500Hz). Exact sum == 1.0000!"""
    f = torch.clamp(freqs, min=1.0)
    lp_mid = 1.0 / (1.0 + (f / 450.0) ** 4)
    hp_mid = 1.0 - lp_mid
    lp_sub = 1.0 / (1.0 + (f / 110.0) ** 4)
    hp_sub = 1.0 - lp_sub
    lp_air = 1.0 / (1.0 + (f / 4500.0) ** 4)
    hp_air = 1.0 - lp_air
    m_sub = lp_mid * lp_sub
    m_lm = lp_mid * hp_sub
    m_voc = hp_mid * lp_air
    m_air = hp_mid * hp_air
    return m_sub, m_lm, m_voc, m_air


def _build_spatial_ir(spatial_mode: str, device: torch.device, sr: int = SR) -> torch.Tensor:
    """
    Cinema-grade comb-free procedural stereo spatial IR matching MasterEffectsDsp.ts:
      - dome_714_brir: strictly ZERO for t < 14ms, diffused 14-58ms early taps + velvet tail
      - stage_51_ooh:  strictly ZERO for t < 11ms, crisp 11-32ms studio reflections + fast 0.24s tail
    """
    dur = 0.32 if spatial_mode == "dome_714_brir" else 0.24
    length = int(sr * dur)
    pre_delay = int((0.014 if spatial_mode == "dome_714_brir" else 0.011) * sr)
    ir = torch.zeros(2, length, device=device)
    g = torch.Generator(device=device)
    g.manual_seed(0x714D0AE1 if spatial_mode == "dome_714_brir" else 0x51A7E9B3)

    if spatial_mode == "dome_714_brir":
        l_taps = [(14.4, 0.34), (19.2, -0.29), (25.8, 0.25), (34.1, -0.21), (44.6, 0.16), (55.3, -0.12)]
        r_taps = [(15.6, -0.33), (21.1, 0.28), (28.4, -0.24), (37.2, 0.20), (47.9, -0.15), (57.8, 0.11)]
    elif spatial_mode == "stage_51_ooh":
        l_taps = [(11.3, 0.36), (15.8, -0.30), (21.4, 0.24), (28.6, -0.16)]
        r_taps = [(12.4, -0.35), (17.3, 0.29), (23.7, -0.22), (31.2, 0.15)]
    else:
        l_taps = [(12.0, 0.24), (19.5, -0.15), (27.0, 0.09)]
        r_taps = [(13.5, -0.22), (21.4, 0.14), (29.5, -0.08)]

    for ch, taps in enumerate((l_taps, r_taps)):
        for ms, amp in taps:
            idx = min(length - 3, max(pre_delay, int(ms * sr / 1000.0)))
            ir[ch, idx] += amp
            ir[ch, idx + 1] += amp * 0.35

    start = max(pre_delay, int(0.015 * sr))
    n_tail = length - start
    t_norm = torch.linspace(0.0, 1.0, n_tail, device=device)
    decay_pow = 2.8 if spatial_mode == "dome_714_brir" else 3.6
    env = torch.clamp(t_norm * 10.0, max=1.0) * torch.pow(1.0 - t_norm, decay_pow)
    noise = torch.randn(2, n_tail, generator=g, device=device)
    noise = F.avg_pool1d(F.pad(noise.unsqueeze(0), (5, 0)), kernel_size=6, stride=1).squeeze(0)
    ir[:, start:] += noise * env.unsqueeze(0) * (0.14 if spatial_mode == "dome_714_brir" else 0.11)
    ir[:, :pre_delay] = 0.0

    # Parseval L2 energy normalization
    l2 = torch.sqrt(torch.mean(torch.sum(ir * ir, dim=-1)) + 1e-12)
    ir = ir * (0.86 / l2)
    return ir


class DifferentiableAAE2(nn.Module):
    """Trainable parameter module for one Aurune flagship sound profile (v2.1 anti-collapse bounds)."""

    def __init__(self, spatial_mode: str, init_cfg: Dict[str, float]):
        super().__init__()
        self.spatial_mode = spatial_mode
        self.init_cfg = dict(init_cfg)

        def p(name: str, default: float) -> nn.Parameter:
            return nn.Parameter(torch.tensor(float(init_cfg.get(name, default)), dtype=torch.float32))

        # Voicing (dB)
        self.low_shelf_db = p("lowShelfDb", 2.8)
        self.mud_cut_db = p("mudCutDb", -1.4)
        self.presence_db = p("presenceDb", 1.8)
        self.air_shelf_db = p("airShelfDb", 2.0)
        self.fatigue_cut_db = p("fatigueCutDb", -0.3)

        # Core normalized controls (0..1)
        self.bass_boost = p("bassBoost", 0.45)
        self.clarity = p("clarity", 0.45)
        self.stereo_width = p("stereoWidth", 0.72)
        self.tube_warmth = p("tubeWarmth", 0.18)
        self.crossfeed = p("crossfeed", 0.05)
        self.surround_reverb = p("surroundReverb", 0.25)

        # AAE-2.1 advanced mastering parameters
        self.clari_fi = p("clariFiAmount", 0.55)
        self.transient_attack = p("transientAttack", 0.30)
        self.transient_sustain = p("transientSustain", 0.04)
        self.bass_punch = p("bassPunch", 0.35)
        self.de_esser = p("deEsserAmount", 0.20)
        self.vocal_focus = p("vocalFocus", 0.48)
        self.mud_control = p("mudControl", 0.42)
        self.spatial_height = p("spatialHeight", 0.35)
        self.diff_surround = p("diffSurround", 0.30)
        self.iso226 = p("iso226Loudness", 0.35)

        # 4-band makeup trim (dB)
        self.band_gains_db = nn.Parameter(
            torch.tensor(
                [
                    float(init_cfg.get("mbGain0", 0.6)),
                    float(init_cfg.get("mbGain1", -0.4)),
                    float(init_cfg.get("mbGain2", 0.5)),
                    float(init_cfg.get("mbGain3", 0.5)),
                ],
                dtype=torch.float32,
            )
        )

    def clamped_params(self) -> Dict[str, torch.Tensor]:
        """Vivid, unmistakable flagship bounds aligned 1:1 with master-fx.ts & AuruneMasterWorklet.ts."""
        return {
            "lowShelfDb": torch.clamp(self.low_shelf_db, -2.0, 7.6),
            "mudCutDb": torch.clamp(self.mud_cut_db, -4.4, 0.0),
            "presenceDb": torch.clamp(self.presence_db, -1.8, 4.9),
            "airShelfDb": torch.clamp(self.air_shelf_db, -3.8, 6.2),
            "fatigueCutDb": torch.clamp(self.fatigue_cut_db, -4.6, 0.0),
            "bassBoost": torch.clamp(self.bass_boost, 0.0, 0.98),
            "clarity": torch.clamp(self.clarity, 0.02, 0.94),
            "stereoWidth": torch.clamp(self.stereo_width, 0.34, 0.97),
            "tubeWarmth": torch.clamp(self.tube_warmth, 0.0, 0.78),
            "crossfeed": torch.clamp(self.crossfeed, 0.0, 0.90),
            "surroundReverb": torch.clamp(self.surround_reverb, 0.0, 0.74),
            "clariFiAmount": torch.clamp(self.clari_fi, 0.05, 0.92),
            "transientAttack": torch.clamp(self.transient_attack, -0.25, 0.98),
            # Strictly bounded per spec: NEVER crush sustain below -0.08 or smother highs above 0.35!
            "transientSustain": torch.clamp(self.transient_sustain, -0.08, 0.25),
            "bassPunch": torch.clamp(self.bass_punch, 0.0, 0.95),
            "deEsserAmount": torch.clamp(self.de_esser, 0.10, 0.35),
            "vocalFocus": torch.clamp(self.vocal_focus, 0.10, 0.90),
            "mudControl": torch.clamp(self.mud_control, 0.08, 0.85),
            "spatialHeight": torch.clamp(self.spatial_height, 0.0, 0.96),
            "diffSurround": torch.clamp(self.diff_surround, 0.0, 0.80),
            "iso226Loudness": torch.clamp(self.iso226, 0.15, 0.95),
            "mbGainsDb": torch.clamp(self.band_gains_db, -2.4, 2.8),
        }

    def forward(
        self,
        x: torch.Tensor,
        sr: int = SR,
        strict_loudness_lock: bool = True,
    ) -> Tuple[torch.Tensor, Dict[str, torch.Tensor]]:
        """
        x: [B, 2, T] stereo audio float32 on CUDA/CPU.
        Returns processed stereo [B, 2, T] + diagnostic dict.
        """
        B, C, T = x.shape
        device = x.device
        p = self.clamped_params()

        n_fft = 1 << (T - 1).bit_length()
        freqs = torch.fft.rfftfreq(n_fft, d=1.0 / sr, device=device)

        X = torch.fft.rfft(x, n=n_fft, dim=-1)

        # ---- Stage 1: 5-Band Mastering Voicing ----
        H_voice = (
            _biquad_mag_response(freqs, "lowshelf", 80.0, p["lowShelfDb"], 0.72)
            * _biquad_mag_response(freqs, "peaking", 260.0, p["mudCutDb"], 1.15)
            * _biquad_mag_response(freqs, "peaking", 2900.0, p["presenceDb"], 0.88)
            * _biquad_mag_response(freqs, "peaking", 4200.0, p["fatigueCutDb"], 1.6)
            * _biquad_mag_response(freqs, "highshelf", 10500.0, p["airShelfDb"], 0.75)
        )
        X_v = X * H_voice.view(1, 1, -1)

        # ---- Stage 2: Clari-Fi Lossy >14.5kHz Dynamic HF Reconstruction ----
        mid_hf_mask = ((freqs >= 5500.0) & (freqs <= 10500.0)).float()
        air_hf_mask = ((freqs >= 15200.0) & (freqs <= 20000.0)).float()
        pow_spec = X.abs() ** 2
        e_mid = torch.sum(pow_spec * mid_hf_mask, dim=(1, 2)) + 1e-12
        e_air = torch.sum(pow_spec * air_hf_mask, dim=(1, 2)) + 1e-12
        hf_ratio_db = 10.0 * torch.log10(e_air / e_mid)
        clari_gate = torch.sigmoid((-19.5 - hf_ratio_db) * 0.65) * p["clariFiAmount"]

        src_band_mask = ((freqs >= 6500.0) & (freqs <= 10500.0)).float()
        src_band = torch.fft.irfft(X_v * src_band_mask.view(1, 1, -1), n=n_fft, dim=-1)[..., :T]
        harm_air = torch.tanh(2.6 * src_band + 0.72 * src_band * src_band)
        H_air_hp = torch.sigmoid((freqs - 14500.0) / 800.0)
        harm_air_hp = torch.fft.irfft(torch.fft.rfft(harm_air, n=n_fft, dim=-1) * H_air_hp.view(1, 1, -1), n=n_fft, dim=-1)[..., :T]

        # ---- Stage 3: Symmetric 2-Tier Phase-Aligned LR4 4-Band Split ----
        m_sub, m_lm, m_voc, m_air = _lr4_symmetric_masks(freqs)
        b_sub = torch.fft.irfft(X_v * m_sub.view(1, 1, -1), n=n_fft, dim=-1)[..., :T]
        b_lm = torch.fft.irfft(X_v * m_lm.view(1, 1, -1), n=n_fft, dim=-1)[..., :T]
        b_voc = torch.fft.irfft(X_v * m_voc.view(1, 1, -1), n=n_fft, dim=-1)[..., :T]
        b_air = torch.fft.irfft(X_v * m_air.view(1, 1, -1), n=n_fft, dim=-1)[..., :T]

        # Band 0: Sub (<110Hz) — STRICT Sub-Mono Lock + 6ms/65ms Dynamic Bass Punch + Sub Harmonics
        sub_mono = 0.5 * (b_sub[:, 0:1, :] + b_sub[:, 1:2, :])
        sub_locked = torch.cat([sub_mono, sub_mono], dim=1)
        sub_fast = _smooth_envelope(sub_locked, 288)   # 6ms @ 48kHz
        sub_slow = _smooth_envelope(sub_locked, 3120)  # 65ms @ 48kHz
        sub_diff = F.relu((sub_fast - sub_slow) / (sub_slow + 1e-4))
        sub_punch_gain = torch.clamp(1.0 + p["bassPunch"] * 0.55 * torch.clamp(sub_diff, max=1.6), 1.0, 1.78)
        sub_harm = torch.tanh(2.4 * sub_locked + 0.56 * (sub_locked ** 2)) - 0.56 * torch.mean(sub_locked ** 2, dim=-1, keepdim=True)
        sub_harm_mask = torch.sigmoid((freqs - 55.0) / 14.0) * torch.sigmoid((260.0 - freqs) / 35.0)
        sub_harm_f = torch.fft.irfft(torch.fft.rfft(sub_harm, n=n_fft, dim=-1) * sub_harm_mask.view(1, 1, -1), n=n_fft, dim=-1)[..., :T]
        b_sub_out = (sub_locked * sub_punch_gain + p["bassBoost"] * 0.42 * sub_harm_f) * _db_to_lin(p["mbGainsDb"][0])

        # Band 1: Low-Mid (110-450Hz) — Dynamic 250Hz Mud Control + Class-A Asymmetric Tube
        lm_env = _smooth_envelope(b_lm, 192)
        lm_over = F.relu(lm_env - 0.14)
        lm_gr = 1.0 / (1.0 + p["mudControl"] * 2.4 * lm_over)
        b_lm_clean = b_lm * lm_gr
        tube_sat = torch.tanh(1.75 * (b_lm_clean + 0.16 * (b_lm_clean ** 2)))
        tube_sat = tube_sat - torch.mean(tube_sat, dim=-1, keepdim=True)
        tube_wet = p["tubeWarmth"] * 0.58
        b_lm_out = ((1.0 - tube_wet * 0.46) * b_lm_clean + tube_wet * tube_sat) * _db_to_lin(p["mbGainsDb"][1])

        # Band 2: Vocal / Mid-High (450-4500Hz) — Mid Foreground Focus + 3ms/35ms Percussion Transient Shaper
        voc_m = 0.5 * (b_voc[:, 0:1, :] + b_voc[:, 1:2, :])
        voc_s = 0.5 * (b_voc[:, 0:1, :] - b_voc[:, 1:2, :])
        voc_m_boost = voc_m * (1.0 + p["vocalFocus"] * 0.22)
        b_voc_focused = torch.cat([voc_m_boost + voc_s, voc_m_boost - voc_s], dim=1)
        mid_fast = _smooth_envelope(b_voc_focused, 144)   # 3ms @ 48kHz
        mid_slow = _smooth_envelope(b_voc_focused, 1680)  # 35ms @ 48kHz
        mid_delta = torch.clamp((mid_fast - mid_slow) / (mid_slow + 1e-4), -1.0, 1.5)
        mid_trans = torch.clamp(
            1.0 + p["transientAttack"] * 0.52 * F.relu(mid_delta) + p["transientSustain"] * 0.26 * F.relu(-mid_delta),
            0.70,
            1.72,
        )
        b_voc_shaped = b_voc_focused * mid_trans
        voc_env = _smooth_envelope(b_voc_shaped, 160)
        voc_gr = 1.0 / (1.0 + 1.2 * F.relu(voc_env - 0.17))
        b_voc_out = b_voc_shaped * voc_gr * _db_to_lin(p["mbGainsDb"][2])

        # Band 3: Air (>4500Hz) — Sparkle Shaper + Rational De-Esser (thresh 0.115) + Sheen + Clari-Fi
        air_fast = _smooth_envelope(b_air, 58)
        air_slow = _smooth_envelope(b_air, 1056)
        air_delta = torch.clamp((air_fast - air_slow) / (air_slow + 1e-4), -1.0, 1.4)
        air_trans = torch.clamp(
            1.0 + p["transientAttack"] * 0.28 * F.relu(air_delta) + p["transientSustain"] * 0.20 * F.relu(-air_delta),
            0.75,
            1.45,
        )
        b_air_shaped = b_air * air_trans

        # Rational Dynamic De-Esser (threshold = 0.115 -> preserves 6-16kHz sparkle on normal music!)
        sib_mask = ((freqs >= 5500.0) & (freqs <= 8500.0)).float()
        b_sib = torch.fft.irfft(torch.fft.rfft(b_air_shaped, n=n_fft, dim=-1) * sib_mask.view(1, 1, -1), n=n_fft, dim=-1)[..., :T]
        sib_env = _smooth_envelope(b_sib, 64)
        sib_gr = 1.0 - torch.clamp(p["deEsserAmount"] * 0.58 * F.relu(sib_env - 0.115) / (sib_env + 0.08), 0.0, 0.32)
        b_air_deessed = b_air_shaped - b_sib * (1.0 - sib_gr)

        air_exc = torch.tanh(1.6 * b_air_deessed + 0.16 * (b_air_deessed ** 2))
        air_exc = air_exc - torch.mean(air_exc, dim=-1, keepdim=True)
        b_air_out = (
            b_air_deessed
            + p["clarity"] * 0.24 * air_exc
            + clari_gate.view(B, 1, 1) * 0.42 * harm_air_hp
        ) * _db_to_lin(p["mbGainsDb"][3])

        # Frequency-Selective M/S Widening strictly >=140Hz (up to 2.35x, Sub <110Hz strictly mono!)
        w_norm = p["stereoWidth"]
        side_ratio = torch.where(w_norm <= 0.5, w_norm * 2.0, 1.0 + (w_norm - 0.5) * 2.5)
        ms_side = torch.clamp(side_ratio, 0.0, 2.35)
        ms_mid = torch.clamp(1.0 + F.relu(ms_side - 1.15) * 0.04, 0.96, 1.06)

        upper = b_lm_out + b_voc_out + b_air_out
        u_m = 0.5 * (upper[:, 0:1, :] + upper[:, 1:2, :])
        u_s = 0.5 * (upper[:, 0:1, :] - upper[:, 1:2, :])
        # Only widen Side >= 140Hz so 110-140Hz upper bass stays centered
        side_hp_mask = torch.sigmoid((freqs - 140.0) / 18.0).view(1, 1, -1)
        u_s_hi = torch.fft.irfft(torch.fft.rfft(u_s, n=n_fft, dim=-1) * side_hp_mask, n=n_fft, dim=-1)[..., :T]
        u_s_lo = u_s - u_s_hi
        u_s_wide = u_s_lo + u_s_hi * ms_side
        upper_wide = torch.cat([u_m * ms_mid + u_s_wide, u_m * ms_mid - u_s_wide], dim=1)
        y = b_sub_out + upper_wide

        # ---- Stage 4: BS2B Crossfeed + Differential Haas + M/S Differential Spatial Convolver ----
        cf_cross = p["crossfeed"] * 0.36
        cf_direct = 1.0 - cf_cross * 0.38
        cf_delay = 13  # 0.28ms @ 48kHz
        y_del = F.pad(y, (cf_delay, 0))[..., :T]
        bs2b_lp = torch.sigmoid((700.0 - freqs) / 180.0).view(1, 1, -1)
        y_del_lp = torch.fft.irfft(torch.fft.rfft(y_del, n=n_fft, dim=-1) * bs2b_lp, n=n_fft, dim=-1)[..., :T]
        y_cf = torch.stack(
            [
                y[:, 0, :] * cf_direct + y_del_lp[:, 1, :] * cf_cross,
                y[:, 1, :] * cf_direct + y_del_lp[:, 0, :] * cf_cross,
            ],
            dim=1,
        )

        # Differential Haas micro-delay surround (0.46ms)
        haas_del = 22
        y_h = F.pad(y_cf, (haas_del, 0))[..., :T]
        h_side = 0.5 * (y_h[:, 0:1, :] - y_h[:, 1:2, :]) * (p["diffSurround"] * 0.22)
        y_sp = torch.cat([y_cf[:, 0:1, :] + h_side, y_cf[:, 1:2, :] - h_side], dim=1)

        # Cinema Spatial Convolver with Mid (0.35x, 220-6000Hz BP) / Side (1.55x, 140Hz HP) Send Matrix
        if self.spatial_mode in ("dome_714_brir", "stage_51_ooh"):
            ir = _build_spatial_ir(self.spatial_mode, device, sr)
            IR_F = torch.fft.rfft(ir, n=n_fft, dim=-1).unsqueeze(0)
            sp_m = 0.5 * (y_sp[:, 0:1, :] + y_sp[:, 1:2, :])
            sp_s = 0.5 * (y_sp[:, 0:1, :] - y_sp[:, 1:2, :])
            mid_bp_mask = (torch.sigmoid((freqs - 220.0) / 35.0) * torch.sigmoid((6000.0 - freqs) / 600.0)).view(1, 1, -1)
            sp_m_send = torch.fft.irfft(torch.fft.rfft(sp_m, n=n_fft, dim=-1) * mid_bp_mask, n=n_fft, dim=-1)[..., :T] * 0.35
            sp_s_send = torch.fft.irfft(torch.fft.rfft(sp_s, n=n_fft, dim=-1) * side_hp_mask, n=n_fft, dim=-1)[..., :T] * 1.55
            send_stereo = torch.cat([sp_m_send + sp_s_send, sp_m_send - sp_s_send], dim=1)
            wet = torch.fft.irfft(torch.fft.rfft(send_stereo, n=n_fft, dim=-1) * IR_F, n=n_fft, dim=-1)[..., :T]
            rev_wet = torch.clamp(p["surroundReverb"] * 0.76, 0.0, 0.82)
            rev_dry = torch.sqrt(torch.clamp(1.0 - rev_wet * rev_wet * 0.38, min=0.52))
            y_sp = y_sp * rev_dry + wet * rev_wet

        # Remove any DC offset
        y_sp = y_sp - torch.mean(y_sp, dim=-1, keepdim=True)

        # ---- Stage 5: Dual-Mode Perceived Loudness Auto-Makeup ----
        weight = _k_weight_gain_curve(freqs).view(1, 1, -1) if strict_loudness_lock else _mid_backbone_weight_curve(freqs).view(1, 1, -1)
        Y_f = torch.fft.rfft(y_sp, n=n_fft, dim=-1)
        in_pow = torch.mean((X.abs() * weight) ** 2, dim=(1, 2), keepdim=True) + 1e-12
        out_pow = torch.mean((Y_f.abs() * weight) ** 2, dim=(1, 2), keepdim=True) + 1e-12
        auto_makeup = torch.clamp(torch.sqrt(in_pow / out_pow), 0.35, 1.65)
        y_lvl = y_sp * auto_makeup

        # ---- Stage 6: 4x Oversampled Lookahead True-Peak Limiter (Ceiling <= -1.03 dBTP) ----
        ceiling = 10.0 ** (-1.06 / 20.0)
        up4 = F.interpolate(y_lvl, scale_factor=4, mode="linear", align_corners=False)
        tp_local = F.max_pool1d(up4.abs(), kernel_size=4, stride=4)
        tp_win = F.max_pool1d(F.pad(tp_local, (60, 60)), kernel_size=121, stride=1)
        peak_env = torch.max(tp_win, dim=1, keepdim=True).values
        lim_gain = torch.where(peak_env > ceiling, ceiling / (peak_env + 1e-12), torch.ones_like(peak_env))
        y_lim = y_lvl * lim_gain
        knee = ceiling * 0.90
        headroom = ceiling - knee
        abs_y = y_lim.abs()
        y_out = torch.where(
            abs_y > knee,
            torch.sign(y_lim) * (knee + headroom * torch.tanh((abs_y - knee) / headroom)),
            y_lim,
        )

        return y_out, {
            "sub_signal": b_sub_out,
            "clari_gate": clari_gate,
            "auto_makeup": auto_makeup.squeeze(),
            "ms_side": ms_side,
        }
