@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动本地服务器 http://127.0.0.1:8787/
echo 浏览器打开后请勿关闭本窗口。按 Ctrl+C 可停止。
start "" "http://127.0.0.1:8787/index.html"
python -I -m http.server 8787 --bind 127.0.0.1 --directory "%~dp0航司企划"
