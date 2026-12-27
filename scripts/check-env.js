#!/usr/bin/env node
/**
 * Проверка локальной конфигурации перед запуском.
 * Используется в start.bat и start.sh.
 *
 * Код выхода:
 *   0 — ключ на месте, можно запускать сервер
 *   1 — нужна настройка .env (скрипт сам печатает инструкцию)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(rootDir, '.env');
const envExamplePath = path.join(rootDir, '.env.example');

const line = '─'.repeat(58);

function printKeyHelp() {
  console.log('');
  console.log(line);
  console.log('  НУЖЕН STEAM API KEY');
  console.log(line);
  console.log('  1. Откройте https://steamcommunity.com/dev/apikey');
  console.log('     (войдите в Steam, в поле Domain Name укажите: localhost)');
  console.log('  2. Скопируйте полученный ключ.');
  console.log(`  3. Откройте файл: ${envPath}`);
  console.log('     и укажите строку:  STEAM_API_KEY=ВАШ_КЛЮЧ');
  console.log('  4. Сохраните файл и запустите start.bat (Windows) или start.sh (macOS/Linux) снова.');
  console.log(line);
  console.log('');
}

function readKey(text) {
  // Только пробелы и табы: перевод строки не должен «перепрыгивать» в следующую строку.
  const match = text.match(/^[ \t]*STEAM_API_KEY[ \t]*=[ \t]*(.*)$/m);
  if (!match) return '';
  return match[1].trim().replace(/^["']|["']$/g, '');
}

// Создаём .env из шаблона при первом запуске.
if (!fs.existsSync(envPath)) {
  if (fs.existsSync(envExamplePath)) {
    fs.copyFileSync(envExamplePath, envPath);
    console.log('  Создан файл .env на основе .env.example');
  } else {
    console.log('  Не найден файл .env (и .env.example).');
    printKeyHelp();
    process.exit(1);
  }
}

const envText = fs.readFileSync(envPath, 'utf8');
const apiKey = readKey(envText);

if (!apiKey || apiKey === 'ВАШ_КЛЮЧ' || apiKey === 'your_api_key_here') {
  printKeyHelp();
  process.exit(1);
}

console.log('  Конфигурация в порядке: Steam API Key найден в .env');
process.exit(0);
