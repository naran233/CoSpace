@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   协作空间 CoSpace - 守护模式启动（P0）
echo ============================================
echo.
echo 后端异常退出会自动重启；日志：web-deploy\data\guardian.log
echo 停止：在本窗口按 Ctrl+C
echo.
cd /d "%~dp0web-deploy"
node scripts\guardian.js
pause
