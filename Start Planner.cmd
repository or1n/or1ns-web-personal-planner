@echo off
title Planner
rem Planner lives in the Personal suite (port 8780): start the suite; it opens the page once it answers.
set "PAGE=planner"
if /i "%~1"=="/noopen" set "PAGE=/noopen"
call "%~dp0..\..\personal\tray\Start Personal.cmd" %PAGE%
