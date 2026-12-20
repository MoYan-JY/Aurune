// SPDX-License-Identifier: GPL-3.0-only

//! Aurune `aurune-dsp` — Single-Threaded SIMD128 WASM Real-Time Acoustic Engine.
//!
//! Exports a minimal, zero-allocation C-ABI over linear WASM memory so AudioWorklet
//! (Windows Electron / Web / Android Capacitor WebView) and Node unit tests can invoke
//! the exact same Rust AAE-4 + DDC-v4 512-tap FIR engine with ZERO JS host imports,
//! ZERO SharedArrayBuffer, and ZERO COOP/COEP headers.

pub mod aae4;
pub mod biquad;
pub mod fir;

use core::cell::UnsafeCell;

use aae4::{
    Aae4Params, AuruneAae4Engine, DdcFilterSpec, MAX_DDC_FILTERS, PARAM_COUNT, TELEMETRY_BUF_LEN,
};
use biquad::BiquadKind;
use fir::MAX_FIR_TAPS;

pub const MAX_BLOCK_FRAMES: usize = 4096;
pub const DDC_FILTER_STRIDE: usize = 4; // [kind, freq_hz, gain_db, q]
pub const ABI_VERSION: u32 = 1;

struct WasmDspSlot {
    engine: AuruneAae4Engine,
    initialized: bool,
    in_l: [f32; MAX_BLOCK_FRAMES],
    in_r: [f32; MAX_BLOCK_FRAMES],
    out_l: [f32; MAX_BLOCK_FRAMES],
    out_r: [f32; MAX_BLOCK_FRAMES],
    params_buf: [f64; PARAM_COUNT],
    ddc_buf: [f64; MAX_DDC_FILTERS * DDC_FILTER_STRIDE],
    fir_l_buf: [f32; MAX_FIR_TAPS],
    fir_r_buf: [f32; MAX_FIR_TAPS],
    telemetry_buf: [f64; TELEMETRY_BUF_LEN],
}

impl WasmDspSlot {
    const fn new() -> Self {
        Self {
            engine: AuruneAae4Engine::new_uninitialized(),
            initialized: false,
            in_l: [0.0; MAX_BLOCK_FRAMES],
            in_r: [0.0; MAX_BLOCK_FRAMES],
            out_l: [0.0; MAX_BLOCK_FRAMES],
            out_r: [0.0; MAX_BLOCK_FRAMES],
            params_buf: [0.0; PARAM_COUNT],
            ddc_buf: [0.0; MAX_DDC_FILTERS * DDC_FILTER_STRIDE],
            fir_l_buf: [0.0; MAX_FIR_TAPS],
            fir_r_buf: [0.0; MAX_FIR_TAPS],
            telemetry_buf: [0.0; TELEMETRY_BUF_LEN],
        }
    }
}

struct SyncSlot(UnsafeCell<WasmDspSlot>);
unsafe impl Sync for SyncSlot {}

static SLOT: SyncSlot = SyncSlot(UnsafeCell::new(WasmDspSlot::new()));

#[inline]
unsafe fn slot_mut() -> &'static mut WasmDspSlot {
    &mut *SLOT.0.get()
}

#[no_mangle]
pub extern "C" fn aurune_dsp_abi_version() -> u32 {
    ABI_VERSION
}

#[no_mangle]
pub extern "C" fn aurune_dsp_has_simd128() -> u32 {
    #[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
    {
        1
    }
    #[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
    {
        0
    }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_max_block_frames() -> u32 {
    MAX_BLOCK_FRAMES as u32
}

#[no_mangle]
pub extern "C" fn aurune_dsp_init(sample_rate: f64) {
    unsafe {
        let s = slot_mut();
        s.engine.init(sample_rate);
        s.initialized = true;
    }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_reset() {
    unsafe {
        let s = slot_mut();
        if s.initialized {
            s.engine.reset_state();
        }
    }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_in_l_ptr() -> *mut f32 {
    unsafe { slot_mut().in_l.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_in_r_ptr() -> *mut f32 {
    unsafe { slot_mut().in_r.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_out_l_ptr() -> *mut f32 {
    unsafe { slot_mut().out_l.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_out_r_ptr() -> *mut f32 {
    unsafe { slot_mut().out_r.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_params_ptr() -> *mut f64 {
    unsafe { slot_mut().params_buf.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_ddc_filters_ptr() -> *mut f64 {
    unsafe { slot_mut().ddc_buf.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_ddc_fir_l_ptr() -> *mut f32 {
    unsafe { slot_mut().fir_l_buf.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_ddc_fir_r_ptr() -> *mut f32 {
    unsafe { slot_mut().fir_r_buf.as_mut_ptr() }
}

#[no_mangle]
pub extern "C" fn aurune_dsp_telemetry_ptr() -> *mut f64 {
    unsafe { slot_mut().telemetry_buf.as_mut_ptr() }
}

/// Applies staged parameter buffer, `num_ddc_filters` (0..=16), and optional FIR tap length.
/// Pass `fir_len < 0` to keep the previously loaded FIR impulse response unchanged,
/// `fir_len == 0` to clear FIR, or `2..=512` to load new stereo taps from `fir_l_buf`/`fir_r_buf`.
#[no_mangle]
pub extern "C" fn aurune_dsp_apply_params(num_ddc_filters: u32, fir_len: i32) {
    unsafe {
        let s = slot_mut();
        let params = Aae4Params::from_slice(&s.params_buf);
        let count = (num_ddc_filters as usize).min(MAX_DDC_FILTERS);
        let mut specs = [DdcFilterSpec {
            kind: BiquadKind::Peaking,
            freq_hz: 1000.0,
            gain_db: 0.0,
            q: 1.0,
        }; MAX_DDC_FILTERS];

        for i in 0..count {
            let base = i * DDC_FILTER_STRIDE;
            let raw_kind = s.ddc_buf[base];
            let kind_code = if raw_kind.is_finite() && raw_kind >= 0.0 {
                (raw_kind as u32).min(6)
            } else {
                0
            };
            specs[i] = DdcFilterSpec {
                kind: BiquadKind::from_code(kind_code),
                freq_hz: s.ddc_buf[base + 1],
                gain_db: s.ddc_buf[base + 2],
                q: s.ddc_buf[base + 3],
            };
        }

        if !s.initialized {
            s.engine.init(48000.0);
            s.initialized = true;
        }
        let (fir_l_opt, fir_r_opt) = if fir_len < 0 {
            (None, None)
        } else {
            let n = (fir_len as usize).min(MAX_FIR_TAPS);
            (Some(&s.fir_l_buf[..n]), Some(&s.fir_r_buf[..n]))
        };

        s.engine
            .update_params(params, &specs[..count], fir_l_opt, fir_r_opt);
    }
}

/// Processes `frames` (1..=MAX_BLOCK_FRAMES) from `in_l`/`in_r` into `out_l`/`out_r`.
#[no_mangle]
pub extern "C" fn aurune_dsp_process(frames: u32) -> u32 {
    let n = (frames as usize).min(MAX_BLOCK_FRAMES);
    if n == 0 {
        return 0;
    }
    unsafe {
        let s = slot_mut();
        if !s.initialized {
            s.engine.init(48000.0);
            s.initialized = true;
        }
        s.engine.process_block(
            &s.in_l[..n],
            &s.in_r[..n],
            &mut s.out_l[..n],
            &mut s.out_r[..n],
        );
    }
    n as u32
}

/// Writes the latest telemetry snapshot into `telemetry_buf`.
#[no_mangle]
pub extern "C" fn aurune_dsp_read_telemetry() {
    unsafe {
        let s = slot_mut();
        if s.initialized {
            s.engine.write_telemetry(&mut s.telemetry_buf);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::aae4::*;
    use super::biquad::*;
    use super::fir::*;
    use core::f64::consts::PI;

    #[test]
    fn lr4_neutral_reconstruction_is_flat_within_0_08_db() {
        let sr = 48000.0;
        let mut params = Aae4Params::default();
        params.is_bypassed = false;
        params.auto_makeup_enabled = false;
        params.true_peak_ceiling_db = -0.1;

        for &freq in &[40.0, 110.0, 260.0, 450.0, 1200.0, 4500.0, 10000.0, 16000.0] {
            let mut eng = AuruneAae4Engine::new(sr);
            eng.update_params(params, &[], None, None);

            let n = 8192;
            let mut in_l = vec![0.0_f32; n];
            let mut in_r = vec![0.0_f32; n];
            let mut out_l = vec![0.0_f32; n];
            let mut out_r = vec![0.0_f32; n];
            for i in 0..n {
                let s = (0.25 * (2.0 * PI * freq * (i as f64) / sr).sin()) as f32;
                in_l[i] = s;
                in_r[i] = s;
            }
            for start in (0..n).step_by(128) {
                let end = (start + 128).min(n);
                eng.process_block(
                    &in_l[start..end],
                    &in_r[start..end],
                    &mut out_l[start..end],
                    &mut out_r[start..end],
                );
            }
            let steady = 4096..n;
            let in_rms = (in_l[steady.clone()].iter().map(|&x| (x as f64) * (x as f64)).sum::<f64>()
                / (n - 4096) as f64)
                .sqrt();
            let out_rms = (out_l[steady].iter().map(|&x| (x as f64) * (x as f64)).sum::<f64>()
                / (n - 4096) as f64)
                .sqrt();
            let diff_db = 20.0 * (out_rms / in_rms).log10();
            assert!(
                diff_db.abs() < 0.08,
                "Neutral LR4 error at {} Hz was {:.4} dB",
                freq,
                diff_db
            );
        }
    }

    #[test]
    fn true_peak_limiter_never_exceeds_ceiling_and_sanitizes_nans() {
        let sr = 48000.0;
        let mut eng = AuruneAae4Engine::new(sr);
        let mut params = Aae4Params::default();
        params.is_bypassed = false;
        params.low_shelf_db = 6.0;
        params.bass_exciter_wet = 0.6;
        params.bass_punch = 0.7;
        params.true_peak_ceiling_db = -1.0;
        eng.update_params(params, &[], None, None);

        let n = 4096;
        let mut in_l = vec![0.0_f32; n];
        let mut in_r = vec![0.0_f32; n];
        for i in 0..n {
            let t = i as f64 / sr;
            in_l[i] = (0.98 * (2.0 * PI * 65.0 * t).sin() + 0.4 * (2.0 * PI * 2400.0 * t).sin()) as f32;
            in_r[i] = (0.98 * (2.0 * PI * 65.0 * t).sin() - 0.4 * (2.0 * PI * 2400.0 * t).sin()) as f32;
        }
        in_l[300] = f32::NAN;
        in_r[301] = f32::INFINITY;
        in_l[302] = f32::NEG_INFINITY;

        let mut out_l = vec![0.0_f32; n];
        let mut out_r = vec![0.0_f32; n];
        for start in (0..n).step_by(128) {
            eng.process_block(
                &in_l[start..start + 128],
                &in_r[start..start + 128],
                &mut out_l[start..start + 128],
                &mut out_r[start..start + 128],
            );
        }

        let mut max_tp = 0.0_f64;
        for i in 0..n {
            assert!(out_l[i].is_finite(), "Non-finite L at {}", i);
            assert!(out_r[i].is_finite(), "Non-finite R at {}", i);
            if i >= 3 {
                let tp_l = estimate_cubic_4x_true_peak(
                    out_l[i - 3] as f64,
                    out_l[i - 2] as f64,
                    out_l[i - 1] as f64,
                    out_l[i] as f64,
                );
                let tp_r = estimate_cubic_4x_true_peak(
                    out_r[i - 3] as f64,
                    out_r[i - 2] as f64,
                    out_r[i - 1] as f64,
                    out_r[i] as f64,
                );
                max_tp = max_tp.max(tp_l).max(tp_r);
            }
        }
        let tp_db = 20.0 * max_tp.max(1e-9).log10();
        assert!(tp_db <= -0.95, "True peak exceeded ceiling: {:.3} dBTP", tp_db);
    }

    #[test]
    fn sub_bass_is_strictly_mono_locked() {
        let sr = 48000.0;
        let mut eng = AuruneAae4Engine::new(sr);
        let mut params = Aae4Params::default();
        params.is_bypassed = false;
        params.ms_side_gain = 2.0;
        params.stem_spatial_separation = 0.9;
        params.orbit_speed_hz = 0.25;
        eng.update_params(params, &[], None, None);

        let n = 8192;
        let mut in_l = vec![0.0_f32; n];
        let mut in_r = vec![0.0_f32; n];
        for i in 0..n {
            let t = i as f64 / sr;
            // Pure 55Hz stereo-offset sub-bass
            in_l[i] = (0.3 * (2.0 * PI * 55.0 * t).sin()) as f32;
            in_r[i] = (0.25 * (2.0 * PI * 55.0 * t + 0.5).sin()) as f32;
        }
        let mut out_l = vec![0.0_f32; n];
        let mut out_r = vec![0.0_f32; n];
        for start in (0..n).step_by(128) {
            eng.process_block(
                &in_l[start..start + 128],
                &in_r[start..start + 128],
                &mut out_l[start..start + 128],
                &mut out_r[start..start + 128],
            );
        }

        let mut lr = 0.0_f64;
        let mut ll = 0.0_f64;
        let mut rr = 0.0_f64;
        for i in 2048..n {
            let l = out_l[i] as f64;
            let r = out_r[i] as f64;
            lr += l * r;
            ll += l * l;
            rr += r * r;
        }
        let corr = lr / (ll * rr + 1e-18).sqrt();
        assert!(corr >= 0.98, "Sub-bass correlation collapsed: {:.4}", corr);
    }

    #[test]
    fn fir_512_tap_convolver_matches_direct_convolution() {
        let mut fir = StereoFirConvolver::new();
        let mut h_l = [0.0_f32; 512];
        let mut h_r = [0.0_f32; 512];
        h_l[0] = 0.8;
        h_l[7] = -0.35;
        h_l[123] = 0.2;
        h_l[511] = 0.1;
        h_r[0] = 0.75;
        h_r[11] = 0.4;
        h_r[255] = -0.15;
        fir.load_taps(&h_l, &h_r);
        assert!(fir.is_active());

        // Impulse response check: feeding [1, 0, 0, ...] must reproduce L2-normalized h_l & h_r!
        let mut e_sq = 0.0_f64;
        for i in 0..512 {
            e_sq += 0.5 * ((h_l[i] as f64).powi(2) + (h_r[i] as f64).powi(2));
        }
        let inv = (1.0 / e_sq.sqrt()) as f32;

        for k in 0..512 {
            let x = if k == 0 { 1.0_f32 } else { 0.0_f32 };
            let (yl, yr) = fir.process_sample(x, x);
            assert!(
                (yl - h_l[k] * inv).abs() < 1e-5,
                "FIR L mismatch at tap {}: got {}, expected {}",
                k,
                yl,
                h_l[k] * inv
            );
            assert!(
                (yr - h_r[k] * inv).abs() < 1e-5,
                "FIR R mismatch at tap {}: got {}, expected {}",
                k,
                yr,
                h_r[k] * inv
            );
        }
    }

    #[test]
    fn biquad_peaking_and_allpass_unity_sanity() {
        let mut ap = Biquad::new();
        ap.set_coeffs(BiquadKind::AllPass, 1000.0, 0.0, core::f64::consts::FRAC_1_SQRT_2, 48000.0);
        let mut energy_in = 0.0;
        let mut energy_out = 0.0;
        for i in 0..4096 {
            let x = (2.0 * PI * 1000.0 * i as f64 / 48000.0).sin();
            let y = ap.tick_l(x);
            if i > 512 {
                energy_in += x * x;
                energy_out += y * y;
            }
        }
        let ratio = (energy_out / energy_in).sqrt();
        assert!((ratio - 1.0).abs() < 0.01, "All-pass gain drifted: {}", ratio);
    }

    #[test]
    fn malformed_params_and_extreme_spikes_never_poison_engine() {
        let sr = 48000.0;
        let mut eng = AuruneAae4Engine::new(sr);
        let mut raw_params = [0.0_f64; PARAM_COUNT];
        raw_params[P_IS_BYPASSED] = 0.0;
        raw_params[P_LOW_SHELF_DB] = 9999.0;
        raw_params[P_DDC_PREAMP_DB] = 5000.0;
        raw_params[P_TUBE_DRY] = 1.0;
        raw_params[P_MS_MID_GAIN] = 1.0;
        raw_params[P_MS_SIDE_GAIN] = 1.0;
        raw_params[P_CROSSFEED_DIRECT] = 1.0;
        raw_params[P_MAKEUP_GAIN] = 1.0;
        raw_params[P_TRUE_PEAK_CEILING_DB] = -1.0;
        raw_params[P_AUTO_MAKEUP_ENABLED] = 1.0;
        let params = Aae4Params::from_slice(&raw_params);
        let bad_specs = [
            DdcFilterSpec {
                kind: BiquadKind::Peaking,
                freq_hz: f64::NAN,
                gain_db: 12.0,
                q: 1.0,
            },
            DdcFilterSpec {
                kind: BiquadKind::LowShelf,
                freq_hz: 120.0,
                gain_db: 99999.0,
                q: f64::NAN,
            },
        ];
        eng.update_params(params, &bad_specs, None, None);

        let mut in_l = [0.0_f32; 128];
        let mut in_r = [0.0_f32; 128];
        for i in 0..128 {
            let s = (0.25 * (2.0 * PI * 440.0 * (i as f64) / sr).sin()) as f32;
            in_l[i] = s;
            in_r[i] = s;
        }
        in_l[10] = 1e30_f32;
        in_r[11] = -1e30_f32;
        in_l[12] = f32::NAN;
        in_r[13] = f32::INFINITY;
        let mut out_l = [0.0_f32; 128];
        let mut out_r = [0.0_f32; 128];
        eng.process_block(&in_l, &in_r, &mut out_l, &mut out_r);
        for i in 0..128 {
            assert!(out_l[i].is_finite(), "Poisoned L at {}", i);
            assert!(out_r[i].is_finite(), "Poisoned R at {}", i);
        }

        // Subsequent clean AC sine blocks must remain 100% finite and recover cleanly past 2.5ms lookahead
        let mut clean_l = [0.0_f32; 256];
        let mut clean_r = [0.0_f32; 256];
        for i in 0..256 {
            let s = (0.25 * (2.0 * PI * 440.0 * ((i + 128) as f64) / sr).sin()) as f32;
            clean_l[i] = s;
            clean_r[i] = s;
        }
        let mut rec_l = [0.0_f32; 256];
        let mut rec_r = [0.0_f32; 256];
        eng.process_block(&clean_l, &clean_r, &mut rec_l, &mut rec_r);
        for i in 0..256 {
            assert!(rec_l[i].is_finite() && rec_r[i].is_finite());
        }
        let energy: f32 = rec_l[128..].iter().map(|x| x * x).sum();
        assert!(energy.is_finite() && energy > 1e-4, "Engine failed to recover: energy={}", energy);
    }
}
