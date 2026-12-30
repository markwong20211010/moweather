@echo off
setlocal

set "TASK_NAME=MacauWeatherDataUpdate"
set "TASK_RUNNER=%~dp0fetch_data_task.bat"

if /i "%~1"=="/remove" goto remove_task
if not exist "%TASK_RUNNER%" (
  echo [ERROR] Missing task runner: "%TASK_RUNNER%"
  exit /b 1
)

set "TASK_ACTION=%ComSpec% /d /c call %TASK_RUNNER%"
schtasks /Create /F /SC HOURLY /MO 2 /TN "%TASK_NAME%" /TR "%TASK_ACTION%" /IT /RL LIMITED
if errorlevel 1 (
  echo [ERROR] Could not create the scheduled task.
  exit /b 1
)

echo Scheduled task "%TASK_NAME%" will run every 2 hours while you are logged in.
echo To remove it, run: setup_schedule.bat /remove
exit /b 0

:remove_task
schtasks /Delete /F /TN "%TASK_NAME%"
if errorlevel 1 (
  echo [ERROR] Could not remove the scheduled task.
  exit /b 1
)
echo Scheduled task "%TASK_NAME%" removed.
exit /b 0
