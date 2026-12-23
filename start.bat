@echo off
cd /d "%~dp0"
if not exist node_modules\sherpa-onnx-node call npm install
node server.js
pause
