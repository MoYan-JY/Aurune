@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo [Aurune x Musicdl] 正在检查 Python 与 pymusicdl 环境...
python --version >nul 2>&1
if errorlevel 1 (
  echo [错误] 未检测到 Python 3，请先安装 Python 3.9+ 并勾选 Add to PATH。
  pause
  exit /b 1
)

python -c "import musicdl" >nul 2>&1
if errorlevel 1 (
  echo [提示] 尚未安装 pymusicdl，正在通过 pip 安装（来自 CharlesPikachu/musicdl）...
  python -m pip install -U pymusicdl
  if errorlevel 1 (
    echo [错误] pymusicdl 安装失败，请手动执行: pip install -U pymusicdl
    pause
    exit /b 1
  )
)

echo [Aurune x Musicdl] 启动本机回环音源桥接服务 (http://127.0.0.1:28419)...
python musicdl_bridge.py --port 28419
pause
