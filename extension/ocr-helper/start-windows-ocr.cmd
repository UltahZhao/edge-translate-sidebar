@echo off
title Windows OCR Helper
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0windows-ocr-helper.ps1" %*
if errorlevel 1 pause
