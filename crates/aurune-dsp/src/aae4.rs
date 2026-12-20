// SPDX-License-Identifier: GPL-3.0-only

//! Aurune Acoustic Engine v4 (AAE-4) + Integrated DDC-v4 512-Tap Minimum-Phase FIR.
//!
//! 1:1 sample-accurate, zero-allocation Rust implementation of the 6-stage 64-bit
//! internal accumulator master acoustic engine in `AuruneMasterWorklet.ts`, plus
//! optional post-limiter SIMD128 DDC-v4 stereo FIR acoustic linearization and
//! safety true-peak soft-ceiling protection.

use core::f64::consts::{FRAC_1_SQRT_2, PI};

use crate::biquad::{Biquad, BiquadKind};
use crate::fir::StereoFirConvolver;

pub const AAE_LOOKAHEAD_MS: f64 = 2.5;
pub const MAX_DDC_FILTERS: usize = 16;
pub const MAX_LOOKAHEAD_SAMPLES: usize = 1024;
pub const MAX_LIM_CHUNKS: usize = 128;

/// Flat 64-bit parameter ABI indices (shared with TypeScript `AuruneDspWasmRuntime.ts`).
pub const PARAM_COUNT: usize = 56;
pub const P_IS_BYPASSED: usize = 0;
pub const P_LOW_SHELF_DB: usize = 1;
pub const P_MUD_CUT_DB: usize = 2;
pub const P_PRESENCE_DB: usize = 3;
pub const P_FATIGUE_CUT_DB: usize = 4;
pub const P_AIR_SHELF_DB: usize = 5;
pub const P_DDC_PREAMP_DB: usize = 6;
pub const P_HAS_DDC: usize = 7;
pub const P_DDC_VIRTUAL_BASS: usize = 8;
pub const P_DDC_EXCURSION_PROT: usize = 9;
pub const P_DDC_NEARFIELD_WIDTH: usize = 10;
pub const P_DDC_EAR_CANAL_DEESS: usize = 11;
pub const P_DDC_VOCAL_UNMASK: usize = 12;
pub const P_DDC_MUD_DEBOOM: usize = 13;
pub const P_DDC_PINNA_CROSSFEED: usize = 14;
pub const P_BASS_EXCITER_WET: usize = 15;
pub const P_BASS_PUNCH: usize = 16;
pub const P_AIR_EXCITER_WET: usize = 17;
pub const P_TUBE_WET: usize = 18;
pub const P_TUBE_DRY: usize = 19;
pub const P_MS_MID_GAIN: usize = 20;
pub const P_MS_SIDE_GAIN: usize = 21;
pub const P_CLARI_FI_AMOUNT: usize = 22;
pub const P_TRANSIENT_ATTACK: usize = 23;
pub const P_TRANSIENT_SUSTAIN: usize = 24;
pub const P_DE_ESSER_AMOUNT: usize = 25;
pub const P_VOCAL_FOCUS: usize = 26;
pub const P_MUD_CONTROL: usize = 27;
pub const P_CROSSFEED_CROSS: usize = 28;
pub const P_CROSSFEED_DIRECT: usize = 29;
pub const P_DIFF_SURROUND: usize = 30;
pub const P_UPWARD_DETAIL_LIFT: usize = 31;
pub const P_VOCAL_POCKET_DUCKING: usize = 32;
pub const P_STEM_SPATIAL_SEP: usize = 33;
pub const P_ORBIT_SPEED_HZ: usize = 34;
pub const P_AUTO_MAKEUP_ENABLED: usize = 35;
pub const P_STRICT_LOUDNESS_LOCK: usize = 36;
pub const P_VIVID_HEADROOM_DB: usize = 37;
pub const P_MAKEUP_GAIN: usize = 38;
pub const P_TRUE_PEAK_CEILING_DB: usize = 39;
pub const P_MB0_GAIN_DB: usize = 40;
pub const P_MB0_THRESH_DB: usize = 41;
pub const P_MB0_RATIO: usize = 42;
pub const P_MB1_GAIN_DB: usize = 43;
pub const P_MB1_THRESH_DB: usize = 44;
pub const P_MB1_RATIO: usize = 45;
pub const P_MB2_GAIN_DB: usize = 46;
pub const P_MB2_THRESH_DB: usize = 47;
pub const P_MB2_RATIO: usize = 48;
pub const P_MB3_GAIN_DB: usize = 49;
pub const P_MB3_THRESH_DB: usize = 50;
pub const P_MB3_RATIO: usize = 51;
pub const P_DDC_FIR_ACTIVE: usize = 52;
pub const P_DDC_FIR_DRY: usize = 53;
pub const P_DDC_FIR_WET: usize = 54;
pub const P_AB_BYPASS_ACTIVE: usize = 55;

/// Flat 64-bit telemetry ABI indices (64 doubles).
pub const TELEMETRY_COUNT: usize = 64;
pub const T_ACTIVE: usize = 0;
pub const T_AB_BYPASS_ACTIVE: usize = 1;
pub const T_SAMPLE_RATE: usize = 2;
pub const T_LATENCY_MS: usize = 3;
pub const T_BAND_GR_0: usize = 4;
pub const T_BAND_GR_1: usize = 5;
pub const T_BAND_GR_2: usize = 6;
pub const T_BAND_GR_3: usize = 7;
pub const T_DE_ESSER_GR_DB: usize = 8;
pub const T_LIMITER_GR_DB: usize = 9;
pub const T_PHASE_CORR: usize = 10;
pub const T_SUB_PHASE_CORR: usize = 11;
pub const T_CLARI_FI_ACTIVITY: usize = 12;
pub const T_INPUT_RMS_DBFS: usize = 13;
pub const T_OUTPUT_RMS_DBFS: usize = 14;
pub const T_AUTO_MAKEUP_DB: usize = 15;
pub const T_TRUE_PEAK_DBTP: usize = 16;
pub const T_PRE_SPECTRUM_OFFSET: usize = 17; // 24 entries: 17..41
pub const T_POST_SPECTRUM_OFFSET: usize = 41; // 24 entries: 41..65 -> wait 41+24=65 -> use 72!

pub const TELEMETRY_BUF_LEN: usize = 72;

#[derive(Clone, Copy)]
pub struct DdcFilterSpec {
    pub kind: BiquadKind,
    pub freq_hz: f64,
    pub gain_db: f64,
    pub q: f64,
}

#[derive(Clone, Copy)]
pub struct Aae4Params {
    pub is_bypassed: bool,
    pub ab_bypass_active: bool,
    pub low_shelf_db: f64,
    pub mud_cut_db: f64,
    pub presence_db: f64,
    pub fatigue_cut_db: f64,
    pub air_shelf_db: f64,
    pub ddc_preamp_db: f64,
    pub has_ddc: bool,
    pub ddc_virtual_bass: f64,
    pub ddc_excursion_prot: f64,
    pub ddc_nearfield_width: f64,
    pub ddc_ear_canal_deess: f64,
    pub ddc_vocal_unmask: f64,
    pub ddc_mud_deboom: f64,
    pub ddc_pinna_crossfeed: f64,
    pub bass_exciter_wet: f64,
    pub bass_punch: f64,
    pub air_exciter_wet: f64,
    pub tube_wet: f64,
    pub tube_dry: f64,
    pub ms_mid_gain: f64,
    pub ms_side_gain: f64,
    pub clari_fi_amount: f64,
    pub transient_attack: f64,
    pub transient_sustain: f64,
    pub de_esser_amount: f64,
    pub vocal_focus: f64,
    pub mud_control: f64,
    pub crossfeed_cross_gain: f64,
    pub crossfeed_direct_gain: f64,
    pub diff_surround: f64,
    pub upward_detail_lift: f64,
    pub vocal_pocket_ducking: f64,
    pub stem_spatial_separation: f64,
    pub orbit_speed_hz: f64,
    pub auto_makeup_enabled: bool,
    pub strict_loudness_lock: bool,
    pub vivid_headroom_db: f64,
    pub makeup_gain: f64,
    pub true_peak_ceiling_db: f64,
    pub mb_gain_db: [f64; 4],
    pub mb_thresh_db: [f64; 4],
    pub mb_ratio: [f64; 4],
    pub ddc_fir_active: bool,
    pub ddc_fir_dry: f64,
    pub ddc_fir_wet: f64,
}

impl Default for Aae4Params {
    fn default() -> Self {
        Self::const_default()
    }
}

impl Aae4Params {
    pub const fn zeroed() -> Self {
        Self {
            is_bypassed: false,
            ab_bypass_active: false,
            low_shelf_db: 0.0,
            mud_cut_db: 0.0,
            presence_db: 0.0,
            fatigue_cut_db: 0.0,
            air_shelf_db: 0.0,
            ddc_preamp_db: 0.0,
            has_ddc: false,
            ddc_virtual_bass: 0.0,
            ddc_excursion_prot: 0.0,
            ddc_nearfield_width: 0.0,
            ddc_ear_canal_deess: 0.0,
            ddc_vocal_unmask: 0.0,
            ddc_mud_deboom: 0.0,
            ddc_pinna_crossfeed: 0.0,
            bass_exciter_wet: 0.0,
            bass_punch: 0.0,
            air_exciter_wet: 0.0,
            tube_wet: 0.0,
            tube_dry: 0.0,
            ms_mid_gain: 0.0,
            ms_side_gain: 0.0,
            clari_fi_amount: 0.0,
            transient_attack: 0.0,
            transient_sustain: 0.0,
            de_esser_amount: 0.0,
            vocal_focus: 0.0,
            mud_control: 0.0,
            crossfeed_cross_gain: 0.0,
            crossfeed_direct_gain: 0.0,
            diff_surround: 0.0,
            upward_detail_lift: 0.0,
            vocal_pocket_ducking: 0.0,
            stem_spatial_separation: 0.0,
            orbit_speed_hz: 0.0,
            auto_makeup_enabled: false,
            strict_loudness_lock: false,
            vivid_headroom_db: 0.0,
            makeup_gain: 0.0,
            true_peak_ceiling_db: 0.0,
            mb_gain_db: [0.0; 4],
            mb_thresh_db: [0.0; 4],
            mb_ratio: [0.0; 4],
            ddc_fir_active: false,
            ddc_fir_dry: 0.0,
            ddc_fir_wet: 0.0,
        }
    }

    pub const fn const_default() -> Self {
        Self {
            is_bypassed: true,
            ab_bypass_active: false,
            low_shelf_db: 0.0,
            mud_cut_db: 0.0,
            presence_db: 0.0,
            fatigue_cut_db: 0.0,
            air_shelf_db: 0.0,
            ddc_preamp_db: 0.0,
            has_ddc: false,
            ddc_virtual_bass: 0.0,
            ddc_excursion_prot: 0.0,
            ddc_nearfield_width: 0.0,
            ddc_ear_canal_deess: 0.0,
            ddc_vocal_unmask: 0.0,
            ddc_mud_deboom: 0.0,
            ddc_pinna_crossfeed: 0.0,
            bass_exciter_wet: 0.0,
            bass_punch: 0.0,
            air_exciter_wet: 0.0,
            tube_wet: 0.0,
            tube_dry: 1.0,
            ms_mid_gain: 1.0,
            ms_side_gain: 1.0,
            clari_fi_amount: 0.0,
            transient_attack: 0.0,
            transient_sustain: 0.0,
            de_esser_amount: 0.0,
            vocal_focus: 0.0,
            mud_control: 0.0,
            crossfeed_cross_gain: 0.0,
            crossfeed_direct_gain: 1.0,
            diff_surround: 0.0,
            upward_detail_lift: 0.0,
            vocal_pocket_ducking: 0.0,
            stem_spatial_separation: 0.0,
            orbit_speed_hz: 0.0,
            auto_makeup_enabled: true,
            strict_loudness_lock: false,
            vivid_headroom_db: 0.0,
            makeup_gain: 1.0,
            true_peak_ceiling_db: -1.0,
            mb_gain_db: [0.0; 4],
            mb_thresh_db: [-16.0, -17.7, -17.1, -20.0],
            mb_ratio: [1.0; 4],
            ddc_fir_active: false,
            ddc_fir_dry: 1.0,
            ddc_fir_wet: 0.0,
        }
    }
}

impl Aae4Params {
    pub fn from_slice(p: &[f64]) -> Self {
        let g = |idx: usize, def: f64| -> f64 {
            let v = p.get(idx).copied().unwrap_or(def);
            if v.is_finite() { v } else { def }
        };
        let gc = |idx: usize, def: f64, lo: f64, hi: f64| -> f64 { g(idx, def).clamp(lo, hi) };
        Self {
            is_bypassed: g(P_IS_BYPASSED, 1.0) > 0.5,
            ab_bypass_active: g(P_AB_BYPASS_ACTIVE, 0.0) > 0.5,
            low_shelf_db: gc(P_LOW_SHELF_DB, 0.0, -36.0, 36.0),
            mud_cut_db: gc(P_MUD_CUT_DB, 0.0, -36.0, 36.0),
            presence_db: gc(P_PRESENCE_DB, 0.0, -36.0, 36.0),
            fatigue_cut_db: gc(P_FATIGUE_CUT_DB, 0.0, -36.0, 36.0),
            air_shelf_db: gc(P_AIR_SHELF_DB, 0.0, -36.0, 36.0),
            ddc_preamp_db: gc(P_DDC_PREAMP_DB, 0.0, -36.0, 36.0),
            has_ddc: g(P_HAS_DDC, 0.0) > 0.5,
            ddc_virtual_bass: gc(P_DDC_VIRTUAL_BASS, 0.0, 0.0, 2.0),
            ddc_excursion_prot: gc(P_DDC_EXCURSION_PROT, 0.0, 0.0, 2.0),
            ddc_nearfield_width: gc(P_DDC_NEARFIELD_WIDTH, 0.0, 0.0, 2.0),
            ddc_ear_canal_deess: gc(P_DDC_EAR_CANAL_DEESS, 0.0, 0.0, 2.0),
            ddc_vocal_unmask: gc(P_DDC_VOCAL_UNMASK, 0.0, 0.0, 2.0),
            ddc_mud_deboom: gc(P_DDC_MUD_DEBOOM, 0.0, 0.0, 2.0),
            ddc_pinna_crossfeed: gc(P_DDC_PINNA_CROSSFEED, 0.0, 0.0, 2.0),
            bass_exciter_wet: gc(P_BASS_EXCITER_WET, 0.0, 0.0, 2.0),
            bass_punch: gc(P_BASS_PUNCH, 0.0, 0.0, 2.0),
            air_exciter_wet: gc(P_AIR_EXCITER_WET, 0.0, 0.0, 2.0),
            tube_wet: gc(P_TUBE_WET, 0.0, 0.0, 2.0),
            tube_dry: gc(P_TUBE_DRY, 1.0, 0.0, 2.0),
            ms_mid_gain: gc(P_MS_MID_GAIN, 1.0, 0.0, 3.0),
            ms_side_gain: gc(P_MS_SIDE_GAIN, 1.0, 0.0, 3.0),
            clari_fi_amount: gc(P_CLARI_FI_AMOUNT, 0.0, 0.0, 2.0),
            transient_attack: gc(P_TRANSIENT_ATTACK, 0.0, -2.0, 2.0),
            transient_sustain: gc(P_TRANSIENT_SUSTAIN, 0.0, -2.0, 2.0),
            de_esser_amount: gc(P_DE_ESSER_AMOUNT, 0.0, 0.0, 2.0),
            vocal_focus: gc(P_VOCAL_FOCUS, 0.0, -1.0, 2.0),
            mud_control: gc(P_MUD_CONTROL, 0.0, 0.0, 2.0),
            crossfeed_cross_gain: gc(P_CROSSFEED_CROSS, 0.0, 0.0, 1.0),
            crossfeed_direct_gain: gc(P_CROSSFEED_DIRECT, 1.0, 0.0, 2.0),
            diff_surround: gc(P_DIFF_SURROUND, 0.0, 0.0, 2.0),
            upward_detail_lift: gc(P_UPWARD_DETAIL_LIFT, 0.0, 0.0, 2.0),
            vocal_pocket_ducking: gc(P_VOCAL_POCKET_DUCKING, 0.0, 0.0, 2.0),
            stem_spatial_separation: gc(P_STEM_SPATIAL_SEP, 0.0, 0.0, 2.0),
            orbit_speed_hz: gc(P_ORBIT_SPEED_HZ, 0.0, 0.0, 2.0),
            auto_makeup_enabled: g(P_AUTO_MAKEUP_ENABLED, 1.0) > 0.5,
            strict_loudness_lock: g(P_STRICT_LOUDNESS_LOCK, 0.0) > 0.5,
            vivid_headroom_db: gc(P_VIVID_HEADROOM_DB, 0.0, -12.0, 12.0),
            makeup_gain: gc(P_MAKEUP_GAIN, 1.0, 0.1, 4.0),
            true_peak_ceiling_db: gc(P_TRUE_PEAK_CEILING_DB, -1.0, -24.0, 0.0),
            mb_gain_db: [
                gc(P_MB0_GAIN_DB, 0.0, -36.0, 36.0),
                gc(P_MB1_GAIN_DB, 0.0, -36.0, 36.0),
                gc(P_MB2_GAIN_DB, 0.0, -36.0, 36.0),
                gc(P_MB3_GAIN_DB, 0.0, -36.0, 36.0),
            ],
            mb_thresh_db: [
                gc(P_MB0_THRESH_DB, -16.0, -60.0, 0.0),
                gc(P_MB1_THRESH_DB, -17.7, -60.0, 0.0),
                gc(P_MB2_THRESH_DB, -17.1, -60.0, 0.0),
                gc(P_MB3_THRESH_DB, -20.0, -60.0, 0.0),
            ],
            mb_ratio: [
                gc(P_MB0_RATIO, 1.0, 1.0, 20.0),
                gc(P_MB1_RATIO, 1.0, 1.0, 20.0),
                gc(P_MB2_RATIO, 1.0, 1.0, 20.0),
                gc(P_MB3_RATIO, 1.0, 1.0, 20.0),
            ],
            ddc_fir_active: g(P_DDC_FIR_ACTIVE, 0.0) > 0.5,
            ddc_fir_dry: gc(P_DDC_FIR_DRY, 1.0, 0.0, 2.0),
            ddc_fir_wet: gc(P_DDC_FIR_WET, 0.0, 0.0, 2.0),
        }
    }
}

/// 2x Linear-Upsampled Anti-Aliasing Soft Saturator (identical to `sat2x` in `AuruneMasterWorklet.ts`).
#[inline(always)]
pub fn sat2x(prev: f64, cur: f64, drive: f64, even: f64) -> f64 {
    let inv_d = 1.0 / drive.max(0.25);
    let mid = 0.5 * (prev + cur);
    let m2 = (mid * mid) / (1.0 + mid.abs() * 2.0);
    let c2 = (cur * cur) / (1.0 + cur.abs() * 2.0);
    let y0 = (drive * (mid + even * m2)).tanh() * inv_d;
    let y1 = (drive * (cur + even * c2)).tanh() * inv_d;
    0.5 * (y0 + y1)
}

/// 4x Cubic-Hermite inter-sample True-Peak estimator over 4 consecutive samples.
#[inline(always)]
pub fn estimate_cubic_4x_true_peak(y0: f64, y1: f64, y2: f64, y3: f64) -> f64 {
    let mut max_abs = y1.abs().max(y2.abs());
    let c0 = y1;
    let c1 = 0.5 * (y2 - y0);
    let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);

    let v1 = (((c3 * 0.25 + c2) * 0.25 + c1) * 0.25 + c0).abs();
    let v2 = (((c3 * 0.50 + c2) * 0.50 + c1) * 0.50 + c0).abs();
    let v3 = (((c3 * 0.75 + c2) * 0.75 + c1) * 0.75 + c0).abs();

    if v1 > max_abs {
        max_abs = v1;
    }
    if v2 > max_abs {
        max_abs = v2;
    }
    if v3 > max_abs {
        max_abs = v3;
    }
    max_abs
}

#[inline(always)]
fn signum_js(x: f64) -> f64 {
    if x > 0.0 {
        1.0
    } else if x < 0.0 {
        -1.0
    } else {
        0.0
    }
}

pub struct AuruneAae4Engine {
    sample_rate: f64,
    params: Aae4Params,
    has_params: bool,
    bypass_mix: f64,
    has_processed_audio: bool,

    // Stage 1: 5 voicing + 16 DDC/AutoEQ biquads + pre-HPF sub tap
    voicing_filters: [Biquad; 5],
    ddc_filters: [Biquad; MAX_DDC_FILTERS],
    ddc_raw_sub_lp: Biquad,
    ddc_preamp_gain: f64,

    // Stage 2: Clari-Fi HF-Restore
    cf_mid_bp: Biquad,
    cf_air_hp_a: Biquad,
    cf_air_hp_b: Biquad,
    cf_harm_hp: Biquad,
    cf_mid_pow: f64,
    cf_air_pow: f64,
    cf_activity: f64,

    // Stage 3: Symmetric 2-Tier Phase-Aligned LR4 Tree
    lr_mid_lp_a: Biquad,
    lr_mid_lp_b: Biquad,
    lr_mid_hp_a: Biquad,
    lr_mid_hp_b: Biquad,
    ap_low_4500: Biquad,
    ap_high_110: Biquad,
    lr_sub_lp_a: Biquad,
    lr_sub_lp_b: Biquad,
    lr_sub_hp_a: Biquad,
    lr_sub_hp_b: Biquad,
    lr_air_lp_a: Biquad,
    lr_air_lp_b: Biquad,
    lr_air_hp_a: Biquad,
    lr_air_hp_b: Biquad,
    side_hp_140: Biquad,

    // Sub-harmonics, 6.8kHz De-Esser & 3.8kHz Harshness Guard
    sub_harm_hp: Biquad,
    sub_harm_lp: Biquad,
    de_ess_bp: Biquad,
    harsh_bp: Biquad,
    de_ess_env: f64,
    harsh_env: f64,
    last_de_ess_gr_db: f64,

    // 2x oversampling previous-sample history
    cf_prev_l: f64,
    cf_prev_r: f64,
    tube_prev_l: f64,
    tube_prev_r: f64,
    voc_prev_m: f64,
    air_prev_l: f64,
    air_prev_r: f64,

    // 4-band dynamic envelopes & GR tracking
    band_env: [f64; 4],
    band_gr_db: [f64; 4],

    // Multi-band transient shaper envelopes
    sub_fast_env: f64,
    sub_slow_env: f64,
    mid_fast_env: f64,
    mid_slow_env: f64,
    air_fast_env: f64,
    air_slow_env: f64,

    // 1.8Hz DC Blocker
    dc_prev_in_l: f64,
    dc_prev_out_l: f64,
    dc_prev_in_r: f64,
    dc_prev_out_r: f64,

    // Stage 4: BS2B + Differential Haas ring (256 samples -> exact up to 192kHz)
    bs2b_buf_l: [f64; 256],
    bs2b_buf_r: [f64; 256],
    bs2b_write: usize,
    bs2b_lp_l: f64,
    bs2b_lp_r: f64,
    bs2b_delay_samples: usize,
    haas_delay_samples: usize,

    // AAE-3/4: Vocal Pocket + 3D Accompaniment Binaural ITD/ILD Orbit
    voc_mid_env: f64,
    voc_side_env: f64,
    orbit_buf_l: [f64; 128],
    orbit_buf_r: [f64; 128],
    orbit_write: usize,
    orbit_phase: f64,
    orbit_shadow_l: f64,
    orbit_shadow_r: f64,

    // Stage 5: Dual-Mode Auto-Makeup Gain
    kw_in_hp: Biquad,
    kw_in_hs: Biquad,
    kw_out_hp: Biquad,
    kw_out_hs: Biquad,
    kw_in_pow: f64,
    kw_out_pow: f64,
    mid_in_hp: Biquad,
    mid_in_lp: Biquad,
    mid_out_hp: Biquad,
    mid_out_lp: Biquad,
    mid_in_pow: f64,
    mid_out_pow: f64,
    auto_makeup_gain: f64,

    // Stage 6: 4x Cubic-Hermite 2.5ms Lookahead True-Peak Limiter
    lookahead_samples: usize,
    lim_ring_l: [f64; MAX_LOOKAHEAD_SAMPLES],
    lim_ring_r: [f64; MAX_LOOKAHEAD_SAMPLES],
    lim_chunk_max: [f64; MAX_LIM_CHUNKS],
    lim_num_chunks: usize,
    lim_write: usize,
    lim_cur_chunk_max: f64,
    lim_gain: f64,
    last_lim_gr_db: f64,
    tp_hist_l: [f64; 4],
    tp_hist_r: [f64; 4],
    max_observed_tp: f64,

    // Stage 7: Optional Integrated 512-Tap SIMD128 Stereo DDC-v4 FIR Convolver
    ddc_fir: StereoFirConvolver,
    prev_use_ddc_fir: bool,

    // Telemetry accumulators
    corr_sum_lr: f64,
    corr_sum_ll: f64,
    corr_sum_rr: f64,
    sub_corr_lr: f64,
    sub_corr_ll: f64,
    sub_corr_rr: f64,
    in_rms_pow: f64,
    out_rms_pow: f64,
    pre_bands: [f64; 24],
    post_bands: [f64; 24],
}

impl AuruneAae4Engine {
    /// Strictly all-zero `const fn` constructor so static WASM instances live 100%
    /// in `.bss` (zero bytes on disk!) until `init(sample_rate)` populates filter state.
    pub const fn new_uninitialized() -> Self {
        Self {
            sample_rate: 0.0,
            params: Aae4Params::zeroed(),
            has_params: false,
            bypass_mix: 0.0,
            has_processed_audio: false,
            voicing_filters: [Biquad::zeroed(); 5],
            ddc_filters: [Biquad::zeroed(); MAX_DDC_FILTERS],
            ddc_raw_sub_lp: Biquad::zeroed(),
            ddc_preamp_gain: 0.0,
            cf_mid_bp: Biquad::zeroed(),
            cf_air_hp_a: Biquad::zeroed(),
            cf_air_hp_b: Biquad::zeroed(),
            cf_harm_hp: Biquad::zeroed(),
            cf_mid_pow: 0.0,
            cf_air_pow: 0.0,
            cf_activity: 0.0,
            lr_mid_lp_a: Biquad::zeroed(),
            lr_mid_lp_b: Biquad::zeroed(),
            lr_mid_hp_a: Biquad::zeroed(),
            lr_mid_hp_b: Biquad::zeroed(),
            ap_low_4500: Biquad::zeroed(),
            ap_high_110: Biquad::zeroed(),
            lr_sub_lp_a: Biquad::zeroed(),
            lr_sub_lp_b: Biquad::zeroed(),
            lr_sub_hp_a: Biquad::zeroed(),
            lr_sub_hp_b: Biquad::zeroed(),
            lr_air_lp_a: Biquad::zeroed(),
            lr_air_lp_b: Biquad::zeroed(),
            lr_air_hp_a: Biquad::zeroed(),
            lr_air_hp_b: Biquad::zeroed(),
            side_hp_140: Biquad::zeroed(),
            sub_harm_hp: Biquad::zeroed(),
            sub_harm_lp: Biquad::zeroed(),
            de_ess_bp: Biquad::zeroed(),
            harsh_bp: Biquad::zeroed(),
            de_ess_env: 0.0,
            harsh_env: 0.0,
            last_de_ess_gr_db: 0.0,
            cf_prev_l: 0.0,
            cf_prev_r: 0.0,
            tube_prev_l: 0.0,
            tube_prev_r: 0.0,
            voc_prev_m: 0.0,
            air_prev_l: 0.0,
            air_prev_r: 0.0,
            band_env: [0.0; 4],
            band_gr_db: [0.0; 4],
            sub_fast_env: 0.0,
            sub_slow_env: 0.0,
            mid_fast_env: 0.0,
            mid_slow_env: 0.0,
            air_fast_env: 0.0,
            air_slow_env: 0.0,
            dc_prev_in_l: 0.0,
            dc_prev_out_l: 0.0,
            dc_prev_in_r: 0.0,
            dc_prev_out_r: 0.0,
            bs2b_buf_l: [0.0; 256],
            bs2b_buf_r: [0.0; 256],
            bs2b_write: 0,
            bs2b_lp_l: 0.0,
            bs2b_lp_r: 0.0,
            bs2b_delay_samples: 0,
            haas_delay_samples: 0,
            voc_mid_env: 0.0,
            voc_side_env: 0.0,
            orbit_buf_l: [0.0; 128],
            orbit_buf_r: [0.0; 128],
            orbit_write: 0,
            orbit_phase: 0.0,
            orbit_shadow_l: 0.0,
            orbit_shadow_r: 0.0,
            kw_in_hp: Biquad::zeroed(),
            kw_in_hs: Biquad::zeroed(),
            kw_out_hp: Biquad::zeroed(),
            kw_out_hs: Biquad::zeroed(),
            kw_in_pow: 0.0,
            kw_out_pow: 0.0,
            mid_in_hp: Biquad::zeroed(),
            mid_in_lp: Biquad::zeroed(),
            mid_out_hp: Biquad::zeroed(),
            mid_out_lp: Biquad::zeroed(),
            mid_in_pow: 0.0,
            mid_out_pow: 0.0,
            auto_makeup_gain: 0.0,
            lookahead_samples: 0,
            lim_ring_l: [0.0; MAX_LOOKAHEAD_SAMPLES],
            lim_ring_r: [0.0; MAX_LOOKAHEAD_SAMPLES],
            lim_chunk_max: [0.0; MAX_LIM_CHUNKS],
            lim_num_chunks: 0,
            lim_write: 0,
            lim_cur_chunk_max: 0.0,
            lim_gain: 0.0,
            last_lim_gr_db: 0.0,
            tp_hist_l: [0.0; 4],
            tp_hist_r: [0.0; 4],
            max_observed_tp: 0.0,
            ddc_fir: StereoFirConvolver::new(),
            prev_use_ddc_fir: false,
            corr_sum_lr: 0.0,
            corr_sum_ll: 0.0,
            corr_sum_rr: 0.0,
            sub_corr_lr: 0.0,
            sub_corr_ll: 0.0,
            sub_corr_rr: 0.0,
            in_rms_pow: 0.0,
            out_rms_pow: 0.0,
            pre_bands: [0.0; 24],
            post_bands: [0.0; 24],
        }
    }

    pub fn new(sample_rate: f64) -> Self {
        let mut engine = Self::new_uninitialized();
        engine.init(sample_rate);
        engine
    }

    pub fn init(&mut self, sample_rate: f64) {
        let sr = if sample_rate.is_finite() {
            sample_rate.max(22050.0)
        } else {
            48000.0
        };
        self.sample_rate = sr;
        self.params = Aae4Params::const_default();
        self.has_params = false;
        self.ddc_preamp_gain = 1.0;
        for f in &mut self.voicing_filters {
            f.disable();
        }
        for f in &mut self.ddc_filters {
            f.disable();
        }
        self.lookahead_samples = ((sr * AAE_LOOKAHEAD_MS / 1000.0).round() as usize)
            .clamp(32, MAX_LOOKAHEAD_SAMPLES);
        self.lim_num_chunks = ((self.lookahead_samples + 7) / 8).clamp(4, MAX_LIM_CHUNKS);
        self.bs2b_delay_samples = ((sr * 0.00028).round() as usize).clamp(4, 128);
        self.haas_delay_samples = ((sr * 0.00046).round() as usize).clamp(8, 192);

        self.reset_state();

        let q_butter = FRAC_1_SQRT_2;

        // Tier 1: LR4(450Hz)
        self.lr_mid_lp_a.set_coeffs(BiquadKind::LowPass, 450.0, 0.0, q_butter, sr);
        self.lr_mid_lp_b.set_coeffs(BiquadKind::LowPass, 450.0, 0.0, q_butter, sr);
        self.lr_mid_hp_a.set_coeffs(BiquadKind::HighPass, 450.0, 0.0, q_butter, sr);
        self.lr_mid_hp_b.set_coeffs(BiquadKind::HighPass, 450.0, 0.0, q_butter, sr);

        // Phase-alignment AP2 filters
        self.ap_low_4500.set_coeffs(BiquadKind::AllPass, 4500.0, 0.0, q_butter, sr);
        self.ap_high_110.set_coeffs(BiquadKind::AllPass, 110.0, 0.0, q_butter, sr);

        // Tier 2A: LR4(110Hz)
        self.lr_sub_lp_a.set_coeffs(BiquadKind::LowPass, 110.0, 0.0, q_butter, sr);
        self.lr_sub_lp_b.set_coeffs(BiquadKind::LowPass, 110.0, 0.0, q_butter, sr);
        self.lr_sub_hp_a.set_coeffs(BiquadKind::HighPass, 110.0, 0.0, q_butter, sr);
        self.lr_sub_hp_b.set_coeffs(BiquadKind::HighPass, 110.0, 0.0, q_butter, sr);

        // Tier 2B: LR4(4500Hz)
        self.lr_air_lp_a.set_coeffs(BiquadKind::LowPass, 4500.0, 0.0, q_butter, sr);
        self.lr_air_lp_b.set_coeffs(BiquadKind::LowPass, 4500.0, 0.0, q_butter, sr);
        self.lr_air_hp_a.set_coeffs(BiquadKind::HighPass, 4500.0, 0.0, q_butter, sr);
        self.lr_air_hp_b.set_coeffs(BiquadKind::HighPass, 4500.0, 0.0, q_butter, sr);

        // Side-only 140Hz HPF
        self.side_hp_140.set_coeffs(BiquadKind::HighPass, 140.0, 0.0, q_butter, sr);

        // HF-Restore detectors & harmonic HPF
        self.cf_mid_bp.set_coeffs(BiquadKind::BandPass, 7800.0, 0.0, 1.35, sr);
        self.cf_air_hp_a.set_coeffs(BiquadKind::HighPass, 15200.0, 0.0, q_butter, sr);
        self.cf_air_hp_b.set_coeffs(BiquadKind::HighPass, 15200.0, 0.0, q_butter, sr);
        self.cf_harm_hp.set_coeffs(BiquadKind::HighPass, 14500.0, 0.0, q_butter, sr);

        // Sub-harmonic, pre-HPF missing-fundamental tap, De-Esser & Harshness Guard
        self.ddc_raw_sub_lp.set_coeffs(BiquadKind::LowPass, 118.0, 0.0, q_butter, sr);
        self.sub_harm_hp.set_coeffs(BiquadKind::HighPass, 55.0, 0.0, q_butter, sr);
        self.sub_harm_lp.set_coeffs(BiquadKind::LowPass, 260.0, 0.0, q_butter, sr);
        self.de_ess_bp.set_coeffs(BiquadKind::BandPass, 6800.0, 0.0, 1.45, sr);
        self.harsh_bp.set_coeffs(BiquadKind::BandPass, 3800.0, 0.0, 1.35, sr);

        // Stage 5A: ITU-R BS.1770 K-Weighting
        self.kw_in_hp.set_coeffs(BiquadKind::HighPass, 60.0, 0.0, q_butter, sr);
        self.kw_in_hs.set_coeffs(BiquadKind::HighShelf, 1680.0, 4.0, q_butter, sr);
        self.kw_out_hp.set_coeffs(BiquadKind::HighPass, 60.0, 0.0, q_butter, sr);
        self.kw_out_hs.set_coeffs(BiquadKind::HighShelf, 1680.0, 4.0, q_butter, sr);

        // Stage 5B: 200Hz-3.2kHz Mid-Backbone
        self.mid_in_hp.set_coeffs(BiquadKind::HighPass, 200.0, 0.0, q_butter, sr);
        self.mid_in_lp.set_coeffs(BiquadKind::LowPass, 3200.0, 0.0, q_butter, sr);
        self.mid_out_hp.set_coeffs(BiquadKind::HighPass, 200.0, 0.0, q_butter, sr);
        self.mid_out_lp.set_coeffs(BiquadKind::LowPass, 3200.0, 0.0, q_butter, sr);
    }

    pub fn reset_state(&mut self) {
        self.bypass_mix = 1.0;
        self.has_processed_audio = false;
        for f in &mut self.voicing_filters {
            f.reset_state();
        }
        for f in &mut self.ddc_filters {
            f.reset_state();
        }
        self.ddc_raw_sub_lp.reset_state();
        self.cf_mid_bp.reset_state();
        self.cf_air_hp_a.reset_state();
        self.cf_air_hp_b.reset_state();
        self.cf_harm_hp.reset_state();
        self.cf_mid_pow = 1e-9;
        self.cf_air_pow = 1e-9;
        self.cf_activity = 0.0;

        self.lr_mid_lp_a.reset_state();
        self.lr_mid_lp_b.reset_state();
        self.lr_mid_hp_a.reset_state();
        self.lr_mid_hp_b.reset_state();
        self.ap_low_4500.reset_state();
        self.ap_high_110.reset_state();
        self.lr_sub_lp_a.reset_state();
        self.lr_sub_lp_b.reset_state();
        self.lr_sub_hp_a.reset_state();
        self.lr_sub_hp_b.reset_state();
        self.lr_air_lp_a.reset_state();
        self.lr_air_lp_b.reset_state();
        self.lr_air_hp_a.reset_state();
        self.lr_air_hp_b.reset_state();
        self.side_hp_140.reset_state();
        self.sub_harm_hp.reset_state();
        self.sub_harm_lp.reset_state();
        self.de_ess_bp.reset_state();
        self.harsh_bp.reset_state();
        self.de_ess_env = 0.0;
        self.harsh_env = 0.0;
        self.last_de_ess_gr_db = 0.0;

        self.cf_prev_l = 0.0;
        self.cf_prev_r = 0.0;
        self.tube_prev_l = 0.0;
        self.tube_prev_r = 0.0;
        self.voc_prev_m = 0.0;
        self.air_prev_l = 0.0;
        self.air_prev_r = 0.0;

        self.band_env = [0.0; 4];
        self.band_gr_db = [0.0; 4];
        self.sub_fast_env = 0.0;
        self.sub_slow_env = 0.0;
        self.mid_fast_env = 0.0;
        self.mid_slow_env = 0.0;
        self.air_fast_env = 0.0;
        self.air_slow_env = 0.0;
        self.dc_prev_in_l = 0.0;
        self.dc_prev_out_l = 0.0;
        self.dc_prev_in_r = 0.0;
        self.dc_prev_out_r = 0.0;

        self.bs2b_buf_l.fill(0.0);
        self.bs2b_buf_r.fill(0.0);
        self.bs2b_write = 0;
        self.bs2b_lp_l = 0.0;
        self.bs2b_lp_r = 0.0;

        self.voc_mid_env = 0.0;
        self.voc_side_env = 0.0;
        self.orbit_buf_l.fill(0.0);
        self.orbit_buf_r.fill(0.0);
        self.orbit_write = 0;
        self.orbit_phase = 0.0;
        self.orbit_shadow_l = 0.0;
        self.orbit_shadow_r = 0.0;

        self.kw_in_hp.reset_state();
        self.kw_in_hs.reset_state();
        self.kw_out_hp.reset_state();
        self.kw_out_hs.reset_state();
        self.kw_in_pow = 1e-6;
        self.kw_out_pow = 1e-6;
        self.mid_in_hp.reset_state();
        self.mid_in_lp.reset_state();
        self.mid_out_hp.reset_state();
        self.mid_out_lp.reset_state();
        self.mid_in_pow = 1e-6;
        self.mid_out_pow = 1e-6;
        self.auto_makeup_gain = 1.0;

        self.lim_ring_l.fill(0.0);
        self.lim_ring_r.fill(0.0);
        self.lim_chunk_max.fill(0.0);
        self.lim_write = 0;
        self.lim_cur_chunk_max = 0.0;
        self.lim_gain = 1.0;
        self.last_lim_gr_db = 0.0;
        self.tp_hist_l = [0.0; 4];
        self.tp_hist_r = [0.0; 4];
        self.max_observed_tp = 0.0;

        self.ddc_fir.reset_state();
        self.prev_use_ddc_fir = false;

        self.corr_sum_lr = 0.0;
        self.corr_sum_ll = 1e-12;
        self.corr_sum_rr = 1e-12;
        self.sub_corr_lr = 0.0;
        self.sub_corr_ll = 1e-12;
        self.sub_corr_rr = 1e-12;
        self.in_rms_pow = 1e-9;
        self.out_rms_pow = 1e-9;
        self.pre_bands.fill(0.0);
        self.post_bands.fill(0.0);
    }

    pub fn update_params(
        &mut self,
        next: Aae4Params,
        ddc_specs: &[DdcFilterSpec],
        fir_l: Option<&[f32]>,
        fir_r: Option<&[f32]>,
    ) {
        self.params = next;
        self.has_params = true;
        if let (Some(fl), Some(fr)) = (fir_l, fir_r) {
            if fl.len() >= 2 && fr.len() >= 2 {
                self.ddc_fir.load_taps(fl, fr);
            } else {
                self.ddc_fir.clear();
            }
        }
        if next.is_bypassed {
            return;
        }
        if !self.has_processed_audio {
            self.bypass_mix = 0.0;
        }

        let sr = self.sample_rate;
        self.voicing_filters[0].set_coeffs(BiquadKind::LowShelf, 80.0, next.low_shelf_db, 0.72, sr);
        self.voicing_filters[1].set_coeffs(BiquadKind::Peaking, 260.0, next.mud_cut_db, 1.15, sr);
        self.voicing_filters[2].set_coeffs(BiquadKind::Peaking, 2900.0, next.presence_db, 0.88, sr);
        self.voicing_filters[3].set_coeffs(BiquadKind::Peaking, 4200.0, next.fatigue_cut_db, 1.6, sr);
        self.voicing_filters[4].set_coeffs(BiquadKind::HighShelf, 10500.0, next.air_shelf_db, 0.75, sr);

        for i in 0..MAX_DDC_FILTERS {
            if let Some(spec) = ddc_specs.get(i) {
                self.ddc_filters[i].set_coeffs(spec.kind, spec.freq_hz, spec.gain_db, spec.q, sr);
            } else {
                self.ddc_filters[i].active = false;
            }
        }
        self.ddc_preamp_gain = 10.0_f64.powf(next.ddc_preamp_db / 20.0);
    }

    pub fn process_block(
        &mut self,
        in_l: &[f32],
        in_r: &[f32],
        out_l: &mut [f32],
        out_r: &mut [f32],
    ) {
        let len = in_l.len().min(in_r.len()).min(out_l.len()).min(out_r.len());
        if len == 0 {
            return;
        }
        self.has_processed_audio = true;
        let p = self.params;
        let bypassed = !self.has_params || p.is_bypassed;
        let target_bypass = if bypassed { 1.0 } else { 0.0 };
        let sr = self.sample_rate;
        let bypass_alpha = 1.0 - (-1.0 / (sr * 0.025)).exp();

        if bypassed && self.bypass_mix > 0.9995 {
            self.bypass_mix = 1.0;
            let mut sq = 0.0_f64;
            let mut lr = 0.0_f64;
            let mut ll = 1e-12_f64;
            let mut rr = 1e-12_f64;
            let mut pk = 0.0_f64;
            for i in 0..len {
                let l = if in_l[i].is_finite() { in_l[i] } else { 0.0 };
                let r = if in_r[i].is_finite() { in_r[i] } else { 0.0 };
                out_l[i] = l;
                out_r[i] = r;
                let lf = l as f64;
                let rf = r as f64;
                sq += 0.5 * (lf * lf + rf * rf);
                lr += lf * rf;
                ll += lf * lf;
                rr += rf * rf;
                let a = lf.abs().max(rf.abs());
                if a > pk {
                    pk = a;
                }
            }
            let rms = sq / (len as f64);
            self.in_rms_pow = self.in_rms_pow * 0.7 + rms * 0.3;
            self.out_rms_pow = self.in_rms_pow;
            self.corr_sum_lr = lr;
            self.corr_sum_ll = ll;
            self.corr_sum_rr = rr;
            self.sub_corr_lr = 1.0;
            self.sub_corr_ll = 1.0;
            self.sub_corr_rr = 1.0;
            self.max_observed_tp = (self.max_observed_tp * 0.8).max(pk);
            self.band_gr_db = [0.0; 4];
            self.last_de_ess_gr_db = 0.0;
            self.last_lim_gr_db = 0.0;
            self.cf_activity *= 0.85;
            let lvl = (self.in_rms_pow.sqrt() * 2.4).min(1.0);
            for b in 0..24 {
                let sh = 0.55 + 0.45 * ((b as f64 / 23.0) * PI).sin();
                self.pre_bands[b] = self.pre_bands[b] * 0.72 + (lvl * sh).min(1.0) * 0.28;
                self.post_bands[b] = self.pre_bands[b];
            }
            return;
        }

        let cf_alpha = 1.0 - (-1.0 / (sr * 0.06)).exp();
        let kw_alpha = 1.0 - (-1.0 / (sr * 0.16)).exp();
        let make_alpha = 1.0 - (-1.0 / (sr * 0.09)).exp();
        let sub_fast_alpha = 1.0 - (-1.0 / (sr * 0.006)).exp();
        let sub_slow_alpha = 1.0 - (-1.0 / (sr * 0.065)).exp();
        let mid_fast_alpha = 1.0 - (-1.0 / (sr * 0.003)).exp();
        let mid_slow_alpha = 1.0 - (-1.0 / (sr * 0.035)).exp();
        let air_fast_alpha = 1.0 - (-1.0 / (sr * 0.0012)).exp();
        let air_slow_alpha = 1.0 - (-1.0 / (sr * 0.022)).exp();
        let de_ess_atk_alpha = 1.0 - (-1.0 / (sr * 0.0025)).exp();
        let de_ess_rel_alpha = 1.0 - (-1.0 / (sr * 0.048)).exp();
        let lim_rel_alpha = 1.0 - (-1.0 / (sr * 0.065)).exp();
        let bs2b_lp_alpha = 1.0 - ((-2.0 * PI * 700.0) / sr).exp();
        let dc_r = 1.0 - (2.0 * PI * 1.8) / sr;

        let ceiling = 10.0_f64.powf((p.true_peak_ceiling_db - 0.06) / 20.0);
        let knee = ceiling * 0.9;
        let headroom = (ceiling - knee).max(1e-5);

        let mb_lin_gains = [
            10.0_f64.powf(p.mb_gain_db[0] / 20.0),
            10.0_f64.powf(p.mb_gain_db[1] / 20.0),
            10.0_f64.powf(p.mb_gain_db[2] / 20.0),
            10.0_f64.powf(p.mb_gain_db[3] / 20.0),
        ];
        let mb_thresh = [
            10.0_f64.powf(p.mb_thresh_db[0] / 20.0),
            10.0_f64.powf(p.mb_thresh_db[1] / 20.0),
            10.0_f64.powf(p.mb_thresh_db[2] / 20.0),
            10.0_f64.powf(p.mb_thresh_db[3] / 20.0),
        ];

        let has_ddc = p.has_ddc;
        let ddc_vb = if has_ddc { p.ddc_virtual_bass } else { 0.0 };
        let ddc_exc = if has_ddc { p.ddc_excursion_prot } else { 0.0 };
        let ddc_nf = if has_ddc { p.ddc_nearfield_width } else { 0.0 };
        let ddc_de = if has_ddc { p.ddc_ear_canal_deess } else { 0.0 };
        let ddc_vu = if has_ddc { p.ddc_vocal_unmask } else { 0.0 };
        let ddc_md = if has_ddc { p.ddc_mud_deboom } else { 0.0 };
        let ddc_pc = if has_ddc { p.ddc_pinna_crossfeed } else { 0.0 };

        let bass_wet = p.bass_exciter_wet;
        let bass_punch = p.bass_punch;
        let air_wet = p.air_exciter_wet;
        let tube_wet = p.tube_wet;
        let tube_dry = p.tube_dry;
        let ms_mid = p.ms_mid_gain;
        let ms_side = (p.ms_side_gain * (1.0 + ddc_nf * 0.52)).min(2.35);
        let cf_amt = p.clari_fi_amount;
        let trans_atk = p.transient_attack;
        let trans_sus = p.transient_sustain;
        let de_ess_amt = (p.de_esser_amount + ddc_de * 0.65).min(0.55);
        let voc_focus = (p.vocal_focus + ddc_vu * 0.45).min(1.15);
        let mud_ctrl = (p.mud_control + ddc_md * 0.65).min(1.15);
        let cf_cross = (p.crossfeed_cross_gain + ddc_pc * 0.52).min(0.48);
        let cf_direct = p.crossfeed_direct_gain.min(1.0) * (1.0 - ddc_pc * 0.18);
        let diff_surround = p.diff_surround;
        let upward_lift = p.upward_detail_lift;
        let vocal_pocket = p.vocal_pocket_ducking;
        let stem_spatial = p.stem_spatial_separation;
        let orbit_hz = p.orbit_speed_hz;
        let voc_atk_alpha = 1.0 - (-1.0 / (sr * 0.012)).exp();
        let voc_rel_alpha = 1.0 - (-1.0 / (sr * 0.088)).exp();
        let shadow_alpha = 1.0 - ((-2.0 * PI * 2400.0) / sr).exp();
        let orbit_step = (2.0 * PI * orbit_hz) / sr;
        let max_itd_samples = (sr * 0.00055).min(40.0);
        let orbit_base_del = (sr * 0.00065).clamp(8.0, 56.0);
        let auto_makeup_on = p.auto_makeup_enabled;
        let strict_lock = p.strict_loudness_lock;
        let vivid_lin = if strict_lock {
            1.0
        } else {
            10.0_f64.powf(p.vivid_headroom_db / 20.0)
        };
        let static_makeup = if auto_makeup_on { p.makeup_gain } else { 1.0 };

        let use_ddc_fir = !bypassed
            && p.ddc_fir_active
            && p.ddc_fir_wet > 0.005
            && self.ddc_fir.is_active();
        if use_ddc_fir && !self.prev_use_ddc_fir {
            // Clear stale ring history whenever FIR transitions from inactive -> active
            self.ddc_fir.reset_state();
        }
        self.prev_use_ddc_fir = use_ddc_fir;
        let fir_dry = p.ddc_fir_dry;
        let fir_wet = p.ddc_fir_wet;

        let inv_mb_slope = [
            if p.mb_ratio[0] > 1.02 { 1.0 - 1.0 / p.mb_ratio[0] } else { 0.0 },
            if p.mb_ratio[1] + mud_ctrl * 1.15 > 1.02 {
                1.0 - 1.0 / (p.mb_ratio[1] + mud_ctrl * 1.15)
            } else {
                0.0
            },
            if p.mb_ratio[2] > 1.02 { 1.0 - 1.0 / p.mb_ratio[2] } else { 0.0 },
            if p.mb_ratio[3] > 1.02 { 1.0 - 1.0 / p.mb_ratio[3] } else { 0.0 },
        ];

        let mut block_corr_lr = 0.0_f64;
        let mut block_corr_ll = 1e-12_f64;
        let mut block_corr_rr = 1e-12_f64;
        let mut block_sub_lr = 0.0_f64;
        let mut block_sub_ll = 1e-12_f64;
        let mut block_sub_rr = 1e-12_f64;
        let mut block_in_sq = 0.0_f64;
        let mut block_out_sq = 0.0_f64;

        let mut last_sub_comp = 1.0_f64;
        let mut last_lm_comp = 1.0_f64;
        let mut last_voc_comp = 1.0_f64;
        let mut last_air_comp = 1.0_f64;
        let mut last_de_red = 0.0_f64;

        for i in 0..len {
            // Clamp finite samples to +-64.0 (+36 dBFS) so malformed decoder spikes (e.g. 1e30)
            // can never overflow f64 power accumulators into Inf/NaN and poison state.
            let dry_l = if in_l[i].is_finite() { (in_l[i] as f64).clamp(-64.0, 64.0) } else { 0.0 };
            let dry_r = if in_r[i].is_finite() { (in_r[i] as f64).clamp(-64.0, 64.0) } else { 0.0 };
            block_in_sq += 0.5 * (dry_l * dry_l + dry_r * dry_r);

            // Stage 5 reference detectors
            let kw_in_hp_l = self.kw_in_hp.tick_l(dry_l);
            let kw_in_l = self.kw_in_hs.tick_l(kw_in_hp_l);
            let kw_in_hp_r = self.kw_in_hp.tick_r(dry_r);
            let kw_in_r = self.kw_in_hs.tick_r(kw_in_hp_r);
            self.kw_in_pow += kw_alpha * (0.5 * (kw_in_l * kw_in_l + kw_in_r * kw_in_r) - self.kw_in_pow);

            let mid_in_hp_l = self.mid_in_hp.tick_l(dry_l);
            let mid_in_l = self.mid_in_lp.tick_l(mid_in_hp_l);
            let mid_in_hp_r = self.mid_in_hp.tick_r(dry_r);
            let mid_in_r = self.mid_in_lp.tick_r(mid_in_hp_r);
            self.mid_in_pow += kw_alpha * (0.5 * (mid_in_l * mid_in_l + mid_in_r * mid_in_r) - self.mid_in_pow);

            // ---- Stage 1: DDC Device Correction + 5-Band Mastering Voicing ----
            let mut x_l = dry_l * self.ddc_preamp_gain;
            let mut x_r = dry_r * self.ddc_preamp_gain;
            for f in &mut self.ddc_filters {
                if f.active {
                    x_l = f.tick_l(x_l);
                    x_r = f.tick_r(x_r);
                }
            }
            for f in &mut self.voicing_filters {
                if f.active {
                    x_l = f.tick_l(x_l);
                    x_r = f.tick_r(x_r);
                }
            }

            // ---- Stage 2: Clari-Fi Dynamic >14.5kHz Lossy Audio HF Reconstruction ----
            let mid_hf_l = self.cf_mid_bp.tick_l(dry_l);
            let mid_hf_r = self.cf_mid_bp.tick_r(dry_r);
            let air_hf_l_a = self.cf_air_hp_a.tick_l(dry_l);
            let air_hf_l = self.cf_air_hp_b.tick_l(air_hf_l_a);
            let air_hf_r_a = self.cf_air_hp_a.tick_r(dry_r);
            let air_hf_r = self.cf_air_hp_b.tick_r(air_hf_r_a);
            self.cf_mid_pow += cf_alpha * (0.5 * (mid_hf_l * mid_hf_l + mid_hf_r * mid_hf_r) - self.cf_mid_pow);
            self.cf_air_pow += cf_alpha * (0.5 * (air_hf_l * air_hf_l + air_hf_r * air_hf_r) - self.cf_air_pow);

            let mut clari_add_l = 0.0_f64;
            let mut clari_add_r = 0.0_f64;
            if cf_amt > 0.01 && self.cf_mid_pow > 1e-7 {
                let hf_ratio_db = 10.0 * ((self.cf_air_pow + 1e-12) / (self.cf_mid_pow + 1e-12)).log10();
                let gate = if hf_ratio_db >= -16.5 {
                    0.0
                } else {
                    ((-16.5 - hf_ratio_db) / 8.0).clamp(0.0, 1.0)
                };
                self.cf_activity += cf_alpha * (gate * cf_amt - self.cf_activity);
                if self.cf_activity > 0.005 {
                    let h_l = (mid_hf_l * mid_hf_l) / (1.0 + mid_hf_l.abs() * 1.5);
                    let h_r = (mid_hf_r * mid_hf_r) / (1.0 + mid_hf_r.abs() * 1.5);
                    clari_add_l = self.cf_harm_hp.tick_l(h_l) * self.cf_activity * 3.8;
                    clari_add_r = self.cf_harm_hp.tick_r(h_r) * self.cf_activity * 3.8;
                }
            } else {
                self.cf_activity *= 0.999;
            }
            self.cf_prev_l = mid_hf_l;
            self.cf_prev_r = mid_hf_r;

            // ---- Stage 3: Symmetric 2-Tier All-Pass Phase-Aligned LR4 Split ----
            let t_l = self.lr_mid_lp_a.tick_l(x_l);
            let low_br_l = self.lr_mid_lp_b.tick_l(t_l);
            let t_r = self.lr_mid_lp_a.tick_r(x_r);
            let low_br_r = self.lr_mid_lp_b.tick_r(t_r);

            let t_l = self.lr_mid_hp_a.tick_l(x_l);
            let hi_br_l = self.lr_mid_hp_b.tick_l(t_l);
            let t_r = self.lr_mid_hp_a.tick_r(x_r);
            let hi_br_r = self.lr_mid_hp_b.tick_r(t_r);

            let low_al_l = self.ap_low_4500.tick_l(low_br_l);
            let low_al_r = self.ap_low_4500.tick_r(low_br_r);
            let hi_al_l = self.ap_high_110.tick_l(hi_br_l);
            let hi_al_r = self.ap_high_110.tick_r(hi_br_r);

            let t_l = self.lr_sub_lp_a.tick_l(low_al_l);
            let sub_l = self.lr_sub_lp_b.tick_l(t_l);
            let t_r = self.lr_sub_lp_a.tick_r(low_al_r);
            let sub_r = self.lr_sub_lp_b.tick_r(t_r);

            let t_l = self.lr_sub_hp_a.tick_l(low_al_l);
            let lm_l = self.lr_sub_hp_b.tick_l(t_l);
            let t_r = self.lr_sub_hp_a.tick_r(low_al_r);
            let lm_r = self.lr_sub_hp_b.tick_r(t_r);

            let t_l = self.lr_air_lp_a.tick_l(hi_al_l);
            let voc_l = self.lr_air_lp_b.tick_l(t_l);
            let t_r = self.lr_air_lp_a.tick_r(hi_al_r);
            let voc_r = self.lr_air_lp_b.tick_r(t_r);

            let t_l = self.lr_air_hp_a.tick_l(hi_al_l);
            let air_l = self.lr_air_hp_b.tick_l(t_l);
            let t_r = self.lr_air_hp_a.tick_r(hi_al_r);
            let air_r = self.lr_air_hp_b.tick_r(t_r);

            // Band 0: Sub (<110Hz) — STRICT Sub-Mono Lock + Dynamic Bass Punch + Sub-Harmonics
            let sub_mono = 0.5 * (sub_l + sub_r);
            let sub_abs = sub_mono.abs();
            self.sub_fast_env += sub_fast_alpha * (sub_abs - self.sub_fast_env);
            self.sub_slow_env += sub_slow_alpha * (sub_abs - self.sub_slow_env);
            let mut sub_punch_gain = 1.0_f64;
            if bass_punch > 0.005 {
                let sub_diff = (self.sub_fast_env - self.sub_slow_env) / (self.sub_slow_env + 1e-4);
                if sub_diff > 0.0 {
                    sub_punch_gain = (1.0 + sub_diff.min(1.8) * bass_punch * 0.68).min(1.95);
                }
            }
            self.band_env[0] +=
                (if sub_abs > self.band_env[0] { 0.004 } else { 0.0005 }) * (sub_abs - self.band_env[0]);
            let mut sub_comp = if inv_mb_slope[0] > 0.0 && self.band_env[0] > mb_thresh[0] {
                1.0 / (1.0 + inv_mb_slope[0] * (self.band_env[0] / mb_thresh[0] - 1.0))
            } else {
                1.0
            };
            if ddc_exc > 0.01 {
                let exc_ceil = 0.34 - 0.15 * ddc_exc;
                if self.band_env[0] > exc_ceil {
                    sub_comp *= exc_ceil
                        / (exc_ceil + (self.band_env[0] - exc_ceil) * (0.55 + 0.45 * ddc_exc));
                }
            }
            last_sub_comp = sub_comp;
            let mut sub_harm = 0.0_f64;
            if bass_wet > 0.005 || ddc_vb > 0.005 {
                let raw_sub = if ddc_vb > 0.005 {
                    self.ddc_raw_sub_lp.tick_l(0.5 * (dry_l + dry_r))
                } else {
                    0.0
                };
                let drive_sig = sub_mono * bass_wet + raw_sub * ddc_vb * 1.15;
                let eff_wet = (bass_wet + ddc_vb * 0.72).min(0.85);
                let sh = (2.6 * drive_sig + 0.68 * drive_sig * drive_sig.abs()).tanh();
                let sh_hp = self.sub_harm_hp.tick_l(sh);
                sub_harm = self.sub_harm_lp.tick_l(sh_hp) * eff_wet * 0.65;
            }
            let b0_l = (sub_mono * sub_punch_gain * sub_comp + sub_harm) * mb_lin_gains[0];
            let b0_r = b0_l;
            block_sub_lr += b0_l * b0_r;
            block_sub_ll += b0_l * b0_l;
            block_sub_rr += b0_r * b0_r;

            // Band 1: Low-Mid (110-450Hz)
            let lm_env_in = lm_l.abs().max(lm_r.abs());
            self.band_env[1] +=
                (if lm_env_in > self.band_env[1] { 0.003 } else { 0.0004 }) * (lm_env_in - self.band_env[1]);
            let mut lm_comp = if inv_mb_slope[1] > 0.0 && self.band_env[1] > mb_thresh[1] {
                1.0 / (1.0 + inv_mb_slope[1] * (self.band_env[1] / mb_thresh[1] - 1.0))
            } else {
                1.0
            };
            if upward_lift > 0.01 && self.band_env[1] > 0.0022 && self.band_env[1] < 0.14 {
                let u_gate = ((self.band_env[1] - 0.0022) / 0.004).min(1.0);
                let u_def = (0.14 - self.band_env[1]) / 0.14;
                lm_comp *= (1.0 + u_gate * u_def * upward_lift * 0.24).min(1.22);
            }
            last_lm_comp = lm_comp;
            let mut b1_l = lm_l * lm_comp;
            let mut b1_r = lm_r * lm_comp;
            if tube_wet > 0.005 {
                let sat_l = sat2x(self.tube_prev_l, b1_l, 1.45, 0.16);
                let sat_r = sat2x(self.tube_prev_r, b1_r, 1.45, 0.16);
                self.tube_prev_l = b1_l;
                self.tube_prev_r = b1_r;
                b1_l = b1_l * tube_dry + sat_l * tube_wet;
                b1_r = b1_r * tube_dry + sat_r * tube_wet;
            } else {
                self.tube_prev_l = b1_l;
                self.tube_prev_r = b1_r;
            }
            b1_l *= mb_lin_gains[1];
            b1_r *= mb_lin_gains[1];

            // Band 2: Vocal / Mid-High (450-4500Hz)
            let raw_vm = 0.5 * (voc_l + voc_r);
            let raw_vs = 0.5 * (voc_l - voc_r);
            let raw_vm_abs = raw_vm.abs();
            let raw_vs_abs = raw_vs.abs();
            self.voc_mid_env +=
                (if raw_vm_abs > self.voc_mid_env { voc_atk_alpha } else { voc_rel_alpha })
                    * (raw_vm_abs - self.voc_mid_env);
            self.voc_side_env +=
                (if raw_vs_abs > self.voc_side_env { voc_atk_alpha } else { voc_rel_alpha })
                    * (raw_vs_abs - self.voc_side_env);
            let voc_conf = self.voc_mid_env / (self.voc_mid_env + self.voc_side_env * 1.15 + 1e-4);

            let mut v_m = raw_vm * (1.0 + voc_focus * 0.16 + vocal_pocket * voc_conf * 0.18);
            if vocal_pocket > 0.02 {
                let opt_sat = sat2x(self.voc_prev_m, v_m, 1.25, 0.12);
                self.voc_prev_m = v_m;
                let opt_wet = vocal_pocket * voc_conf * 0.14;
                v_m = v_m * (1.0 - opt_wet * 0.65) + opt_sat * opt_wet * 0.65;
            } else {
                self.voc_prev_m = v_m;
            }
            let pocket_duck = if vocal_pocket > 0.01 && self.voc_mid_env > 0.014 {
                1.0 - (vocal_pocket * voc_conf * (self.voc_mid_env * 8.0).min(1.0) * 0.32).min(0.32)
            } else {
                1.0
            };
            let v_s = raw_vs * pocket_duck;
            let mut b2_l = v_m + v_s;
            let mut b2_r = v_m - v_s;

            // Dynamic 3.8kHz Ear-Fatigue Harshness Guard
            if de_ess_amt > 0.01 {
                let hsh_l = self.harsh_bp.tick_l(b2_l);
                let hsh_r = self.harsh_bp.tick_r(b2_r);
                let hsh_abs = hsh_l.abs().max(hsh_r.abs());
                self.harsh_env +=
                    (if hsh_abs > self.harsh_env { de_ess_atk_alpha } else { de_ess_rel_alpha })
                        * (hsh_abs - self.harsh_env);
                if self.harsh_env > 0.072 {
                    let harsh_red = ((de_ess_amt * 0.72 * (self.harsh_env - 0.072))
                        / (self.harsh_env + 0.06))
                        .min(0.28);
                    b2_l -= hsh_l * harsh_red;
                    b2_r -= hsh_r * harsh_red;
                }
            }

            let mid_abs = b2_l.abs().max(b2_r.abs());
            self.mid_fast_env += mid_fast_alpha * (mid_abs - self.mid_fast_env);
            self.mid_slow_env += mid_slow_alpha * (mid_abs - self.mid_slow_env);
            let mut mid_trans_gain = 1.0_f64;
            if trans_atk.abs() > 0.005 || trans_sus.abs() > 0.005 {
                let m_diff = (self.mid_fast_env - self.mid_slow_env) / (self.mid_slow_env + 1e-4);
                let m_atk = if m_diff > 0.0 { m_diff.min(1.6) * trans_atk * 0.62 } else { 0.0 };
                let m_sus = if m_diff < 0.0 { (-m_diff).min(1.0) * trans_sus * 0.28 } else { 0.0 };
                mid_trans_gain = (1.0 + m_atk + m_sus).clamp(0.68, 1.85);
            }
            b2_l *= mid_trans_gain;
            b2_r *= mid_trans_gain;

            let voc_env_in = b2_l.abs().max(b2_r.abs());
            self.band_env[2] +=
                (if voc_env_in > self.band_env[2] { 0.0045 } else { 0.0006 }) * (voc_env_in - self.band_env[2]);
            let mut voc_comp = if inv_mb_slope[2] > 0.0 && self.band_env[2] > mb_thresh[2] {
                1.0 / (1.0 + inv_mb_slope[2] * (self.band_env[2] / mb_thresh[2] - 1.0))
            } else {
                1.0
            };
            if upward_lift > 0.01 && self.band_env[2] > 0.0022 && self.band_env[2] < 0.14 {
                let u_gate = ((self.band_env[2] - 0.0022) / 0.004).min(1.0);
                let u_def = (0.14 - self.band_env[2]) / 0.14;
                voc_comp *= (1.0 + u_gate * u_def * upward_lift * 0.48).min(1.38);
            }
            last_voc_comp = voc_comp;
            b2_l *= voc_comp * mb_lin_gains[2];
            b2_r *= voc_comp * mb_lin_gains[2];

            // Band 3: Air (>4500Hz)
            let air_abs = air_l.abs().max(air_r.abs());
            self.air_fast_env += air_fast_alpha * (air_abs - self.air_fast_env);
            self.air_slow_env += air_slow_alpha * (air_abs - self.air_slow_env);
            let mut air_trans_gain = 1.0_f64;
            if trans_atk.abs() > 0.005 || trans_sus.abs() > 0.005 {
                let a_diff = (self.air_fast_env - self.air_slow_env) / (self.air_slow_env + 1e-4);
                let a_atk = if a_diff > 0.0 { a_diff.min(1.5) * trans_atk * 0.34 } else { 0.0 };
                let a_sus = if a_diff < 0.0 { (-a_diff).min(1.0) * trans_sus * 0.22 } else { 0.0 };
                air_trans_gain = (1.0 + a_atk + a_sus).clamp(0.74, 1.55);
            }
            let mut b3_l = air_l * air_trans_gain;
            let mut b3_r = air_r * air_trans_gain;

            // Smooth 5.5-8.5kHz Dynamic De-Esser
            let sib_l = self.de_ess_bp.tick_l(b3_l);
            let sib_r = self.de_ess_bp.tick_r(b3_r);
            let sib_abs = sib_l.abs().max(sib_r.abs());
            self.de_ess_env +=
                (if sib_abs > self.de_ess_env { de_ess_atk_alpha } else { de_ess_rel_alpha })
                    * (sib_abs - self.de_ess_env);
            let mut de_ess_reduce = 0.0_f64;
            if de_ess_amt > 0.01 && self.de_ess_env > 0.042 {
                de_ess_reduce = ((de_ess_amt * 0.92 * (self.de_ess_env - 0.042))
                    / (self.de_ess_env + 0.045))
                    .min(0.48);
                b3_l -= sib_l * de_ess_reduce;
                b3_r -= sib_r * de_ess_reduce;
            }
            last_de_red = de_ess_reduce;

            let air_env_in = b3_l.abs().max(b3_r.abs());
            self.band_env[3] +=
                (if air_env_in > self.band_env[3] { 0.006 } else { 0.0008 }) * (air_env_in - self.band_env[3]);
            let mut air_comp = if inv_mb_slope[3] > 0.0 && self.band_env[3] > mb_thresh[3] {
                1.0 / (1.0 + inv_mb_slope[3] * (self.band_env[3] / mb_thresh[3] - 1.0))
            } else {
                1.0
            };
            if upward_lift > 0.01 && self.band_env[3] > 0.0018 && self.band_env[3] < 0.13 {
                let u_gate = ((self.band_env[3] - 0.0018) / 0.0035).min(1.0);
                let u_def = (0.13 - self.band_env[3]) / 0.13;
                air_comp *= (1.0 + u_gate * u_def * upward_lift * 0.36).min(1.28);
            }
            last_air_comp = air_comp;
            b3_l *= air_comp;
            b3_r *= air_comp;
            if air_wet > 0.005 {
                let s_air_l = sat2x(self.air_prev_l, b3_l, 1.22, 0.10);
                let s_air_r = sat2x(self.air_prev_r, b3_r, 1.22, 0.10);
                self.air_prev_l = b3_l;
                self.air_prev_r = b3_r;
                let mix_a = (air_wet * 0.35).min(0.32);
                b3_l = b3_l * (1.0 - mix_a) + s_air_l * (1.0 + air_wet * 0.14) * mix_a + b3_l * air_wet * 0.06;
                b3_r = b3_r * (1.0 - mix_a) + s_air_r * (1.0 + air_wet * 0.14) * mix_a + b3_r * air_wet * 0.06;
            } else {
                self.air_prev_l = b3_l;
                self.air_prev_r = b3_r;
            }
            b3_l = (b3_l + clari_add_l) * mb_lin_gains[3];
            b3_r = (b3_r + clari_add_r) * mb_lin_gains[3];

            // M/S Widening strictly >= 140Hz
            let lm_m = 0.5 * (b1_l + b1_r);
            let lm_s = 0.5 * (b1_l - b1_r);
            let lm_s_above_140 = self.side_hp_140.tick_l(lm_s);
            let lm_s_below_140 = lm_s - lm_s_above_140;
            let lm_s_wide = lm_s_below_140 + lm_s_above_140 * ms_side;

            let hi_l = b2_l + b3_l;
            let hi_r = b2_r + b3_r;
            let hi_m = 0.5 * (hi_l + hi_r) * ms_mid;
            let hi_s = 0.5 * (hi_l - hi_r) * ms_side;

            // 3D Accompaniment Binaural ITD/ILD Orbit
            let anchor_m = b0_l + lm_m * ms_mid + hi_m;
            let mut acc_l = lm_s_wide + hi_s;
            let mut acc_r = -lm_s_wide - hi_s;
            if orbit_hz > 0.005 || stem_spatial > 0.05 {
                let ow = self.orbit_write;
                self.orbit_buf_l[ow] = acc_l;
                self.orbit_buf_r[ow] = acc_r;
                let az = if orbit_hz > 0.005 {
                    self.orbit_phase += orbit_step;
                    if self.orbit_phase >= PI * 2.0 {
                        self.orbit_phase -= PI * 2.0;
                    }
                    self.orbit_phase.sin()
                } else {
                    0.0
                };
                let itd_spread = if orbit_hz > 0.005 {
                    az * max_itd_samples
                } else {
                    stem_spatial * max_itd_samples * 0.42
                };
                let d_l = (orbit_base_del + itd_spread).clamp(1.0, 120.0);
                let d_r = (orbit_base_del - itd_spread).clamp(1.0, 120.0);

                let fl_floor = d_l.floor();
                let il0 = ow.wrapping_sub(fl_floor as usize) & 127;
                let il1 = il0.wrapping_sub(1) & 127;
                let f_l = d_l - fl_floor;
                let del_acc_l = self.orbit_buf_l[il0] * (1.0 - f_l) + self.orbit_buf_l[il1] * f_l;

                let fr_floor = d_r.floor();
                let ir0 = ow.wrapping_sub(fr_floor as usize) & 127;
                let ir1 = ir0.wrapping_sub(1) & 127;
                let f_r = d_r - fr_floor;
                let del_acc_r = self.orbit_buf_r[ir0] * (1.0 - f_r) + self.orbit_buf_r[ir1] * f_r;

                self.orbit_shadow_l += shadow_alpha * (del_acc_l - self.orbit_shadow_l);
                self.orbit_shadow_r += shadow_alpha * (del_acc_r - self.orbit_shadow_r);

                if orbit_hz > 0.005 {
                    let l_near = 1.0 - 0.24 * az;
                    let r_near = 1.0 + 0.24 * az;
                    let l_shad = az.max(0.0) * 0.45;
                    let r_shad = (-az).max(0.0) * 0.45;
                    let orb_l = (del_acc_l * (1.0 - l_shad) + self.orbit_shadow_l * l_shad) * l_near;
                    let orb_r = (del_acc_r * (1.0 - r_shad) + self.orbit_shadow_r * r_shad) * r_near;
                    let wet_o = 0.72 * stem_spatial.max(0.5);
                    acc_l = acc_l * (1.0 - wet_o) + orb_l * wet_o;
                    acc_r = acc_r * (1.0 - wet_o) + orb_r * wet_o;
                } else {
                    let wet_s = stem_spatial * 0.32;
                    acc_l = acc_l * (1.0 - wet_s) + del_acc_l * wet_s;
                    acc_r = acc_r * (1.0 - wet_s) + del_acc_r * wet_s;
                }
                self.orbit_write = (ow + 1) & 127;
            }

            let sum_l = anchor_m + acc_l;
            let sum_r = anchor_m + acc_r;

            // ---- Stage 4: BS2B Crossfeed + Differential Haas Micro-Surround ----
            let bw = self.bs2b_write;
            self.bs2b_buf_l[bw] = sum_l;
            self.bs2b_buf_r[bw] = sum_r;
            let cf_idx = bw.wrapping_sub(self.bs2b_delay_samples) & 255;
            self.bs2b_lp_l += bs2b_lp_alpha * (self.bs2b_buf_l[cf_idx] - self.bs2b_lp_l);
            self.bs2b_lp_r += bs2b_lp_alpha * (self.bs2b_buf_r[cf_idx] - self.bs2b_lp_r);

            let mut sp_l = sum_l * cf_direct + self.bs2b_lp_r * cf_cross;
            let mut sp_r = sum_r * cf_direct + self.bs2b_lp_l * cf_cross;
            if diff_surround > 0.01 {
                let h_idx = bw.wrapping_sub(self.haas_delay_samples) & 255;
                let h_s = 0.5 * (self.bs2b_buf_l[h_idx] - self.bs2b_buf_r[h_idx]) * diff_surround * 0.22;
                sp_l += h_s;
                sp_r -= h_s;
            }
            self.bs2b_write = (bw + 1) & 255;

            // 1.8Hz Ultra-Subsonic DC Blocker
            let dc_out_l = sp_l - self.dc_prev_in_l + dc_r * self.dc_prev_out_l;
            self.dc_prev_in_l = sp_l;
            self.dc_prev_out_l = dc_out_l;
            let dc_out_r = sp_r - self.dc_prev_in_r + dc_r * self.dc_prev_out_r;
            self.dc_prev_in_r = sp_r;
            self.dc_prev_out_r = dc_out_r;

            // ---- Stage 5: Dual-Mode Perceived Auto-Makeup Gain ----
            let kw_out_hp_l = self.kw_out_hp.tick_l(dc_out_l);
            let kw_out_l = self.kw_out_hs.tick_l(kw_out_hp_l);
            let kw_out_hp_r = self.kw_out_hp.tick_r(dc_out_r);
            let kw_out_r = self.kw_out_hs.tick_r(kw_out_hp_r);
            self.kw_out_pow += kw_alpha * (0.5 * (kw_out_l * kw_out_l + kw_out_r * kw_out_r) - self.kw_out_pow);

            let mid_out_hp_l = self.mid_out_hp.tick_l(dc_out_l);
            let mid_out_l = self.mid_out_lp.tick_l(mid_out_hp_l);
            let mid_out_hp_r = self.mid_out_hp.tick_r(dc_out_r);
            let mid_out_r = self.mid_out_lp.tick_r(mid_out_hp_r);
            self.mid_out_pow += kw_alpha * (0.5 * (mid_out_l * mid_out_l + mid_out_r * mid_out_r) - self.mid_out_pow);

            if auto_makeup_on {
                let ref_in = if strict_lock { self.kw_in_pow } else { self.mid_in_pow };
                let ref_out = if strict_lock { self.kw_out_pow } else { self.mid_out_pow };
                if ref_in > 1e-6 && ref_out > 1e-6 {
                    let raw_target = (ref_in / ref_out).sqrt() * vivid_lin;
                    let min_gain = if strict_lock { 0.38 } else { 0.55 };
                    let target_makeup = raw_target.clamp(min_gain, 1.62);
                    self.auto_makeup_gain += make_alpha * (target_makeup - self.auto_makeup_gain);
                } else {
                    self.auto_makeup_gain += make_alpha * (static_makeup - self.auto_makeup_gain);
                }
            } else {
                self.auto_makeup_gain = 1.0;
            }
            let mut lev_l = dc_out_l * self.auto_makeup_gain;
            let mut lev_r = dc_out_r * self.auto_makeup_gain;

            // ---- Integrated SIMD128 512-Tap Minimum-Phase Stereo DDC-v4 FIR (Pre-Limiter -> 100% True-Peak Safe!) ----
            if use_ddc_fir {
                let (conv_l, conv_r) = self.ddc_fir.process_sample(lev_l as f32, lev_r as f32);
                lev_l = lev_l * fir_dry + (conv_l as f64) * fir_wet;
                lev_r = lev_r * fir_dry + (conv_r as f64) * fir_wet;
            }

            // ---- Stage 6: 4x Cubic-Hermite 2.5ms Lookahead True-Peak Limiter ----
            self.tp_hist_l[0] = self.tp_hist_l[1];
            self.tp_hist_l[1] = self.tp_hist_l[2];
            self.tp_hist_l[2] = self.tp_hist_l[3];
            self.tp_hist_l[3] = lev_l;

            self.tp_hist_r[0] = self.tp_hist_r[1];
            self.tp_hist_r[1] = self.tp_hist_r[2];
            self.tp_hist_r[2] = self.tp_hist_r[3];
            self.tp_hist_r[3] = lev_r;

            let tp_l = estimate_cubic_4x_true_peak(
                self.tp_hist_l[0],
                self.tp_hist_l[1],
                self.tp_hist_l[2],
                self.tp_hist_l[3],
            );
            let tp_r = estimate_cubic_4x_true_peak(
                self.tp_hist_r[0],
                self.tp_hist_r[1],
                self.tp_hist_r[2],
                self.tp_hist_r[3],
            );
            let sample_tp = tp_l.max(tp_r);

            let read_idx = self.lim_write;
            let delayed_l = self.lim_ring_l[read_idx];
            let delayed_r = self.lim_ring_r[read_idx];
            self.lim_ring_l[read_idx] = lev_l;
            self.lim_ring_r[read_idx] = lev_r;

            if sample_tp > self.lim_cur_chunk_max {
                self.lim_cur_chunk_max = sample_tp;
            }
            let chunk_idx = (read_idx >> 3) % self.lim_num_chunks;
            if (read_idx & 7) == 7 {
                self.lim_chunk_max[chunk_idx] = self.lim_cur_chunk_max;
                self.lim_cur_chunk_max = 0.0;
            } else if sample_tp > self.lim_chunk_max[chunk_idx] {
                self.lim_chunk_max[chunk_idx] = sample_tp;
            }
            self.lim_write = if read_idx + 1 >= self.lookahead_samples {
                0
            } else {
                read_idx + 1
            };

            let mut win_peak = self.lim_cur_chunk_max.max(sample_tp);
            for c in 0..self.lim_num_chunks {
                if self.lim_chunk_max[c] > win_peak {
                    win_peak = self.lim_chunk_max[c];
                }
            }
            let needed_gain = if win_peak > ceiling {
                ceiling / (win_peak + 1e-12)
            } else {
                1.0
            };
            if needed_gain < self.lim_gain {
                self.lim_gain = needed_gain;
            } else {
                self.lim_gain += lim_rel_alpha * (needed_gain - self.lim_gain);
            }

            let mut lim_l = delayed_l * self.lim_gain;
            let mut lim_r = delayed_r * self.lim_gain;

            let al = lim_l.abs();
            if al > knee {
                lim_l = signum_js(lim_l) * (knee + headroom * ((al - knee) / headroom).tanh());
            }
            let ar = lim_r.abs();
            if ar > knee {
                lim_r = signum_js(lim_r) * (knee + headroom * ((ar - knee) / headroom).tanh());
            }

            // Smooth 25ms crossfade between dry bypass and active AAE-4 output
            self.bypass_mix += bypass_alpha * (target_bypass - self.bypass_mix);
            let wet_mix = 1.0 - self.bypass_mix;
            let mut final_l = dry_l * self.bypass_mix + lim_l * wet_mix;
            let mut final_r = dry_r * self.bypass_mix + lim_r * wet_mix;

            if !bypassed {
                let fal = final_l.abs();
                if fal > knee {
                    final_l = signum_js(final_l) * (knee + headroom * ((fal - knee) / headroom).tanh());
                }
                let far = final_r.abs();
                if far > knee {
                    final_r = signum_js(final_r) * (knee + headroom * ((far - knee) / headroom).tanh());
                }
            }

            let ol = if final_l.is_finite() { final_l as f32 } else { 0.0 };
            let or_ = if final_r.is_finite() { final_r as f32 } else { 0.0 };
            out_l[i] = ol;
            out_r[i] = or_;

            let olf = ol as f64;
            let orf = or_ as f64;
            let out_abs = olf.abs().max(orf.abs());
            if out_abs > self.max_observed_tp {
                self.max_observed_tp = out_abs;
            }
            block_out_sq += 0.5 * (olf * olf + orf * orf);
            block_corr_lr += olf * orf;
            block_corr_ll += olf * olf;
            block_corr_rr += orf * orf;
        }

        let inv_len = 1.0 / (len as f64);
        self.band_gr_db[0] = 20.0 * last_sub_comp.max(0.1).log10();
        self.band_gr_db[1] = 20.0 * last_lm_comp.max(0.1).log10();
        self.band_gr_db[2] = 20.0 * last_voc_comp.max(0.1).log10();
        self.band_gr_db[3] = 20.0 * last_air_comp.max(0.1).log10();
        self.last_de_ess_gr_db = 20.0 * (1.0 - last_de_red).max(0.4).log10();
        self.last_lim_gr_db = 20.0 * self.lim_gain.max(0.05).log10();
        self.in_rms_pow = self.in_rms_pow * 0.7 + block_in_sq * inv_len * 0.3;
        self.out_rms_pow = self.out_rms_pow * 0.7 + block_out_sq * inv_len * 0.3;
        self.corr_sum_lr = self.corr_sum_lr * 0.75 + block_corr_lr * 0.25;
        self.corr_sum_ll = self.corr_sum_ll * 0.75 + block_corr_ll * 0.25;
        self.corr_sum_rr = self.corr_sum_rr * 0.75 + block_corr_rr * 0.25;
        self.sub_corr_lr = self.sub_corr_lr * 0.75 + block_sub_lr * 0.25;
        self.sub_corr_ll = self.sub_corr_ll * 0.75 + block_sub_ll * 0.25;
        self.sub_corr_rr = self.sub_corr_rr * 0.75 + block_sub_rr * 0.25;

        let in_lvl = (self.in_rms_pow.sqrt() * 2.4).min(1.0);
        let out_lvl = (self.out_rms_pow.sqrt() * 2.4).min(1.0);
        for b in 0..24 {
            let band_idx = if b < 6 {
                0
            } else if b < 12 {
                1
            } else if b < 18 {
                2
            } else {
                3
            };
            let shape = 0.55 + 0.45 * ((b as f64 / 23.0) * PI).sin();
            let band_norm = (self.band_env[band_idx] * 4.5).min(1.0);
            self.pre_bands[b] =
                self.pre_bands[b] * 0.72 + (in_lvl * shape * (0.7 + 0.3 * band_norm)).min(1.0) * 0.28;
            self.post_bands[b] =
                self.post_bands[b] * 0.72 + (out_lvl * shape * (0.65 + 0.45 * band_norm)).min(1.0) * 0.28;
        }
    }

    pub fn write_telemetry(&mut self, out: &mut [f64]) {
        if out.len() < TELEMETRY_BUF_LEN {
            return;
        }
        let corr = (self.corr_sum_lr / (self.corr_sum_ll * self.corr_sum_rr + 1e-18).sqrt())
            .clamp(-1.0, 1.0);
        let sub_corr = (self.sub_corr_lr / (self.sub_corr_ll * self.sub_corr_rr + 1e-18).sqrt())
            .clamp(-1.0, 1.0);
        let tp_db = 20.0 * self.max_observed_tp.max(1e-5).log10();
        self.max_observed_tp *= 0.82;

        out[T_ACTIVE] = if self.has_params && !self.params.is_bypassed { 1.0 } else { 0.0 };
        out[T_AB_BYPASS_ACTIVE] = if self.params.ab_bypass_active { 1.0 } else { 0.0 };
        out[T_SAMPLE_RATE] = self.sample_rate;
        out[T_LATENCY_MS] = (self.lookahead_samples as f64 / self.sample_rate) * 1000.0;
        out[T_BAND_GR_0] = self.band_gr_db[0];
        out[T_BAND_GR_1] = self.band_gr_db[1];
        out[T_BAND_GR_2] = self.band_gr_db[2];
        out[T_BAND_GR_3] = self.band_gr_db[3];
        out[T_DE_ESSER_GR_DB] = self.last_de_ess_gr_db;
        out[T_LIMITER_GR_DB] = self.last_lim_gr_db;
        out[T_PHASE_CORR] = corr;
        out[T_SUB_PHASE_CORR] = sub_corr;
        out[T_CLARI_FI_ACTIVITY] = self.cf_activity;
        out[T_INPUT_RMS_DBFS] = 10.0 * self.in_rms_pow.max(1e-8).log10();
        out[T_OUTPUT_RMS_DBFS] = 10.0 * self.out_rms_pow.max(1e-8).log10();
        out[T_AUTO_MAKEUP_DB] = 20.0 * self.auto_makeup_gain.max(0.1).log10();
        out[T_TRUE_PEAK_DBTP] = tp_db;
        for b in 0..24 {
            out[T_PRE_SPECTRUM_OFFSET + b] = self.pre_bands[b];
            out[T_POST_SPECTRUM_OFFSET + b] = self.post_bands[b];
        }
    }
}
