@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-ocr-autostart.ps1" -Target rapidocr
if errorlevel 1 pause
