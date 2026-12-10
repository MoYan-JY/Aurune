#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v python3 >/dev/null 2>&1; then
  echo "[错误] 未检测到 python3，请先安装 Python 3.9+"
  exit 1
fi

if ! python3 -c "import musicdl" >/dev/null 2>&1; then
  echo "[提示] 尚未安装 CharlesPikachu/musicdl，正在安装..."
  python3 -m pip install -U musicdl
fi

echo "[Aurune x Musicdl] 启动本机回环音源桥接服务 (http://127.0.0.1:28419)..."
exec python3 musicdl_bridge.py --port 28419
