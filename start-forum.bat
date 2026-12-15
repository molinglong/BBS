@echo off
cd /d "%~dp0"
title 论坛服务
node scripts\supervisor.mjs
if errorlevel 1 (
  echo.
  echo 服务异常退出，请查看 logs\forum.log
  pause
)
