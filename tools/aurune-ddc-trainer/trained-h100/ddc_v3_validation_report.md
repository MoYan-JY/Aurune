# AuruneDDC-v3 Pro — Blackwell / H100 6-Device Physical Transducer & Hybrid FIR Calibration Report

- **Trained At**: `2026-12-18T08:37:26.733745Z`
- **Compute Device**: `NVIDIA RTX PRO 6000 Blackwell Server Edition` (PyTorch `2.7.1+cu118`)
- **Schedule**: `36` epochs | **Music Corpus**: `100` 4-stem 48 kHz studio tracks
- **Measured AutoEq Corpus**: `4102` real IEMs + `2524` real Over-Ear headphones
- **Hybrid Kernel**: `512-Tap (10.67 ms @ 48 kHz) Minimum-Phase Stereo FIR` + `10-Band Precision RBJ Cascade` + `Dynamic Physics`

| Device ID | Device Name | Raw Error (dB) | DDC-v3 Error (dB) | Improvement | Preamp (dB) | Sub-Prot (Hz) | Mono Corr | ΔLoudness |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `in_ear` | 入耳式耳机 (IEM) | `2.66 dB` | **`2.22 dB`** | **`-0.44 dB`** | `+0.28 dB` | `21.0 Hz` | `0.691` | `0.356 dB` |
| `over_ear` | 头戴式大耳 (Over-Ear) | `2.82 dB` | **`2.65 dB`** | **`-0.17 dB`** | `+1.85 dB` | `18.5 Hz` | `0.792` | `0.202 dB` |
| `laptop_speaker` | 笔记本扬声器 | `1.92 dB` | **`0.79 dB`** | **`-1.13 dB`** | `+1.50 dB` | `86.0 Hz` | `0.554` | `0.637 dB` |
| `phone_speaker` | 手机 / 平板外放 | `2.16 dB` | **`0.83 dB`** | **`-1.33 dB`** | `+2.93 dB` | `114.1 Hz` | `0.565` | `0.825 dB` |
| `desktop_monitors` | 桌面有源音箱 | `1.89 dB` | **`1.06 dB`** | **`-0.83 dB`** | `-1.58 dB` | `30.0 Hz` | `0.698` | `0.194 dB` |
| `car_audio` | 车载音响系统 | `1.29 dB` | **`0.32 dB`** | **`-0.97 dB`** | `-1.02 dB` | `34.0 Hz` | `0.669` | `0.452 dB` |
