@echo off
setlocal EnableExtensions
chcp 65001 >nul
title Steam Library - локальный сайт
cd /d "%~dp0"

echo.
echo   Steam Library - локальный сайт
echo   ==========================================
echo.

rem --- 1. Проверяем Node.js ---
where node >nul 2>nul
if errorlevel 1 (
  echo   [ОШИБКА] Node.js не найден.
  echo.
  echo   Установите Node.js LTS ^(18 или новее^) с https://nodejs.org
  echo   После установки закройте это окно и запустите start.bat снова.
  echo.
  pause
  exit /b 1
)

if not exist "package.json" (
  echo   [ОШИБКА] Файл package.json не найден.
  echo   Запускайте start.bat из папки проекта.
  echo.
  pause
  exit /b 1
)

rem --- 2. Проверяем .env и Steam API Key ---
node "scripts\check-env.js"
if errorlevel 1 (
  echo   Сейчас откроется файл .env в Блокноте.
  echo   Вставьте ключ в строку STEAM_API_KEY=... и сохраните файл.
  echo.
  start "" notepad ".env"
  pause
  exit /b 1
)

rem --- 3. Устанавливаем зависимости при первом запуске ---
if not exist "node_modules\express" (
  echo.
  echo   Первый запуск: установка зависимостей ^(нужен интернет, ~1 минута^)...
  echo.
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo   [ОШИБКА] Не удалось установить зависимости.
    echo   Проверьте подключение к интернету и запустите start.bat снова.
    echo.
    pause
    exit /b 1
  )
)

rem --- 4. Запускаем локальный сервер (frontend + backend одним процессом) ---
echo.
echo   Запускаю сервер. Браузер откроется автоматически.
echo   Адрес сайта появится ниже ^(по умолчанию http://127.0.0.1:3000^).
echo   Остановить: Ctrl+C или закрыть это окно.
echo.

call npm start

echo.
echo   Сервер остановлен.
pause
