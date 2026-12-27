#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# Ensure Homebrew Python 3 is discoverable on Apple Silicon & Intel macOS
export PATH="/opt/homebrew/bin:/usr/local/bin:${PATH:-/usr/bin:/bin}"

if ! command -v python3 >/dev/null 2>&1; then
  echo "[错误] 未检测到 python3，请先安装 Python 3.10+（推荐 Python 3.12；macOS 可运行 brew install python@3.12）"
  exit 1
fi

PY_BIN="python3"
if ! "$PY_BIN" -c "import sys; assert sys.version_info >= (3, 10)" >/dev/null 2>&1; then
  echo "[错误] 当前 python3 版本过低，musicdl 2.14.2 需要 Python 3.10+（推荐 Python 3.12）"
  exit 1
fi
if ! "$PY_BIN" -c "import musicdl" >/dev/null 2>&1; then
  # Use an isolated local venv first (cleanly satisfies macOS Homebrew Python 3.12+ PEP 668 without touching system Python)
  if [ ! -x "./.venv/bin/python3" ]; then
    echo "[提示] 正在创建隔离 Python 虚拟环境 (.venv)..."
    if "$PY_BIN" -m venv ./.venv >/dev/null 2>&1; then
      PY_BIN="./.venv/bin/python3"
    fi
  else
    PY_BIN="./.venv/bin/python3"
  fi

  if ! "$PY_BIN" -c "import musicdl" >/dev/null 2>&1; then
    echo "[提示] 尚未安装 CharlesPikachu/musicdl，正在隔离目录安装..."
    if [ "$PY_BIN" = "./.venv/bin/python3" ]; then
      "$PY_BIN" -m pip install -U musicdl
    else
      mkdir -p ./_deps
      if ! "$PY_BIN" -m pip install --target ./_deps -U musicdl; then
        "$PY_BIN" -m pip install --break-system-packages --target ./_deps -U musicdl
      fi
      export PYTHONPATH="$(pwd)/_deps${PYTHONPATH:+:$PYTHONPATH}"
    fi
  fi
fi

echo "[Aurune x Musicdl] 启动本机回环音源桥接服务 (http://127.0.0.1:28419)..."
exec "$PY_BIN" musicdl_bridge.py --port 28419
