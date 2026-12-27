@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul 2>&1
set PYTHONUTF8=1
cd /d "%~dp0"

echo [Aurune x Musicdl] Checking Python 3.10+ environment...

set "PY_CMD="
set "PY_ARGS="

rem 1. Try Windows Python Launcher (py -3.12 / -3.13 / -3.11 / -3.10 / -3.14 / -3)
for %%V in (3.12 3.13 3.11 3.10 3.14 3) do (
  if not defined PY_CMD (
    py -%%V -c "import sys; assert sys.version_info >= (3, 10)" >nul 2>&1
    if not errorlevel 1 (
      set "PY_CMD=py"
      set "PY_ARGS=-%%V"
    )
  )
)

rem 2. Try standard Windows Python install directories (works even if "Add to PATH" was unchecked)
if not defined PY_CMD (
  for %%D in (
    "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python310\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python314\python.exe"
    "%ProgramFiles%\Python313\python.exe"
    "%ProgramFiles%\Python312\python.exe"
    "%ProgramFiles%\Python311\python.exe"
    "%ProgramFiles%\Python310\python.exe"
    "%ProgramFiles%\Python314\python.exe"
    "C:\Python313\python.exe"
    "C:\Python312\python.exe"
    "C:\Python311\python.exe"
    "C:\Python310\python.exe"
  ) do (
    if not defined PY_CMD if exist %%~D (
      %%~D -c "import sys; assert sys.version_info >= (3, 10)" >nul 2>&1
      if not errorlevel 1 (
        set "PY_CMD=%%~D"
      )
    )
  )
)

rem 3. Fallback to python in PATH
if not defined PY_CMD (
  python -c "import sys; assert sys.version_info >= (3, 10)" >nul 2>&1
  if not errorlevel 1 (
    set "PY_CMD=python"
  )
)

if not defined PY_CMD goto :no_python

echo [Aurune x Musicdl] Using: !PY_CMD! !PY_ARGS!
"!PY_CMD!" !PY_ARGS! --version

"!PY_CMD!" !PY_ARGS! -c "import musicdl" >nul 2>&1
if errorlevel 1 goto :install_musicdl
goto :start_bridge

:install_musicdl
echo [Aurune x Musicdl] musicdl not found. Installing CharlesPikachu/musicdl==2.14.2 via pip...
"!PY_CMD!" !PY_ARGS! -m pip install -U musicdl==2.14.2
if errorlevel 1 goto :install_failed

:start_bridge
echo [Aurune x Musicdl] Starting loopback bridge on http://127.0.0.1:28419 ...
"!PY_CMD!" !PY_ARGS! musicdl_bridge.py --port 28419
pause
exit /b 0

:no_python
echo [ERROR] Python 3.10+ not found (musicdl 2.14.2 requires Python 3.10 - 3.14; Python 3.9 is not supported).
echo         Please install Python 3.12 from https://www.python.org/downloads/ and check "Add python.exe to PATH".
pause
exit /b 1

:install_failed
echo [ERROR] Failed to install musicdl==2.14.2. Please check your network and run manually:
echo         "!PY_CMD!" !PY_ARGS! -m pip install -U musicdl==2.14.2
pause
exit /b 1
