# AuruneStemNet-v4 Ultra — Blackwell/H100 Complex Dual-Path 4-Stem Scorecard

- **Device**: `NVIDIA RTX PRO 6000 Blackwell Server Edition` (PyTorch `2.14.1+cu130`)
- **Architecture**: 2048-pt STFT + 96 Sub-Bands + Complex Ratio Mask (CRM) + 6-Layer Dual-Path FreqAttn/TimeGRU (`4,976,664` params)
- **Epoch**: `175/450` | **Elapsed**: `1348.7 min`
- **Held-Out MUSDB18-HQ Test SDR (dB)**:
  - Vocals: `+7.54 dB`
  - Drums:  `+8.40 dB`
  - Bass:   `-5.10 dB`
  - Other:  `-4.70 dB`
  - **Mean 4-Stem SDR**: **`+1.54 dB`**
