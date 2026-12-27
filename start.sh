#!/usr/bin/env bash
# Запуск локального сайта на macOS и Linux (аналог start.bat для Windows).
set -euo pipefail

cd "$(dirname "$0")"

echo
echo "  Steam Library — локальный сайт"
echo "  =========================================="
echo

if ! command -v node >/dev/null 2>&1; then
  echo "  [ОШИБКА] Node.js не найден. Установите Node.js 18+ с https://nodejs.org"
  exit 1
fi

if [ ! -f package.json ]; then
  echo "  [ОШИБКА] package.json не найден. Запускайте скрипт из папки проекта."
  exit 1
fi

if ! node scripts/check-env.js; then
  echo "  Откройте файл .env и укажите STEAM_API_KEY=ваш_ключ, затем запустите снова."
  exit 1
fi

if [ ! -d node_modules/express ]; then
  echo
  echo "  Первый запуск: установка зависимостей..."
  echo
  npm install --no-audit --no-fund
fi

echo
echo "  Запускаю сервер — адрес сайта появится ниже (по умолчанию http://127.0.0.1:3000)."
echo "  Остановить: Ctrl+C"
echo

exec npm start
