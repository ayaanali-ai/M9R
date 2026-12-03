@echo off
setlocal
title M9R setup
if /i "%~1"=="-Uninstall" goto uninstall
set "packagePath=%~dp0..\m9r-engine-windows-x64.zip"
if exist "%packagePath%" (
  powershell.exe -NoLogo -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0install-m9r.ps1" -PackagePath "%packagePath%" %*
) else (
  powershell.exe -NoLogo -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0install-m9r.ps1" %*
)
goto done
:uninstall
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-m9r.ps1" %*
:done
set "exitCode=%ERRORLEVEL%"
if not "%exitCode%"=="0" (
  echo M9R setup could not finish. Follow the retry steps in the M9R message above.
  pause
)
exit /b %exitCode%
