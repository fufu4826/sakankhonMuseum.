@echo off
setlocal
title Hotspot Local Server

cd /d "%~dp0"

echo ==========================================
echo   Hotspot Local Server
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js not found.
    echo Install Node.js first: https://nodejs.org/
    echo.
    pause
    exit /b 1
)

if not exist "node_modules\express" (
    echo [INFO] Installing dependencies...
    call npm.cmd install
    if errorlevel 1 (
        echo.
        echo [ERROR] Failed to install dependencies.
        pause
        exit /b 1
    )
    echo.
)

echo [INFO] Starting server...
echo [INFO] Admin  : http://localhost:8000/hotspot-admin.html
echo [INFO] Viewer : http://localhost:8000/index.html
echo [INFO] Close this window to stop the server.
echo.

start "" http://localhost:8000/hotspot-admin.html

node code-js\server.js

echo.
echo [INFO] Server stopped.
pause
