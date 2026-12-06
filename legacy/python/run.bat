@echo off
rem Robocopy GUI launcher - ASCII only, CRLF
set "PY=D:\ProgramData\anaconda3\python.exe"
if not exist "%PY%" set "PY=python"
"%PY%" -X utf8 "%~dp0robocopy_gui.py" %*
