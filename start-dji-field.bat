@echo off
setlocal
cd /d "%~dp0"
node backend\scripts\startField.js
if errorlevel 1 pause
