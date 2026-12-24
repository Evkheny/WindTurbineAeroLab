@echo off
setlocal
cd /d "%~dp0"
if not defined PORT set "PORT=5178"
rem Use the official Node.js install first: some PCs have another node.exe on PATH (e.g. MS HPC Pack)
set "NODE=%ProgramFiles%\nodejs\node.exe"
if not exist "%NODE%" set "NODE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not exist "%NODE%" goto :nonode
if not exist "dist\index.html" call "%~dp0BUILD.bat"
if not defined FFMPEG if exist "%~dp0tools\ffmpeg.exe" set "FFMPEG=%~dp0tools\ffmpeg.exe"
if not defined NOBROWSER start "" /b cmd /c "ping -n 3 127.0.0.1 >nul & start http://localhost:%PORT%"
"%NODE%" server.mjs
if errorlevel 1 (
  echo The server could not start. Is it already running on port %PORT%?
  pause
)
exit /b
:nonode
echo Node.js not found: opening the single-file version ^(everything works except MP4 film export^).
start "" "%~dp0dist\index.html"
pause
