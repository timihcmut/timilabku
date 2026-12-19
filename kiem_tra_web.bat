@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Kiem tra tu dong Web Hoc Tap

echo ==================================================
echo   KIEM TRA DU LIEU, CAU HINH ^& GIAO DIEN WEB
echo ==================================================
echo.

set "PY_CMD="
python -c "import sys" >nul 2>&1
if %errorlevel%==0 (
  set "PY_CMD=python"
) else (
  py -3 -c "import sys" >nul 2>&1
  if %errorlevel%==0 (
    set "PY_CMD=py -3"
  ) else if exist "%LocalAppData%\Programs\Python\Python313\python.exe" (
    set "PY_CMD="%LocalAppData%\Programs\Python\Python313\python.exe""
  )
)

if "%PY_CMD%"=="" (
  echo [LOI] Khong tim thay Python 3 tren may.
  pause
  exit /b 1
)

%PY_CMD% "scripts\check_web.py" %*
set "EXIT_CODE=%errorlevel%"

echo.
if %EXIT_CODE%==0 (
  echo [HOAN TAT] Tat ca kiem tra deu DAT.
) else (
  echo [CANH BAO] Co muc kiem tra THAT BAI. Hay xem chi tiet o tren.
)
echo.
pause
exit /b %EXIT_CODE%
