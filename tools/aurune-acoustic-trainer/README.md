# Aurune Acoustic Engine v2 (AAE-2) — RTX 4070 DDSP 离线训练与盲听标定套件

本目录是 **音栈 Aurune** 的独立可微数字信号处理（Differentiable DSP / DDSP）离线训练与声学标定工具链，所有数学链路与前端 `apps/renderer/src/audio/AuruneMasterWorklet.ts` 保持 1:1 严格对齐。

## 目录结构

- `prepare_dataset.py`：读取 `apps/renderer/public/demo/*.wav` 与多曲风合成声学测试集（人声齿音、EDM 次低音瞬态、宽声场交响、重浑浊摇滚、14kHz 模拟 128k 降质样本），统一采样至 48 kHz 立体声。
- `ddsp_engine.py`：PyTorch CUDA 可微 6 级 AAE-2 实时链路模型（5 段母带染色、Clari-Fi >14kHz 动态重建、4 阶 Linkwitz-Riley 四分频动态矩阵、空间 BRIR/5.1/BS2B、ITU-R BS.1770 K-Weighted 自动等响度锁定、4× 过采样真峰值限幅器）。
- `psychoacoustic_losses.py`：7 维心理声学复合损失（等响度锁定、目标频响曲线、5.5–8.5kHz 齿音保护、180–350Hz 去浑浊、IACC 与单声道兼容性 ≥ +0.45 + `<110Hz` 单声道锁定 ≥ +0.98、瞬态锐度保护、4× 真峰值 ≤ -1.0 dBTP）。
- `train_profiles.py`：在 RTX 4070 CUDA 上一键标定 6 款旗舰自研音效并生成客观体检报告 `training_report.md`。
- `export_to_aurune.py`：执行全部硬性声学门禁校验，自动导出 `packages/shared/src/aurune-trained-profiles.ts` 与 6 套 `.aurunefx` 配方包。
- `abx_tuner.py`：读取软件内置「Aurune 声学实验室」导出的盲听打分日志（`abx-trials.json`），通过 Bradley-Terry 偏好融合生成个人黄金 `.aurunefx` 配方。

## 快速运行（使用本机 RTX 4070 PyTorch 环境）

```powershell
$PY = "F:\DSH-语音\RVC\runtime\python.exe"
& $PY tools/aurune-acoustic-trainer/prepare_dataset.py
& $PY tools/aurune-acoustic-trainer/train_profiles.py --epochs 45
& $PY tools/aurune-acoustic-trainer/export_to_aurune.py
```

## 个人 ABX 盲听偏好定制

1. 打开 Aurune → 「Aurune 声学实验室」→ 切换到 **ABX 盲听** 标签，连续盲测 15–30 组后点击「导出盲听记录 JSON」。
2. 运行偏好收敛器生成你的个人黄金 `.aurunefx` 配方：
   ```powershell
   & "F:\DSH-语音\RVC\runtime\python.exe" tools/aurune-acoustic-trainer/abx_tuner.py --abx-log .\abx-trials.json
   ```
3. 在「Aurune 声学实验室」中点击「导入 `.aurunefx` 配方」即可永久启用！
