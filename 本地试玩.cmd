@echo off
node "%~dp0packaging\preview.mjs" --open
if errorlevel 1 pause
