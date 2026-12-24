@echo off
setlocal
cd /d "%~dp0"
set "NODEDIR=%ProgramFiles%\nodejs"
if not exist "%NODEDIR%\node.exe" set "NODEDIR=%LOCALAPPDATA%\Programs\nodejs"
set "PATH=%NODEDIR%;%PATH%"
call npm run build
set "RC=%errorlevel%"
if not defined NOPAUSE pause
exit /b %RC%
