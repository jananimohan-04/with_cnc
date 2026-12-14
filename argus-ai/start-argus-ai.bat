@echo off
title Argus AI
cd /d "%~dp0"
set PYTHONUTF8=1
if not exist ".venv\Scripts\python.exe" (
  echo First start: setting up. This downloads about 2 GB once.
  py -3.11 -m venv .venv || python -m venv .venv || goto failed
  .venv\Scripts\python -m pip install -q --disable-pip-version-check -r requirements.txt || goto failed
)
if not exist "models\text\name.txt" ( .venv\Scripts\python download_models.py || goto failed )
.venv\Scripts\python main.py
pause
exit /b
:failed
echo.
echo The setup did not finish. Check the internet connection and that Python 3.11 is installed, then start this file again.
pause
