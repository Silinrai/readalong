@echo off
rem One sync pass over "Audiobook Sync": pairs EPUBs with audiobooks, syncs them,
rem copies the results to Google Drive, then stops. Closing this window stops it;
rem clicking again resumes where it left off.
title Sync audiobooks
cd /d "%~dp0.."
set "PY=%~dp0..\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=%~dp0..\..\.venv\Scripts\python.exe"
"%PY%" -u -m audiosync
echo.
pause
