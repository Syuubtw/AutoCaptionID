@echo off
:: ============================================================
::  AutoCaptionID — Windows Uninstaller
::  Menghapus extension dari folder CEP Adobe
:: ============================================================

setlocal

echo.
echo  ============================================
echo   AutoCaptionID — Uninstaller
echo  ============================================
echo.

:: ── Cek hak admin ──
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo  [ERROR] Uninstaller harus dijalankan sebagai Administrator.
    echo          Klik kanan ^> Run as administrator
    echo.
    pause
    exit /b 1
)

set "TARGET=C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\AutoCaptionID"

:: ── Konfirmasi ──
echo  Folder yang akan dihapus:
echo    %TARGET%
echo.
set /p CONFIRM="  Yakin ingin menghapus AutoCaptionID? (Y/N): "
if /i not "%CONFIRM%"=="Y" (
    echo  Dibatalkan.
    pause
    exit /b 0
)

echo.
echo  [1/2] Menghapus folder extension...
if exist "%TARGET%" (
    rmdir /s /q "%TARGET%"
    echo  [OK] Folder berhasil dihapus.
) else (
    echo  [INFO] Folder tidak ditemukan (sudah dihapus?).
)

:: ── Bersihkan temp files ──
echo  [2/2] Membersihkan file sementara...
del /q "%TEMP%\autocaption_*" >nul 2>&1
echo  [OK] File temp dibersihkan.

echo.
echo  ============================================
echo   Uninstall selesai!
echo  ============================================
echo.
echo  Restart Premiere Pro agar perubahan berlaku.
echo.

pause
