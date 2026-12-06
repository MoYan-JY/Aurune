# Aurune AAE-2.1 RTX 4070 Anti-Collapse DDSP Calibration Scorecard

- **Trained At**: `2026-12-06T11:00:44.815641Z`
- **Compute Device**: `NVIDIA GeForce RTX 4070 Laptop GPU` (PyTorch `2.7.1+cu118`, CUDA `True`)
- **Dataset**: `7` stereo 48 kHz multi-genre tracks (real demo WAVs + mastering probes)
- **Joint Min Inter-Profile Fingerprint Distance**: `3.376` (margin `>= 2.8`)

| Profile | Loss (Init → Final) | ΔLU (Strict) | True-Peak | Side Boost | Mono Corr | Sub Corr | Sibilance | Mud | Transient |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `aurune_dome_atmos` | `51.58 → 35.79` | `0.254` | `-1.50 dBTP` | `+4.14 dB` | `0.599` | `1.000` | `+1.55 dB` | `-2.77 dB` | `1.012` |
| `aurune_harman_lab` | `24.75 → 9.31` | `0.011` | `-1.49 dBTP` | `+1.51 dB` | `0.707` | `1.000` | `+1.09 dB` | `-2.18 dB` | `0.987` |
| `aurune_stage_x` | `48.68 → 23.77` | `0.051` | `-1.27 dBTP` | `+4.04 dB` | `0.469` | `1.000` | `+3.08 dB` | `-3.75 dB` | `1.000` |
| `aurune_viper_pro` | `67.13 → 27.18` | `0.039` | `-1.44 dBTP` | `+3.51 dB` | `0.568` | `1.000` | `+2.25 dB` | `-3.44 dB` | `0.981` |
| `aurune_midnight_ref` | `156.76 → 29.51` | `0.000` | `-1.53 dBTP` | `-4.22 dB` | `0.877` | `1.000` | `-5.31 dB` | `+0.06 dB` | `0.949` |
| `aurune_speaker_max` | `22.73 → 11.58` | `0.015` | `-1.50 dBTP` | `+2.72 dB` | `0.625` | `1.000` | `+1.74 dB` | `-2.66 dB` | `1.005` |

- **Final Minimum Pairwise Fingerprint Distance**: `3.377`
- **Total RTX 4070 CUDA Training Time**: `32.55s`
