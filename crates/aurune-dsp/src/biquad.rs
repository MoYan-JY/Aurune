// SPDX-License-Identifier: GPL-3.0-only

//! 64-bit Transposed Direct Form II (DF2T) stereo biquad filter matching
//! `AuruneMasterWorklet.ts` coefficient equations 1:1.

use core::f64::consts::PI;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum BiquadKind {
    Peaking = 0,
    LowShelf = 1,
    HighShelf = 2,
    LowPass = 3,
    HighPass = 4,
    BandPass = 5,
    AllPass = 6,
}

impl BiquadKind {
    #[inline]
    pub fn from_code(code: u32) -> Self {
        match code {
            0 => Self::Peaking,
            1 => Self::LowShelf,
            2 => Self::HighShelf,
            3 => Self::LowPass,
            4 => Self::HighPass,
            5 => Self::BandPass,
            6 => Self::AllPass,
            _ => Self::Peaking,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Biquad {
    pub b0: f64,
    pub b1: f64,
    pub b2: f64,
    pub a1: f64,
    pub a2: f64,
    pub z1_l: f64,
    pub z2_l: f64,
    pub z1_r: f64,
    pub z2_r: f64,
    pub active: bool,
}

impl Default for Biquad {
    fn default() -> Self {
        Self::new()
    }
}

impl Biquad {
    #[inline]
    pub const fn new() -> Self {
        Self {
            b0: 1.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1_l: 0.0,
            z2_l: 0.0,
            z1_r: 0.0,
            z2_r: 0.0,
            active: false,
        }
    }

    #[inline]
    pub const fn zeroed() -> Self {
        Self {
            b0: 0.0,
            b1: 0.0,
            b2: 0.0,
            a1: 0.0,
            a2: 0.0,
            z1_l: 0.0,
            z2_l: 0.0,
            z1_r: 0.0,
            z2_r: 0.0,
            active: false,
        }
    }

    #[inline]
    pub fn reset_state(&mut self) {
        self.z1_l = 0.0;
        self.z2_l = 0.0;
        self.z1_r = 0.0;
        self.z2_r = 0.0;
    }

    #[inline]
    pub fn disable(&mut self) {
        self.b0 = 1.0;
        self.b1 = 0.0;
        self.b2 = 0.0;
        self.a1 = 0.0;
        self.a2 = 0.0;
        self.active = false;
    }

    pub fn set_coeffs(
        &mut self,
        kind: BiquadKind,
        freq_hz: f64,
        gain_db: f64,
        q: f64,
        sample_rate: f64,
    ) {
        let sr = if sample_rate.is_finite() {
            sample_rate.max(8000.0)
        } else {
            48000.0
        };
        if !freq_hz.is_finite() || !gain_db.is_finite() || !q.is_finite() {
            self.disable();
            return;
        }
        let fc = freq_hz.clamp(15.0, sr * 0.46);
        let q_clamped = q.clamp(0.15, 18.0);
        let safe_gain_db = gain_db.clamp(-36.0, 36.0);
        let w0 = (2.0 * PI * fc) / sr;
        let cos_w = w0.cos();
        let sin_w = w0.sin();
        let alpha = sin_w / (2.0 * q_clamped);
        let a_lin = 10.0_f64.powf(safe_gain_db / 40.0);

        let (b0, b1, b2, a0, a1, a2) = match kind {
            BiquadKind::Peaking => {
                if safe_gain_db.abs() < 0.02 {
                    self.disable();
                    return;
                }
                (
                    1.0 + alpha * a_lin,
                    -2.0 * cos_w,
                    1.0 - alpha * a_lin,
                    1.0 + alpha / a_lin,
                    -2.0 * cos_w,
                    1.0 - alpha / a_lin,
                )
            }
            BiquadKind::LowShelf => {
                if safe_gain_db.abs() < 0.02 {
                    self.disable();
                    return;
                }
                let sq = 2.0 * a_lin.sqrt() * alpha;
                (
                    a_lin * ((a_lin + 1.0) - (a_lin - 1.0) * cos_w + sq),
                    2.0 * a_lin * ((a_lin - 1.0) - (a_lin + 1.0) * cos_w),
                    a_lin * ((a_lin + 1.0) - (a_lin - 1.0) * cos_w - sq),
                    (a_lin + 1.0) + (a_lin - 1.0) * cos_w + sq,
                    -2.0 * ((a_lin - 1.0) + (a_lin + 1.0) * cos_w),
                    (a_lin + 1.0) + (a_lin - 1.0) * cos_w - sq,
                )
            }
            BiquadKind::HighShelf => {
                if safe_gain_db.abs() < 0.02 {
                    self.disable();
                    return;
                }
                let sq = 2.0 * a_lin.sqrt() * alpha;
                (
                    a_lin * ((a_lin + 1.0) + (a_lin - 1.0) * cos_w + sq),
                    -2.0 * a_lin * ((a_lin - 1.0) + (a_lin + 1.0) * cos_w),
                    a_lin * ((a_lin + 1.0) + (a_lin - 1.0) * cos_w - sq),
                    (a_lin + 1.0) - (a_lin - 1.0) * cos_w + sq,
                    2.0 * ((a_lin - 1.0) - (a_lin + 1.0) * cos_w),
                    (a_lin + 1.0) - (a_lin - 1.0) * cos_w - sq,
                )
            }
            BiquadKind::LowPass => (
                (1.0 - cos_w) * 0.5,
                1.0 - cos_w,
                (1.0 - cos_w) * 0.5,
                1.0 + alpha,
                -2.0 * cos_w,
                1.0 - alpha,
            ),
            BiquadKind::HighPass => (
                (1.0 + cos_w) * 0.5,
                -(1.0 + cos_w),
                (1.0 + cos_w) * 0.5,
                1.0 + alpha,
                -2.0 * cos_w,
                1.0 - alpha,
            ),
            BiquadKind::BandPass => (
                alpha,
                0.0,
                -alpha,
                1.0 + alpha,
                -2.0 * cos_w,
                1.0 - alpha,
            ),
            BiquadKind::AllPass => (
                1.0 - alpha,
                -2.0 * cos_w,
                1.0 + alpha,
                1.0 + alpha,
                -2.0 * cos_w,
                1.0 - alpha,
            ),
        };

        if !a0.is_finite() || a0.abs() <= 1e-18 {
            self.disable();
            return;
        }
        let inv_a0 = 1.0 / a0;
        let nb0 = b0 * inv_a0;
        let nb1 = b1 * inv_a0;
        let nb2 = b2 * inv_a0;
        let na1 = a1 * inv_a0;
        let na2 = a2 * inv_a0;
        if !(nb0.is_finite() && nb1.is_finite() && nb2.is_finite() && na1.is_finite() && na2.is_finite()) {
            self.disable();
            return;
        }
        self.b0 = nb0;
        self.b1 = nb1;
        self.b2 = nb2;
        self.a1 = na1;
        self.a2 = na2;
        self.active = true;
    }

    #[inline(always)]
    pub fn tick_l(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1_l;
        self.z1_l = self.b1 * x - self.a1 * y + self.z2_l;
        self.z2_l = self.b2 * x - self.a2 * y;
        y
    }

    #[inline(always)]
    pub fn tick_r(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1_r;
        self.z1_r = self.b1 * x - self.a1 * y + self.z2_r;
        self.z2_r = self.b2 * x - self.a2 * y;
        y
    }
}
