@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || goto directory_error
where node >nul 2>&1 || goto runtime_error
where npm >nul 2>&1 || goto runtime_error
if not exist "node_modules\electron\package.json" goto dependencies_error

rem Let Electron's public CLI validate its version and cached binary.
rem --no prevents npm from installing another package when the local CLI is missing.
echo Preparing Electron binary...
call npm exec --no -- install-electron
if errorlevel 1 goto command_error

rem npm start builds current source and uses the entry declared in package.json.
echo Building and starting KimPet...
call npm start
if errorlevel 1 goto command_error
exit /b 0

:command_error
set "KIMPET_EXIT_CODE=%errorlevel%"
echo.
echo KimPet: Build, Electron installation, or startup failed. See the error above.
goto failed

:directory_error
set "KIMPET_EXIT_CODE=1"
echo KimPet: Cannot open the project directory.
goto failed

:runtime_error
set "KIMPET_EXIT_CODE=1"
echo KimPet: Node.js or npm is missing. Install Node.js 22.12 or later, then reopen this launcher.
goto failed

:dependencies_error
set "KIMPET_EXIT_CODE=1"
echo KimPet: Dependencies are missing. Run npm ci in this project directory, then reopen this launcher.

:failed
if not defined CI pause
exit /b %KIMPET_EXIT_CODE%
