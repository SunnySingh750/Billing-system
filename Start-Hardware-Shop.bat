@echo off
cd /d "%~dp0"
title Hardware Shop Inventory & Billing System

if not exist "node_modules" (
  echo Installing required packages...
  call npm install
)

if not exist "frontend\dist\index.html" (
  echo Building application...
  call npm run build
)

echo.
echo Starting Hardware Shop System...
echo Opening http://localhost:4000 in your browser...
echo (Keep this window open while using the app. Press Ctrl+C to stop.)
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:4000"
cd backend
node dist-server\index.js
pause
