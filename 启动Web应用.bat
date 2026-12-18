@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo   协作空间 CoSpace - 正在启动
echo ============================================
echo.
echo 启动后端服务（端口 3000）...
start "CoSpace后端" cmd /k "cd /d "%~dp0web-deploy" && node server.js"
timeout /t 2 >nul
echo.
echo 正在打开浏览器 http://localhost:3000 ...
start http://localhost:3000
echo.
echo 已启动。账号 memberA / memberB，密码 123456
echo 关闭「CoSpace后端」窗口即可停止服务。
echo.
pause
