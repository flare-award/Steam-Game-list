import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';

import { ProfileUrlError, parseSteamProfileUrl } from './lib/parse-profile-url.js';
import { normalizeGames } from './lib/normalize-games.js';
import {
  SteamApiError,
  getOwnedGames,
  getPlayerSummary,
  hasApiKey,
  resolveVanityUrl,
} from './lib/steam.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Локальное приложение не должно отвечать чужим устройствам в сети,
 * поэтому по умолчанию принимаются только обращения к loopback-адресам.
 */
function hostGuard(req, res, next) {
  if (process.env.TRUST_ANY_HOST === '1') return next();

  const hostname = String(req.hostname || '').toLowerCase();
  if (LOOPBACK_HOSTS.has(hostname)) return next();

  res.status(403).type('text/plain; charset=utf-8').send(
    'Доступ разрешён только с этого компьютера (http://127.0.0.1).',
  );
}

function sendError(res, error) {
  if (error instanceof ProfileUrlError) {
    return res.status(error.status).json({
      error: { code: error.code, message: error.message, hint: error.hint },
    });
  }

  if (error instanceof SteamApiError) {
    return res.status(error.status).json({
      error: { code: error.code, message: error.message, hint: error.hint },
    });
  }

  console.error('[server] unexpected error:', error);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Внутренняя ошибка локального сервера.',
      hint: 'Посмотрите вывод в окне терминала, где запущено приложение.',
    },
  });
}

/**
 * @returns {import('express').Express}
 */
export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(hostGuard);
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, hasApiKey: hasApiKey() });
  });

  app.get('/api/config', (_req, res) => {
    res.json({ hasApiKey: hasApiKey() });
  });

  app.post('/api/games', async (req, res) => {
    try {
      const profileUrl = req.body?.profileUrl ?? req.body?.url;

      if (typeof profileUrl !== 'string' || !profileUrl.trim()) {
        throw new ProfileUrlError('Вставьте ссылку на Steam-профиль.');
      }

      const parsed = parseSteamProfileUrl(profileUrl);

      const steamId = parsed.kind === 'vanity'
        ? await resolveVanityUrl(parsed.vanity)
        : parsed.steamId;

      const [library, summary] = await Promise.all([
        getOwnedGames(steamId),
        getPlayerSummary(steamId),
      ]);

      const games = normalizeGames(library.games);

      if (games.length === 0) {
        throw new SteamApiError(
          'EMPTY_LIBRARY',
          'Steam вернул библиотеку без названий игр.',
          { status: 404, hint: 'Попробуйте повторить запрос чуть позже.' },
        );
      }

      res.json({
        profile: {
          steamId,
          vanity: parsed.kind === 'vanity' ? parsed.vanity : null,
          personaName: summary?.personaName || null,
          avatar: summary?.avatar || null,
          profileUrl: summary?.profileUrl || (parsed.kind === 'vanity'
            ? `https://steamcommunity.com/id/${parsed.vanity}/`
            : `https://steamcommunity.com/profiles/${steamId}/`),
        },
        total: games.length,
        games,
        names: games.map((game) => game.name),
      });
    } catch (error) {
      sendError(res, error);
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Такого метода API нет.',
        hint: 'Единственный рабочий метод получения списка — POST /api/games.',
      },
    });
  });

  app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: 0 }));

  app.use((_req, res) => {
    res.status(404).sendFile(path.join(PUBLIC_DIR, '404.html'), (error) => {
      if (error) res.status(404).type('text/plain; charset=utf-8').send('Страница не найдена.');
    });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((error, _req, res, _next) => {
    if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') {
      return res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: 'Некорректный запрос к локальному серверу.',
          hint: 'Обновите страницу и повторите попытку.',
        },
      });
    }
    return sendError(res, error);
  });

  return app;
}
