@echo off
rem One-time installation of the development dependencies (needs Internet once). Not needed just to run the app.
setlocal
cd /d "%~dp0"
set "NODEDIR=%ProgramFiles%\nodejs"
if not exist "%NODEDIR%\node.exe" set "NODEDIR=%LOCALAPPDATA%\Programs\nodejs"
if not exist "%NODEDIR%\node.exe" (
  echo Please install Node.js LTS from https://nodejs.org and run this again.
  pause
  exit /b 1
)
set "PATH=%NODEDIR%;%PATH%"
call npm ci || goto :fail
where py >nul 2>nul && (
  if not exist ".venv\Scripts\python.exe" py -3 -m venv .venv
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt || echo Optional HDF5 converter not installed.
)
call npm run build || goto :fail
echo Installation finished. Double-click START.bat
pause
exit /b 0
:fail
echo Installation failed, see the messages above.
pause
exit /b 1
