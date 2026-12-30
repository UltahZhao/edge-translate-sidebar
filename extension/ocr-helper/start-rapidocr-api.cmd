@echo off
title RapidOCR API (local OCR)
where rapidocr_api >nul 2>nul
if errorlevel 1 (
  echo.
  echo [RapidOCR API] was not found.
  echo Install Python 3.9+ first from https://www.python.org/downloads/
  echo Then open a terminal and run:
  echo     pip install rapidocr_api
  echo After installation, double-click this file again.
  echo.
  pause
  exit /b 1
)
echo Starting RapidOCR API on http://127.0.0.1:9003/ocr ...
echo Keep this window open while using screenshot translation.
echo Press Ctrl+C to stop.
rapidocr_api -ip 127.0.0.1 -p 9003
if errorlevel 1 pause
