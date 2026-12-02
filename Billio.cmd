@echo off
rem Billio: double-click to start. The first run installs what the program needs (a few minutes).
rem Every start checks for a new version and updates the program files; data is never touched.
rem This file is plain ASCII on purpose: cmd.exe misreads UTF-8 text in batch files. Georgian
rem messages are printed by node (scripts/say.mjs), which shows them correctly.
rem Some computers do not let Node or npm start cmd.exe, so nothing here depends on that:
rem libraries are installed without their install scripts (setup.mjs prepares Prisma with node
rem itself) and the app is started with node directly, not with "npm run".
cd /d "%~dp0"
title Billio

rem An update brought a new version of this file: switch to it and start again (one line on purpose).
if exist "Billio.cmd.new" ( move /y "Billio.cmd.new" "Billio.cmd" >nul & start "" "%~f0" & exit /b )

where node >nul 2>nul
if errorlevel 1 goto :no_node

rem npm writes node_modules\.package-lock.json only when an install finishes: a cut-off one is redone.
if exist "node_modules\.package-lock.json" goto :installed
node scripts\say.mjs install
call npm install --ignore-scripts --no-audit
if errorlevel 1 goto :install_failed
:installed

node scripts\say.mjs update
node scripts\update.mjs
if not errorlevel 10 goto :start
node scripts\say.mjs reinstall
call npm install --ignore-scripts --no-audit
if errorlevel 1 goto :install_failed

:start
node scripts\say.mjs start
set BILLIO_OPEN_BROWSER=1
node scripts\dev.mjs
pause
exit /b 0

:no_node
echo.
echo  Node.js was not found. Install Node.js (LTS) from https://nodejs.org
echo  and then run Billio.cmd again.
echo.
start "" https://nodejs.org
pause
exit /b 1

:install_failed
node scripts\say.mjs failed
pause
exit /b 1
