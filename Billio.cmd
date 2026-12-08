@echo off
rem Billio: double-click to start. The first run installs what the program needs (a few minutes).
rem Every start checks for a new version and updates the program files; data is never touched.
rem This file is plain ASCII on purpose: cmd.exe misreads UTF-8 text in batch files. Georgian
rem messages are printed by node (scripts/say.mjs), which shows them correctly.
rem Some computers do not let Node or npm start cmd.exe, so nothing here depends on that:
rem libraries are installed without their install scripts (setup.mjs prepares Prisma with node
rem itself) and the app is started with node directly, not with "npm run".
rem pushd (not cd): it also works when the folder is on a network share.
pushd "%~dp0"
title Billio

rem Started from inside the zip (Explorer extracts only this file to a temporary folder).
if not exist "scripts\dev.mjs" goto :not_extracted

rem An update brought a new version of this file: switch to it and start again. If the switch fails
rem (file locked), drop the new copy and go on with this one instead of trying again and again.
if exist "Billio.cmd.new" move /y "Billio.cmd.new" "Billio.cmd" >nul && ( start "" "%~f0" & exit /b )
if exist "Billio.cmd.new" del "Billio.cmd.new" >nul 2>nul

where node >nul 2>nul
if errorlevel 1 goto :no_node

rem npm writes node_modules\.package-lock.json only when an install finishes, and an update leaves
rem .cache\update-pending until its libraries are installed: either way the install is done again.
if not exist "node_modules\.package-lock.json" goto :install
if exist ".cache\update-pending" goto :install
goto :installed
:install
node scripts\say.mjs install
call npm install --ignore-scripts --no-audit
if errorlevel 1 goto :install_failed
if exist ".cache\update-pending" del ".cache\update-pending" >nul 2>nul
:installed

node scripts\say.mjs update
node scripts\update.mjs
if errorlevel 11 goto :update_half_done
if not errorlevel 10 goto :start
node scripts\say.mjs reinstall
call npm install --ignore-scripts --no-audit
if errorlevel 1 goto :install_failed
if exist ".cache\update-pending" del ".cache\update-pending" >nul 2>nul

:start
node scripts\say.mjs start
set BILLIO_OPEN_BROWSER=1
node scripts\dev.mjs
pause
popd
exit /b 0

:not_extracted
echo.
echo  Billio is inside the zip file. Extract it first (right-click the zip, "Extract All"),
echo  then open the extracted folder and double-click Billio.cmd there.
echo.
pause
exit /b 1

:no_node
echo.
echo  Node.js was not found. Install Node.js (LTS) from https://nodejs.org
echo  and then run Billio.cmd again.
echo.
start "" https://nodejs.org
pause
exit /b 1

:update_half_done
rem update.mjs has explained in Georgian; a mix of old and new files must not be started.
pause
popd
exit /b 1

:install_failed
node scripts\say.mjs failed
pause
popd
exit /b 1
