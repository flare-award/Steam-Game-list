import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';

import { createApp } from './app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;
// По умолчанию сервер слушает только этот компьютер.
const HOST = (process.env.HOST || '127.0.0.1').trim();

const app = createApp();

const server = app.listen(PORT, HOST, () => {
  const url = `http://127.0.0.1:${PORT}`;

  console.log('');
  console.log('  Steam Library — локальный сайт запущен');
  console.log(`  Адрес:  ${url}`);
  console.log(`  Ключ:   ${process.env.STEAM_API_KEY?.trim() ? 'Steam API Key найден' : 'НЕ НАЙДЕН — добавьте STEAM_API_KEY в .env'}`);
  console.log('  Остановить: Ctrl + C');
  console.log('');

  if (process.env.NO_OPEN === '1') return;

  // Автоматически открываем браузер при запуске (можно отключить NO_OPEN=1).
  const openCommand = process.platform === 'win32'
    ? `start "" "${url}"`
    : process.platform === 'darwin'
      ? `open "${url}"`
      : `xdg-open "${url}"`;

  exec(openCommand, () => {
    /* Если браузер открыть не удалось — не страшно, адрес напечатан выше. */
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\n  Порт ${PORT} уже занят.\n  Закройте другой экземпляр приложения или измените PORT в файле .env.\n`);
    process.exit(1);
  }
  console.error('[server] не удалось запустить сервер:', error);
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log('\n  Сервер остановлен.');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
