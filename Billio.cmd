@echo off
rem Billio: double-click to start. The first run installs what the program needs (a few minutes).
rem Every start checks for a new version and updates the program files; data is never touched.
chcp 65001 >nul
cd /d "%~dp0"
title Billio

rem An update brought a new version of this file: switch to it and start again (one line on purpose).
if exist "Billio.cmd.new" ( move /y "Billio.cmd.new" "Billio.cmd" >nul & start "" "%~f0" & exit /b )

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js ვერ მოიძებნა. ჯერ დააყენე Node.js ^(LTS^), მერე ისევ გაუშვი Billio.cmd.
  echo  Node.js was not found. Install Node.js ^(LTS^), then run Billio.cmd again.
  echo.
  start "" https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo.
  echo  პირველი გაშვება: საჭირო ფაილების დაყენება, რამდენიმე წუთი...
  echo  First run: installing, this takes a few minutes...
  echo.
  call npm install
  if errorlevel 1 goto :install_failed
)

echo.
echo  ახალი ვერსიის შემოწმება... / Checking for updates...
node scripts\update.mjs
if errorlevel 10 (
  echo.
  echo  ახალი ვერსიის ბიბლიოთეკების დაყენება... / Installing the new version...
  call npm install
  if errorlevel 1 goto :install_failed
)

echo.
echo  Billio ეშვება. ბრაუზერი თავისით გაიხსნება: http://127.0.0.1:5173
echo  ამ ფანჯარას ნუ დახურავ, სანამ Billio-თი სარგებლობ. გასაჩერებლად: Ctrl+C
echo.
set BILLIO_OPEN_BROWSER=1
call npm run dev
pause
exit /b 0

:install_failed
echo.
echo  დაყენება ვერ მოხერხდა. შეამოწმე ინტერნეტი და სცადე თავიდან.
echo  Installation failed. Check the internet connection and try again.
pause
exit /b 1
