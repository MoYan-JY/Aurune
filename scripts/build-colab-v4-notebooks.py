# SPDX-License-Identifier: GPL-3.0-only
"""
Generates 3 turnkey, 1-click Google Colab Blackwell 96GB / H100 80GB Notebooks:
  1. tools/aurune-acoustic-trainer/Aurune_AAE4_WarmAudiophile_Colab_Blackwell.ipynb
  2. tools/aurune-stem-trainer/Aurune_StemNet_v4_Ultra_Colab_Blackwell.ipynb
  3. tools/aurune-ddc-trainer/Aurune_DDC_v4_Pro_Colab_Blackwell.ipynb

Each notebook embeds the latest local trainer source directly, mounts Google Drive,
reuses `/content/musdb18hq` + `MyDrive/aurune-songs` (user's 26 lossless FLACs),
exports audition WAVs, flushes Drive, and automatically calls `runtime.unassign()`
when done so ZERO Colab compute units are wasted!
"""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Dict, List

REPO = Path(__file__).resolve().parent.parent


def _md(text: str) -> Dict[str, object]:
    return {"cell_type": "markdown", "metadata": {}, "source": [line + "\n" for line in text.strip().splitlines()]}


def _code(text: str) -> Dict[str, object]:
    return {
        "cell_type": "code",
        "execution_count": None,
        "metadata": {},
        "outputs": [],
        "source": [line + "\n" for line in text.strip().splitlines()],
    }


def _pack_files_cell(file_map: Dict[str, Path], dest_dir: str) -> Dict[str, object]:
    lines = [
        "import base64, pathlib",
        f"dst = pathlib.Path({dest_dir!r})",
        "dst.mkdir(parents=True, exist_ok=True)",
        "PAYLOADS = {",
    ]
    for rel_name, src_path in file_map.items():
        b64 = base64.b64encode(src_path.read_bytes()).decode("ascii")
        lines.append(f"    {rel_name!r}: {b64!r},")
    lines.extend([
        "}",
        "for name, b64 in PAYLOADS.items():",
        "    p = dst / name",
        "    p.parent.mkdir(parents=True, exist_ok=True)",
        "    p.write_bytes(base64.b64decode(b64))",
        "print(f'✅ 已释放 {len(PAYLOADS)} 个最新训练核文件到 {dst}')",
    ])
    return _code("\n".join(lines))


def _make_nb(cells: List[Dict[str, object]]) -> Dict[str, object]:
    return {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
            "language_info": {"name": "python", "version": "3.11"},
            "accelerator": "GPU",
            "colab": {"provenance": [], "gpuType": "H100"},
        },
        "cells": cells,
    }


AUTO_UNASSIGN_CELL = _code("""
# 🔚 安全落盘 + 自动释放 GPU 运行时（彻底防止跑完空耗 CU！）
import os, time
from google.colab import drive, runtime

print("💾 正在强制将全部模型权重、报告与试听 WAV 刷入 Google Drive...")
os.sync()
time.sleep(25)
drive.flush_and_unmount()
time.sleep(5)
print("🛑 全部任务已完成且云盘同步完毕，正在自动断开并释放 GPU 停止计费！")
runtime.unassign()
""")

MOUNT_AND_ENV_CELL = _code("""
# 1. 挂载 Google Drive 并检查 GPU 算力（建议选择 H100 / RTX PRO 6000 Blackwell 高 RAM）
import os, subprocess, torch
from pathlib import Path
from google.colab import drive

drive.mount('/content/drive', force_remount=False)
assert torch.cuda.is_available(), "❌ 未检测到 GPU！请在顶部菜单：代码执行程序 -> 更改运行时类型 -> 选择 H100 / G4 Blackwell GPU"
gpu_name = torch.cuda.get_device_name(0)
vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
print(f"🚀 已连接旗舰 GPU: {gpu_name} ({vram_gb:.1f} GB VRAM) | PyTorch {torch.__version__}")

# 安装高速下载与音频依赖
subprocess.run(["apt-get", "-qq", "update"], check=False)
subprocess.run(["apt-get", "-qq", "install", "-y", "aria2", "unzip", "libsndfile1"], check=False)
subprocess.run(["pip", "-q", "install", "-U", "soundfile", "scipy", "onnx", "onnxscript"], check=False)

# 自动寻找你云盘里的真实无损歌曲文件夹
CANDIDATE_SONG_DIRS = [
    Path("/content/drive/MyDrive/aurune-songs"),
    Path("/content/drive/MyDrive/AuruneSongs"),
    Path("/content/drive/MyDrive/aurune_songs"),
    Path("/content/drive/MyDrive/songs"),
    Path("/content/drive/MyDrive/music"),
]
USER_SONG_DIR = None
for d in CANDIDATE_SONG_DIRS:
    if d.exists() and any(p.suffix.lower() in {'.flac', '.wav', '.mp3'} for p in d.rglob('*')):
        USER_SONG_DIR = d
        break
if USER_SONG_DIR is None:
    # 扫描 MyDrive 一级目录兜底
    for d in Path("/content/drive/MyDrive").iterdir():
        if d.is_dir() and not d.name.startswith("aurune-") and any(p.suffix.lower() in {'.flac', '.wav'} for p in d.glob('*')):
            USER_SONG_DIR = d
            break
print(f"🎵 用户无损歌曲目录: {USER_SONG_DIR} ({len(list(USER_SONG_DIR.glob('*'))) if USER_SONG_DIR else 0} 项)")
""")


def build_aae4_notebook() -> Path:
    src_dir = REPO / "tools" / "aurune-acoustic-trainer"
    nb = _make_nb([
        _md("""
# Aurune AAE-4 旗舰 8 套「温润耐听・零刺耳零失真」母带音色 DDSP 满血重训（Blackwell 96GB / H100 80GB）

- **彻底根治刺耳与失真**：
  1. 1:1 匹配升级后的客户端 2× 过采样抗混叠饱和 + 纯 2 次谐波 HF 重建 + 3.8kHz/6.8kHz 双区动态防刺耳/去齿音；
  2. 新增 11 维录音室级心理声学与失真门禁：**2.5–5.0 kHz 听觉疲劳上限**、**5.5–8.5 kHz 20ms 瞬态齿音峰值门禁 (`<= +0.15 dB`)**、**SMPTE+CCIF 双音互调/混叠失真门禁 (`IMD < -54 dB`)**；
  3. 同步训练 **全部 8 套原创新音色**（棱镜母带 / 穹顶声景 / 极光环游 / 丝绒人声 / 音乐厅堂 / 净耳参考 / 极夜护耳 / 澎湃外放）；
  4. 融合 **MUSDB18-HQ 100 首无损母带 + 你云盘全部 26 首真实无损曲（500+ 段高潮/主歌）**，跑满 `360 Epochs`；
  5. 跑完自动把 `aurune-trained-profiles.ts`、体检报告、以及 **3 首真歌的 Dry vs 8 套新音效 24-bit 试听 WAV** 存入 Google Drive，随后自动释放 GPU 停止计费！
        """),
        MOUNT_AND_ENV_CELL,
        _pack_files_cell({
            "ddsp_engine.py": src_dir / "ddsp_engine.py",
            "psychoacoustic_losses.py": src_dir / "psychoacoustic_losses.py",
            "prepare_dataset.py": src_dir / "prepare_dataset.py",
            "export_to_aurune.py": src_dir / "export_to_aurune.py",
            "train_profiles.py": src_dir / "train_profiles.py",
        }, "/content/aurune_aae4"),
        _code("""
# 3. 准备 MUSDB18-HQ 100 首无损母带（如果当前虚拟机已有则秒复用，没有则 16 线程极速拉取）
import subprocess, zipfile, shutil
from pathlib import Path

MUSDB_DIR = Path("/content/musdb18hq")
if not (MUSDB_DIR / "train").exists():
    MUSDB_DIR.mkdir(parents=True, exist_ok=True)
    zp = MUSDB_DIR / "musdb18hq.zip"
    if not zp.exists() or zp.stat().st_size < 20_000_000_000:
        url = "https://zenodo.org/records/3338373/files/musdb18hq.zip?download=1"
        print("⬇️ 16 线程拉取 MUSDB18-HQ 无损母带库 (~22.7 GB)...")
        subprocess.run(["aria2c", "-x", "16", "-s", "16", "-k", "2M", "--continue=true", "--summary-interval=15",
                        "--console-log-level=warn", "-d", str(MUSDB_DIR), "-o", "musdb18hq.zip", url], check=True)
    print("📦 解压 MUSDB18-HQ...")
    subprocess.run(["unzip", "-q", "-o", str(zp), "-d", str(MUSDB_DIR)], check=True)
print("✅ MUSDB18-HQ 就绪:", len(list((MUSDB_DIR / "train").glob("*"))), "首训练无损曲")
"""),
        _code("""
# 4. 启动 Blackwell 96GB / H100 80GB 满血 360 Epoch 8 套温润发烧音色联合重训（约 15~25 分钟）
import subprocess, sys, torch
from pathlib import Path

OUT_DIR = Path("/content/drive/MyDrive/aurune-aae4-warm-output")
OUT_DIR.mkdir(parents=True, exist_ok=True)
vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
batch_sz = 64 if vram_gb >= 70 else (40 if vram_gb >= 35 else 24)

cmd = [
    sys.executable, "-u", "/content/aurune_aae4/train_profiles.py",
    "--epochs", "360",
    "--batch-size", str(batch_sz),
    "--lr", "0.014",
    "--musdb-dir", "/content/musdb18hq",
    "--out-dir", str(OUT_DIR),
]
if USER_SONG_DIR is not None:
    cmd += ["--user-audio-dir", str(USER_SONG_DIR)]

print("▶️ 执行命令:", " ".join(cmd), flush=True)
proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
assert proc.stdout is not None
for line in proc.stdout:
    print(line, end="", flush=True)
ret = proc.wait()
assert ret == 0, f"训练异常退出 code={ret}"

print("\\n🎉 AAE-4 全部 8 套温润耐听旗舰音色训练完成！输出目录:", OUT_DIR)
print("   - 核心权重文件: aurune-trained-profiles.ts（下载放到工程 tools/aurune-acoustic-trainer/trained-v4/ 即可）")
print("   - 客观体检报告: training_report.md")
print("   - 真歌 24-bit 对比试听: auditions/")
"""),
        AUTO_UNASSIGN_CELL,
    ])
    out = src_dir / "Aurune_AAE4_WarmAudiophile_Colab_Blackwell.ipynb"
    out.write_text(json.dumps(nb, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return out


def build_stemnet_v4_notebook() -> Path:
    src_dir = REPO / "tools" / "aurune-stem-trainer"
    nb = _make_nb([
        _md("""
# AuruneStemNet-v4 Ultra — 复数精细双路径四轨分离旗舰重训（Blackwell 96GB / H100 80GB）

- **彻底告别 v3 (`+2.66 dB`) 的水声/金属失真**，目标推向 **`Vocals SDR >= +7.0~9.0 dB`、`Mean 4-Stem >= +6.5 dB`**：
  1. **2048-pt STFT (23.4 Hz 超精细分频) + 96 心理声学精细子带 + 复数比值掩膜 CRM（修相位去水声！）**；
  2. **6 层 Dual-Path 频轴多头自注意力 + 2 帧微前瞻 (21ms) 时轴残差 GRU（~5.1M 参数）**；
  3. **抗水声时域掩膜平滑正则 + 4 尺度复数多分辨率 STFT + SI-SDR + 静音人声零误检惩罚**；
  4. **450 Epochs × 6,400 crops (`8.0s` 窗)，支持断点续训（每 5 Epoch 存盘 Google Drive）**，跑完导出 `aurune-stemnet-v4-ultra.onnx` 与真歌 4 轨 24-bit 试听 WAV 后自动释放 GPU 停止计费！
        """),
        MOUNT_AND_ENV_CELL,
        _pack_files_cell({
            "train_stemnet_v4_ultra.py": src_dir / "train_stemnet_v4_ultra.py",
        }, "/content/aurune_stem_v4"),
        _code("""
# 3. 启动 Blackwell 96GB / H100 80GB 满血 450 Epoch 复数四轨旗舰训练（支持断线自动续训！）
import subprocess, sys, torch
from pathlib import Path

OUT_DIR = Path("/content/drive/MyDrive/aurune-stemnet-v4-ultra-output")
OUT_DIR.mkdir(parents=True, exist_ok=True)
vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
# 针对 Blackwell 96GB / H100 80GB / A100 40GB 自动匹配最优零 OOM 大 Batch
if vram_gb >= 88:
    batch_sz, chunk_sec = 28, 8.0
elif vram_gb >= 72:
    batch_sz, chunk_sec = 22, 8.0
elif vram_gb >= 38:
    batch_sz, chunk_sec = 12, 6.0
else:
    batch_sz, chunk_sec = 6, 6.0

cmd = [
    sys.executable, "-u", "/content/aurune_stem_v4/train_stemnet_v4_ultra.py",
    "--data-dir", "/content/musdb18hq",
    "--out-dir", str(OUT_DIR),
    "--epochs", "450",
    "--batch-size", str(batch_sz),
    "--chunk-sec", str(chunk_sec),
    "--samples-per-epoch", "6400",
    "--dim", "112",
    "--layers", "6",
    "--eval-every", "5",
]
print(f"🚀 VRAM={vram_gb:.1f}GB -> batch={batch_sz}, chunk={chunk_sec}s\\n▶️ {' '.join(cmd)}", flush=True)
proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
assert proc.stdout is not None
for line in proc.stdout:
    print(line, end="", flush=True)
ret = proc.wait()
assert ret == 0, f"训练异常退出 code={ret}"

# 用你云盘里的真实无损歌曲生成 4 轨分离试听 WAV！
if USER_SONG_DIR is not None:
    sys.path.insert(0, "/content/aurune_stem_v4")
    import train_stemnet_v4_ultra as m4
    best_pt = OUT_DIR / "stemnet_v4_ultra_best.pt"
    st = torch.load(str(best_pt), map_location="cuda", weights_only=False)
    net = m4.AuruneStemNetV4Ultra(dim=st["dim"], num_layers=st["layers"]).cuda()
    net.load_state_dict(st["ema"])
    flacs = sorted(p for p in USER_SONG_DIR.rglob("*") if p.suffix.lower() in {".flac", ".wav", ".mp3"})
    picks = [flacs[0], flacs[len(flacs)//2], flacs[-1]] if len(flacs) >= 3 else flacs[:2]
    for i, s in enumerate(picks, 1):
        m4.render_demo_wavs(net, s, OUT_DIR / f"audition_v4_song_{i}", torch.device("cuda"), max_sec=24.0)
print("🎉 AuruneStemNet-v4 Ultra 全部完成！输出目录:", OUT_DIR)
"""),
        AUTO_UNASSIGN_CELL,
    ])
    out = src_dir / "Aurune_StemNet_v4_Ultra_Colab_Blackwell.ipynb"
    out.write_text(json.dumps(nb, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return out


def build_ddc_v4_notebook() -> Path:
    src_dir = REPO / "tools" / "aurune-ddc-trainer"
    nb = _make_nb([
        _md("""
# AuruneDDC-v4 Pro — 6 设备「温润零刺耳」512-Tap 最小相位 FIR 重训（Blackwell 96GB / H100 80GB）

- 在 DDC-v3 基础上新增 **2.4–5.5 kHz 听觉疲劳带增益封顶 (`<= +1.1 dB`) + >5.5 kHz 高频增益封顶 (`<= +1.5 dB`) + 3.2× 强化耳道齿音保护**；
- 彻底消除旧版入耳耳机 `+3.2 dB @ 10.5kHz` 和桌面音箱 `+2.4 dB @ 1.9kHz / +2.0 dB @ 6.5kHz` 带来的偏亮刺耳感；
- 满血跑完 **120 Epochs**，自动导出 `aurune-ddc-v3-profiles.ts`（可直接无缝替换进工程）并自动释放 GPU 停止计费！
        """),
        MOUNT_AND_ENV_CELL,
        _pack_files_cell({
            "train_ddc_v3.py": src_dir / "train_ddc_v3.py",
        }, "/content/aurune_ddc_v4"),
        _code("""
# 3. 准备 AutoEq 实测耳机库 + MUSDB18-HQ 无损母带（若当前虚拟机已有则秒复用）
import subprocess
from pathlib import Path

AUTOEQ_DIR = Path("/content/autoeq_repo")
if not (AUTOEQ_DIR / "results").exists():
    print("⬇️ 克隆 AutoEq 5000+ 耳机实测频响数据库...")
    subprocess.run(["git", "clone", "--depth", "1", "https://github.com/jaakkopasanen/AutoEq.git", str(AUTOEQ_DIR)], check=True)
print("✅ AutoEq 就绪:", AUTOEQ_DIR)

MUSDB_DIR = Path("/content/musdb18hq")
if not (MUSDB_DIR / "train").exists():
    MUSDB_DIR.mkdir(parents=True, exist_ok=True)
    zp = MUSDB_DIR / "musdb18hq.zip"
    if not zp.exists() or zp.stat().st_size < 20_000_000_000:
        url = "https://zenodo.org/records/3338373/files/musdb18hq.zip?download=1"
        print("⬇️ 16 线程拉取 MUSDB18-HQ 无损母带库 (~22.7 GB)...")
        subprocess.run(["aria2c", "-x", "16", "-s", "16", "-k", "2M", "--continue=true", "--summary-interval=15",
                        "--console-log-level=warn", "-d", str(MUSDB_DIR), "-o", "musdb18hq.zip", url], check=True)
    print("📦 解压 MUSDB18-HQ...")
    subprocess.run(["unzip", "-q", "-o", str(zp), "-d", str(MUSDB_DIR)], check=True)
print("✅ MUSDB18-HQ 就绪:", len(list((MUSDB_DIR / "train").glob("*"))), "首训练无损曲")
"""),
        _code("""
# 4. 启动 Blackwell 96GB / H100 80GB 满血 120 Epoch DDC-v4 温润防刺耳 6 设备联合重训
import subprocess, sys, torch
from pathlib import Path

OUT_DIR = Path("/content/drive/MyDrive/aurune-ddc-v4-warm-output")
OUT_DIR.mkdir(parents=True, exist_ok=True)
vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
batch_sz = 32 if vram_gb >= 70 else (20 if vram_gb >= 35 else 10)

cmd = [
    sys.executable, "-u", "/content/aurune_ddc_v4/train_ddc_v3.py",
    "--musdb-dir", "/content/musdb18hq",
    "--autoeq-dir", "/content/autoeq_repo",
    "--out-dir", str(OUT_DIR),
    "--epochs", "120",
    "--batches-per-epoch", "40",
    "--batch-size", str(batch_sz),
]
if USER_SONG_DIR is not None:
    cmd += ["--extra-songs-dir", str(USER_SONG_DIR)]
    flacs = sorted(p for p in USER_SONG_DIR.rglob("*") if p.suffix.lower() in {".flac", ".wav", ".mp3"})
    if flacs:
        cmd += ["--demo-song", str(flacs[0])]

print("▶️ 执行命令:", " ".join(cmd), flush=True)
proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
assert proc.stdout is not None
for line in proc.stdout:
    print(line, end="", flush=True)
ret = proc.wait()
assert ret == 0, f"训练异常退出 code={ret}"
print("🎉 AuruneDDC-v4 Pro 温润版全部完成！输出目录:", OUT_DIR)
"""),
        AUTO_UNASSIGN_CELL,
    ])
    out = src_dir / "Aurune_DDC_v4_Pro_Colab_Blackwell.ipynb"
    out.write_text(json.dumps(nb, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return out


if __name__ == "__main__":
    p1 = build_aae4_notebook()
    p2 = build_stemnet_v4_notebook()
    p3 = build_ddc_v4_notebook()
    for p in (p1, p2, p3):
        print(f"[OK] Built Colab Notebook: {p} ({p.stat().st_size / 1024:.1f} KB)")
