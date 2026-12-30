@echo off
setlocal
cd /d "%~dp0"

set "LOG_FILE=%~dp0fetch_data.log"
set "PYTHON_EXE="
set "PYTHON_ARGS="

if exist "%~dp0..\.venv\Scripts\python.exe" (
  set "PYTHON_EXE=%~dp0..\.venv\Scripts\python.exe"
) else (
  for /f "delims=" %%P in ('where py 2^>nul') do if not defined PYTHON_EXE set "PYTHON_EXE=%%P"
  if defined PYTHON_EXE set "PYTHON_ARGS=-3"
)

if not defined PYTHON_EXE (
  for /f "delims=" %%P in ('where python 2^>nul') do if not defined PYTHON_EXE set "PYTHON_EXE=%%P"
)

if not defined PYTHON_EXE (
  echo ERROR: Python was not found.>>"%LOG_FILE%"
  exit /b 1
)

echo Fetch started.>>"%LOG_FILE%"
"%PYTHON_EXE%" %PYTHON_ARGS% "%~dp0fetch_data.py" >>"%LOG_FILE%" 2>&1
set "FETCH_RESULT=%ERRORLEVEL%"
echo Fetch finished with exit code %FETCH_RESULT%.>>"%LOG_FILE%"
exit /b %FETCH_RESULT%
