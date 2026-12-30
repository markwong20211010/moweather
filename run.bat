@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title Macau Weather PWA - port 8100

REM ---------- 0. Find Python ----------
set "PY="
where py >nul 2>nul && set "PY=py"
if not defined PY (
  where python >nul 2>nul && set "PY=python"
)
if not defined PY (
  echo [ERROR] Python not found. Install it and add to PATH.
  pause & exit /b 1
)
echo Using Python: %PY%

if not exist auth.json (
  echo [ERROR] auth.json missing. Run "%PY% generate_auth.py" to set a password first.
  pause & exit /b 1
)

REM ---------- 1. Fetch latest data ----------
echo.
echo [1/3] Fetching DSMG live weather + station locations + radar + forecast...
%PY% fetch_data.py
if errorlevel 1 (
  echo [WARN] fetch_data.py failed, reusing existing data.json
)

REM ---------- 2. Free port 8100 ----------
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8100 " ^| findstr LISTENING') do (
  echo Closing old process PID=%%a
  taskkill /f /pid %%a >nul 2>nul
)

REM ---------- 3. Start server ----------
echo.
echo [2/3] Starting local server on http://localhost:8100/ ...
start "WeatherServer" /min cmd /c "%PY% weather_server.py"
timeout /t 2 /nobreak >nul

REM ---------- 4. Open browser ----------
echo [3/3] Opening browser...
start "" "http://localhost:8100/"

echo.
echo ============================================================
echo   Server ready: http://localhost:8100/
echo   - Click the "Install" icon in the address bar (PWA)
echo   - Press any key to stop the server and exit
echo ============================================================
pause >nul

REM ---------- 5. Stop server ----------
echo Stopping server...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8100 " ^| findstr LISTENING') do (
  taskkill /f /pid %%a >nul 2>nul
)
endlocal