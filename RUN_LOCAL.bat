@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Starting FARM MANAGER DZ local server...
where py >nul 2>nul
if %errorlevel%==0 (
  start "Farm Manager Local Server" cmd /k py -3 -m http.server 8000 --directory "%~dp0www"
) else (
  start "Farm Manager Local Server" cmd /k python -m http.server 8000 --directory "%~dp0www"
)
timeout /t 2 /nobreak >nul
start "" http://localhost:8000/
echo Keep the server window open while using the application.
