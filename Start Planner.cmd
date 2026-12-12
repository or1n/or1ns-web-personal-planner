@echo off
title Planner
rem Planner lives in the Personal suite (port 8780): open its page, then start the suite.
if /i not "%~1"=="/noopen" start "" http://localhost:8780/planner/
call "%~dp0..\..\personal\tray\Start Personal.cmd" /noopen
