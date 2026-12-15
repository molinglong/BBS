@echo off
cd /d "%~dp0"
if not exist logs mkdir logs
node scripts\pull-offsite-backup.mjs >> logs\pull-offsite.log 2>&1
