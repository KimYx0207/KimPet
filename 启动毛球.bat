@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "dist-electron\main.js" (
  echo Building MossPuff...
  call npm run build
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo Installing Electron binary...
  node node_modules\electron\install.js
)
start "" "node_modules\electron\dist\electron.exe" .
