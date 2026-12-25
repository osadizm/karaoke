@echo off
chcp 65001 >nul
cd /d "%~dp0"
title RongDi Karaoke

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] Node.js not found. Please install Node.js 18+ from https://nodejs.org
  echo         then close this window and run start.bat again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules\express (
  echo Installing dependencies, please wait...
  call npm install
  if errorlevel 1 (
    echo.
    echo [ERROR] npm install failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

set OPEN_BROWSER=1
node server.js
echo.
echo Server stopped. If you see an error above, please send a screenshot of this window.
pause
