@echo off
rem Planner launcher: starts the local server in this window and opens the page.
rem Keep this window open while you use the page. Close it (or press Ctrl+C) to stop the server.
rem "Start Planner.cmd" /noopen starts the server without opening the page.
title Planner server
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 18 or newer from https://nodejs.org and start this file again.
  pause
  exit /b 1
)
if /i not "%~1"=="/noopen" start "" http://localhost:8780
node server.mjs
pause
