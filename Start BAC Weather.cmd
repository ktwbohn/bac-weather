@echo off
rem Double-click to start BAC Weather and open it in your browser.
start "" http://localhost:8766/
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
