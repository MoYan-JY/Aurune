# Aurune AAE-4 温润发烧 8 套旗舰音色 DDSP 标定报告（零刺耳 · 零失真）

- **Trained At**: `2026-12-18T20:25:35.679569Z`
- **Compute Device**: `NVIDIA RTX PRO 6000 Blackwell Server Edition` (PyTorch `2.14.1+cu130`)
- **Corpus**: `400` real 48 kHz stereo music crops (`3.0s` windows) | **Epochs**: `360`

| Profile | Loss (Init -> Final) | ΔLU | True-Peak | 2.5–5k Harsh | 5.5–8.5k Sib | 20ms SibBurst | IMD Dist | Mono Corr | Sub Corr |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `aurune_viper_pro` | `2178.99 -> 11.32` | `0.000` | `-1.27 dBTP` | `-0.23 dB` | `-0.79 dB` | `-2.22 dB` | `-54.0 dB` | `0.678` | `1.000` |
| `aurune_dome_atmos` | `2336.86 -> 18.99` | `0.000` | `-1.27 dBTP` | `-0.41 dB` | `-0.83 dB` | `-2.67 dB` | `-54.0 dB` | `0.576` | `1.000` |
| `aurune_aurora_orbit` | `2295.23 -> 13.99` | `0.000` | `-1.27 dBTP` | `-0.37 dB` | `-0.92 dB` | `-2.77 dB` | `-54.0 dB` | `0.599` | `1.000` |
| `aurune_velvet_vocal` | `2214.40 -> 3.01` | `0.000` | `-1.27 dBTP` | `+0.02 dB` | `-0.99 dB` | `-1.60 dB` | `-54.0 dB` | `0.739` | `1.000` |
| `aurune_stage_x` | `2725.05 -> 15.13` | `0.001` | `-1.27 dBTP` | `-0.21 dB` | `-0.89 dB` | `-2.75 dB` | `-61.1 dB` | `0.618` | `1.000` |
| `aurune_harman_lab` | `1510.91 -> 1.09` | `0.000` | `-1.27 dBTP` | `-0.28 dB` | `-0.53 dB` | `-0.90 dB` | `-54.0 dB` | `0.765` | `1.000` |
| `aurune_midnight_ref` | `625.90 -> 0.70` | `0.000` | `-1.27 dBTP` | `-1.88 dB` | `-2.65 dB` | `-2.38 dB` | `-57.0 dB` | `0.880` | `1.000` |
| `aurune_speaker_max` | `2370.30 -> 5.47` | `0.000` | `-1.27 dBTP` | `+0.46 dB` | `-0.67 dB` | `-1.65 dB` | `-54.0 dB` | `0.701` | `1.000` |

- **Final Minimum Pairwise Fingerprint Distance**: `0.616`
- **Total Training Time**: `4911.16s`
