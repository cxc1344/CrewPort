@echo off
cd /d "%~dp0"
node -e "const [a,b]=process.versions.node.split('.').map(Number); if (a<24||(a===24&&b<9)) process.exit(1)" || (echo Install current Node.js 24 LTS minimum 24.9 first & pause & exit /b 1)
node deps.mjs
if not errorlevel 1 goto installed
call npm ci --ignore-scripts --no-audit --no-fund || (pause & exit /b 1)
node deps.mjs ready || (pause & exit /b 1)
:installed
node desktop.mjs
pause
