# AuruneStemNet-v3 Pro — H100 Flagship 4-Stem Separation Scorecard

- **Device**: `NVIDIA RTX PRO 6000 Blackwell Server Edition` (PyTorch `2.14.1+cu130`)
- **Model**: `AuruneStemNet-v3 Pro` (`1,225,036` params / ~`1196.3 KB` Int8, 3-Layer Causal GRU + Dilated BandResNet + EMA)
- **Schedule**: `300` epochs × `4800` crops (`6.0s` windows, batch=`56`) | **Total Time**: `332.4 min`
- **Held-Out MUSDB18-HQ Test SDR (dB)**:
  - Vocals: `+2.66 dB`
  - Drums:  `+5.29 dB`
  - Bass:   `+3.22 dB`
  - Other:  `+4.07 dB`
  - **Mean 4-Stem SDR**: `+3.81 dB`
