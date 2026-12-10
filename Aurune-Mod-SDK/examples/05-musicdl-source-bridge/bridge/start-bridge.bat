@echo off
setlocal
cd /d "%~dp0"

echo [Aurune x Musicdl] Checking Python 3 environment...
python --version >nul 2>&1
if errorlevel 1 goto :no_python

python -c "import musicdl" >nul 2>&1
if errorlevel 1 goto :install_musicdl
goto :start_bridge

:install_musicdl
echo [Aurune x Musicdl] musicdl not found. Installing CharlesPikachu/musicdl via pip...
python -m pip install -U musicdl
if errorlevel 1 goto :install_failed

:start_bridge
echo [Aurune x Musicdl] Starting loopback bridge on http://127.0.0.1:28419 ...
python musicdl_bridge.py --port 28419
pause
exit /b 0

:no_python
echo [ERROR] Python 3 not found in PATH. Please install Python 3.9+ and check "Add to PATH".
pause
exit /b 1

:install_failed
echo [ERROR] Failed to install musicdl. Please run manually:
echo         python -m pip install -U musicdl
pause
exit /b 1
