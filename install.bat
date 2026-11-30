@echo off
:: ============================================================
::  AutoCaptionID — Windows Installer
::  Menyalin extension ke folder CEP Adobe & mengaktifkan debug mode
:: ============================================================

setlocal enabledelayedexpansion

echo.
echo  ============================================
echo   AutoCaptionID — Installer
echo  ============================================
echo.

:: ── Cek hak admin ──
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo  [ERROR] Installer harus dijalankan sebagai Administrator.
    echo          Klik kanan ^> Run as administrator
    echo.
    pause
    exit /b 1
)

:: ── Tentukan path ──
set "SOURCE=%~dp0"
set "TARGET=C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\AutoCaptionID"

echo  [1/3] Menyalin file extension...
echo        Dari : %SOURCE%
echo        Ke   : %TARGET%
echo.

:: Buat folder target jika belum ada
if not exist "%TARGET%" mkdir "%TARGET%"

:: Salin semua file (kecuali .git, node_modules, test files, installer)
xcopy "%SOURCE%CSXS" "%TARGET%\CSXS" /E /I /Y /Q >nul
xcopy "%SOURCE%client" "%TARGET%\client" /E /I /Y /Q >nul
xcopy "%SOURCE%host" "%TARGET%\host" /E /I /Y /Q >nul
xcopy "%SOURCE%presets" "%TARGET%\presets" /E /I /Y /Q >nul
copy "%SOURCE%.debug" "%TARGET%\.debug" /Y >nul 2>&1

echo  [OK] File berhasil disalin.
echo.

:: ── Aktifkan CEP debug mode ──
echo  [2/3] Mengaktifkan CEP debug mode...
REG ADD "HKEY_CURRENT_USER\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
REG ADD "HKEY_CURRENT_USER\Software\Adobe\CSXS.12" /v PlayerDebugMode /t REG_SZ /d 1 /f >nul 2>&1
echo  [OK] CEP debug mode aktif (CSXS.11 & CSXS.12).
echo.

:: ── Verifikasi ──
echo  [3/3] Verifikasi instalasi...
if exist "%TARGET%\CSXS\manifest.xml" (
    echo  [OK] manifest.xml ditemukan.
) else (
    echo  [WARNING] manifest.xml tidak ditemukan!
)
if exist "%TARGET%\client\index.html" (
    echo  [OK] client/index.html ditemukan.
) else (
    echo  [WARNING] client/index.html tidak ditemukan!
)
if exist "%TARGET%\host\index.jsx" (
    echo  [OK] host/index.jsx ditemukan.
) else (
    echo  [WARNING] host/index.jsx tidak ditemukan!
)

echo.
echo  ============================================
echo   Instalasi selesai!
echo  ============================================
echo.
echo  Langkah selanjutnya:
echo    1. Restart Adobe Premiere Pro
echo    2. Buka Window ^> Extensions ^> Auto Caption ID
echo    3. Masukkan API Key dan mulai generate caption!
echo.
echo  Debug panel: http://localhost:8088
echo.

pause
