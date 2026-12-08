@echo off
setlocal
cd /d "%~dp0"
title Heyang Social CLI Workbench - Env Bootstrap
set "NODE_EXE=%~dp0runtime\node\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"
echo Checking Node.js runtime and 7 platform CLIs...
"%NODE_EXE%" "%~dp0scripts\bootstrap-deps.mjs" --check %*
echo.
echo Tip: Run "node scripts/bootstrap-deps.mjs --install --dry-run" to preview optional CLI installs.
pause
endlocal
