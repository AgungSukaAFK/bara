@echo off
chcp 65001 >nul
cd /d "%~dp0"

:: Cek Node.js
where node >nul 2>&1
if errorlevel 1 (
    echo.
    echo [ERROR] Node.js tidak terinstall atau tidak ada di PATH.
    echo Silakan install Node.js dari https://nodejs.org
    echo.
    pause
    exit /b
)

echo ============================================
echo   APLIKASI KUESIONER BUDGET 2027
echo ============================================
echo.
echo Menyalakan server...

:: Jalankan server di jendela terpisah
start "" node server.js

:: Tunggu server siap
timeout /t 4 >nul

:: Buka browser ke halaman kuesioner
start "" "http://localhost:3000/"

echo.
echo ============================================
echo   SERVER SUDAH BERJALAN
echo ============================================
echo   Kuesioner : http://localhost:3000/
echo   Admin     : http://localhost:3000/admin.html
echo ============================================
echo.
echo Jendela hitam ini (server) biarkan TERBUKA.
echo Tutup jendela ini untuk mematikan aplikasi.
echo.
pause
