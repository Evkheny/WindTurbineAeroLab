@echo off
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%PATH%"
call npm run installer
if errorlevel 1 (echo INSTALLER BUILD FAILED & pause & exit /b 1)
echo.
echo Installer written to the release folder.
pause
