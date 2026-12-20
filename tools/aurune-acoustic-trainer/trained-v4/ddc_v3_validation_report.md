# AuruneDDC-v3 Pro — Blackwell / H100 6-Device Physical Transducer & Hybrid FIR Calibration Report

- **Trained At**: `2026-12-18T21:33:38.319487Z`
- **Compute Device**: `NVIDIA RTX PRO 6000 Blackwell Server Edition` (PyTorch `2.14.1+cu130`)
- **Schedule**: `120` epochs | **Music Corpus**: `100` 4-stem 48 kHz studio tracks
- **Measured AutoEq Corpus**: `4162` real IEMs + `2524` real Over-Ear headphones
- **Hybrid Kernel**: `512-Tap (10.67 ms @ 48 kHz) Minimum-Phase Stereo FIR` + `10-Band Precision RBJ Cascade` + `Dynamic Physics`

| Device ID | Device Name | Raw Error (dB) | DDC-v3 Error (dB) | Improvement | Preamp (dB) | Sub-Prot (Hz) | Mono Corr | ΔLoudness |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `in_ear` | 入耳式耳机 (IEM) | `1.57 dB` | **`0.97 dB`** | **`-0.60 dB`** | `+2.36 dB` | `21.0 Hz` | `0.828` | `0.349 dB` |
| `over_ear` | 头戴式大耳 (Over-Ear) | `1.17 dB` | **`1.13 dB`** | **`-0.04 dB`** | `+2.31 dB` | `18.5 Hz` | `0.856` | `0.360 dB` |
| `laptop_speaker` | 笔记本扬声器 | `2.00 dB` | **`0.75 dB`** | **`-1.25 dB`** | `+1.56 dB` | `86.0 Hz` | `0.800` | `0.539 dB` |
| `phone_speaker` | 手机 / 平板外放 | `2.20 dB` | **`1.14 dB`** | **`-1.06 dB`** | `+2.82 dB` | `114.1 Hz` | `0.809` | `0.191 dB` |
| `desktop_monitors` | 桌面有源音箱 | `1.89 dB` | **`0.95 dB`** | **`-0.93 dB`** | `-0.50 dB` | `30.0 Hz` | `0.817` | `0.045 dB` |
| `car_audio` | 车载音响系统 | `1.30 dB` | **`0.19 dB`** | **`-1.11 dB`** | `+0.90 dB` | `34.0 Hz` | `0.802` | `0.352 dB` |
