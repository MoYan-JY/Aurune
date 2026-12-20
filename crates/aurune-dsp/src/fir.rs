// SPDX-License-Identifier: GPL-3.0-only

//! High-performance 512-tap Minimum-Phase Stereo FIR Convolver for Aurune DDC-v4.
//!
//! Uses a doubled circular history buffer (`2 * MAX_FIR_TAPS`) with time-reversed
//! impulse coefficients so every convolution dot product reads contiguous memory
//! with ZERO wrap-around branches, enabling full 4-lane WASM SIMD128 (`f32x4`)
//! throughput on Chromium/Electron/WebView/Safari.

pub const MAX_FIR_TAPS: usize = 512;

pub struct StereoFirConvolver {
    /// Time-reversed impulse taps for Left channel (`rev_l[k] = h_l[padded_len - 1 - k]`).
    rev_l: [f32; MAX_FIR_TAPS],
    /// Time-reversed impulse taps for Right channel.
    rev_r: [f32; MAX_FIR_TAPS],
    /// Doubled ring buffer for Left channel so `hist_l[start..start + padded_len]` is always contiguous.
    hist_l: [f32; MAX_FIR_TAPS * 2],
    /// Doubled ring buffer for Right channel.
    hist_r: [f32; MAX_FIR_TAPS * 2],
    /// Write pointer in `0..MAX_FIR_TAPS`.
    write_idx: usize,
    /// Padded tap length (multiple of 4, <= MAX_FIR_TAPS).
    padded_len: usize,
    /// Whether an active valid FIR impulse response is loaded.
    active: bool,
}

impl Default for StereoFirConvolver {
    fn default() -> Self {
        Self::new()
    }
}

impl StereoFirConvolver {
    pub const fn new() -> Self {
        Self {
            rev_l: [0.0; MAX_FIR_TAPS],
            rev_r: [0.0; MAX_FIR_TAPS],
            hist_l: [0.0; MAX_FIR_TAPS * 2],
            hist_r: [0.0; MAX_FIR_TAPS * 2],
            write_idx: 0,
            padded_len: 0,
            active: false,
        }
    }

    pub fn clear(&mut self) {
        self.active = false;
        self.padded_len = 0;
        self.reset_state();
    }

    pub fn reset_state(&mut self) {
        self.hist_l.fill(0.0);
        self.hist_r.fill(0.0);
        self.write_idx = 0;
    }

    #[inline]
    pub fn is_active(&self) -> bool {
        self.active && self.padded_len > 0
    }

    /// Loads and L2-energy-normalizes stereo FIR taps (matching `buildDdcV3FirBuffer` in `MasterEffectsDsp.ts`).
    pub fn load_taps(&mut self, left: &[f32], right: &[f32]) {
        let raw_len = left.len().min(right.len()).min(MAX_FIR_TAPS);
        if raw_len < 2 {
            self.clear();
            return;
        }

        // Round up to multiple of 4 for exact SIMD128 alignment
        let padded = ((raw_len + 3) & !3).min(MAX_FIR_TAPS);
        self.rev_l.fill(0.0);
        self.rev_r.fill(0.0);

        let mut energy_sq = 0.0_f64;
        for i in 0..raw_len {
            let l = if left[i].is_finite() { left[i] as f64 } else { 0.0 };
            let r = if right[i].is_finite() { right[i] as f64 } else { 0.0 };
            energy_sq += 0.5 * (l * l + r * r);
        }

        let l2 = energy_sq.sqrt();
        if l2 > 1e-6 {
            let inv = (1.0 / l2) as f32;
            // For causal convolution y[n] = sum_{k=0..padded-1} h[k] * x[n - k]:
            // We store chronological slice x[n - (padded - 1) ..= n] at hist[start .. start + padded],
            // so dot(hist[start..], rev) pairs x[n - k] with rev[padded - 1 - k] = h[k].
            for k in 0..raw_len {
                let dst = padded - 1 - k;
                let lv = if left[k].is_finite() { left[k] * inv } else { 0.0 };
                let rv = if right[k].is_finite() { right[k] * inv } else { 0.0 };
                self.rev_l[dst] = lv;
                self.rev_r[dst] = rv;
            }
        } else {
            self.rev_l[padded - 1] = 1.0;
            self.rev_r[padded - 1] = 1.0;
        }

        self.padded_len = padded;
        self.active = true;
    }

    /// Processes a single stereo sample through the 512-tap FIR convolver.
    #[inline(always)]
    pub fn process_sample(&mut self, x_l: f32, x_r: f32) -> (f32, f32) {
        let w = self.write_idx;
        let len = self.padded_len;
        // Write into both halves of doubled circular buffer -> zero wrap-around branches!
        let w_hi = w + MAX_FIR_TAPS;
        self.hist_l[w] = x_l;
        self.hist_l[w_hi] = x_l;
        self.hist_r[w] = x_r;
        self.hist_r[w_hi] = x_r;

        // Chronological slice ending at `w_hi` inclusive has start index `w_hi + 1 - len`.
        let start = w_hi + 1 - len;
        let y_l = dot_product_f32(&self.hist_l[start..start + len], &self.rev_l[..len]);
        let y_r = dot_product_f32(&self.hist_r[start..start + len], &self.rev_r[..len]);

        self.write_idx = (w + 1) & (MAX_FIR_TAPS - 1);
        (y_l, y_r)
    }
}

#[cfg(all(target_arch = "wasm32", target_feature = "simd128"))]
#[inline(always)]
fn dot_product_f32(a: &[f32], b: &[f32]) -> f32 {
    use core::arch::wasm32::{
        f32x4_add, f32x4_extract_lane, f32x4_mul, f32x4_splat, v128,
    };

    let len = a.len();
    debug_assert_eq!(len, b.len());
    debug_assert_eq!(len & 3, 0);

    let mut acc0 = f32x4_splat(0.0);
    let mut acc1 = f32x4_splat(0.0);
    let a_ptr = a.as_ptr();
    let b_ptr = b.as_ptr();
    let mut i = 0usize;

    // 2x unrolled 4-lane SIMD128 using ptr::read_unaligned (emits `v128.load align=0`,
    // 100% UB-free when doubled-ring `start` advances by 4 bytes per sample!)
    while i + 8 <= len {
        unsafe {
            let va0 = core::ptr::read_unaligned(a_ptr.add(i) as *const v128);
            let vb0 = core::ptr::read_unaligned(b_ptr.add(i) as *const v128);
            acc0 = f32x4_add(acc0, f32x4_mul(va0, vb0));

            let va1 = core::ptr::read_unaligned(a_ptr.add(i + 4) as *const v128);
            let vb1 = core::ptr::read_unaligned(b_ptr.add(i + 4) as *const v128);
            acc1 = f32x4_add(acc1, f32x4_mul(va1, vb1));
        }
        i += 8;
    }

    while i + 4 <= len {
        unsafe {
            let va = core::ptr::read_unaligned(a_ptr.add(i) as *const v128);
            let vb = core::ptr::read_unaligned(b_ptr.add(i) as *const v128);
            acc0 = f32x4_add(acc0, f32x4_mul(va, vb));
        }
        i += 4;
    }

    let sum = f32x4_add(acc0, acc1);
    f32x4_extract_lane::<0>(sum)
        + f32x4_extract_lane::<1>(sum)
        + f32x4_extract_lane::<2>(sum)
        + f32x4_extract_lane::<3>(sum)
}

#[cfg(not(all(target_arch = "wasm32", target_feature = "simd128")))]
#[inline(always)]
fn dot_product_f32(a: &[f32], b: &[f32]) -> f32 {
    let mut acc0 = 0.0_f32;
    let mut acc1 = 0.0_f32;
    let mut acc2 = 0.0_f32;
    let mut acc3 = 0.0_f32;

    let chunks_a = a.chunks_exact(4);
    let chunks_b = b.chunks_exact(4);
    for (ca, cb) in chunks_a.zip(chunks_b) {
        acc0 += ca[0] * cb[0];
        acc1 += ca[1] * cb[1];
        acc2 += ca[2] * cb[2];
        acc3 += ca[3] * cb[3];
    }
    (acc0 + acc1) + (acc2 + acc3)
}
