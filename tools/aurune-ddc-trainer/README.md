# AuruneDDC-v3 Pro — Blackwell 96GB / H100 80GB 6 种输出设备声学失真校正训练套件

本目录用于训练 **Aurune AAE-3** 的 6 款输出设备混合逆声学校正模型（`in_ear`、`over_ear`、`laptop_speaker`、`phone_speaker`、`desktop_monitors`、`car_audio`），彻底替代早期 1~4 段手写静态 EQ：

- **三层混合逆声学架构**：
  1. **Layer A**：10 段精确解析 RBJ 双二阶参量级联 + K 计权等响度前置增益（与桌面端 `AuruneMasterWorklet.ts` 及 Android 原生 C++ `BiquadFilterNode` 1:1 严格对齐）；
  2. **Layer B**：**512-Tap (10.67 ms @ 48 kHz) 立体声希尔伯特倒谱最小相位 FIR 逆冲激响应卷积核**（零预振铃、鼓点瞬态群延迟 < 0.35 ms，由客户端原生 C++ `ConvolverNode` 零开销执行）；
  3. **Layer C**：**64 频带扩张残差神经网络教师（`AuruneDDCNet-v3`）引导的动态换能器物理补偿层**（Klippel 音圈大冲程保护、耳蜗缺失基频 `2f0 / 3f0` 虚拟低音合成、Moore-Glasberg 高速公路胎噪/风噪人声反掩蔽、耳廓微互馈消头中效应与近场偶极声场扩宽）。

## Google Colab Pro+（Blackwell 96GB / H100 80GB）满血训练步骤

1. 在浏览器打开 Google Colab，上传本目录下的自包含笔记本 **`Aurune_DDC_v3_Pro_Colab_H100.ipynb`**。
2. 选择 **H100 / RTX PRO 6000 Blackwell** GPU 运行时，点击 **「代码执行程序 → 全部运行」**：
   - 自动浅克隆 **AutoEq（5,000+ 条 Kemar / GRAS / B&K 5128 真实实测耳机与耳塞频响 CSV）**；
   - 自动 16 线程拉取并全量 Int16 内存预载 **MUSDB18-HQ（150 首 48 kHz 无损四轨分轨母带）** 及你云盘 `MyDrive/aurune-train-songs/` 下的真实无损歌曲；
   - Blackwell 96GB 自动拉满 **320 轮 × 100 批 × 48 并发 × 6.0s 窗口**，每 5 轮自动断点保存至 `MyDrive/aurune-ddc-v3-h100-output/`。
3. 训练完成后，从 Google Drive `MyDrive/aurune-ddc-v3-h100-output/` 下载 `aurune-ddc-v3-profiles.ts`（或解压 `aurune-ddc-v3-colab-bundle.zip`），在工程根目录执行一键导入：

```powershell
pnpm.cmd ddc:import <下载的 aurune-ddc-v3-profiles.ts 或解压目录路径>
pnpm.cmd build
```
