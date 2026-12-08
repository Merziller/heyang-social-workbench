@echo off
setlocal
cd /d "%~dp0"
title Heyang Social CLI Workbench v1.0.0
set "NODE_EXE=%~dp0runtime\node\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"
echo ================================================================
echo  Heyang Social CLI Workbench v1.0.0 (MIT)
echo  Web UI ^& API : http://127.0.0.1:43130
echo  MCP HTTP     : http://127.0.0.1:43131/mcp
echo  Safety Lock  : social_draft_only / draft_only
echo ================================================================
"%NODE_EXE%" "%~dp0bin\heyang-social-cli.mjs" --open %*
if errorlevel 1 pause
endlocal
