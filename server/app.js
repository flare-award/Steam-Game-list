import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express from 'express';

import { ProfileUrlError, parseSteamProfileUrl } from './lib/parse-profile-url.js';
import { normalizeGames } from './lib/normalize-games.js';
import {
  FamilyError,
  buildFamilyGames,
  decodeWebapiToken,
  getFamilyGroup,
  getSharedLibraryApps,
  normalizeWebapiToken,
} from './lib/family.js';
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

  if (error instanceof SteamApiError || error instanceof FamilyError) {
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

      // Первый запрос — вся библиотека, включая бесплатные игры (F2P).
      // Второй — только игры, на которые у аккаунта есть лицензия.
      // Разница между ними и есть «именно бесплатные» игры: игра, которую
      // когда-то раздавали бесплатно, остаётся в обоих списках и считается платной.
      const settled = (promise) => promise.then(
        (value) => ({ ok: true, value }),
        (error) => ({ ok: false, error }),
      );

      const [libraryResult, paidOnlyResult, summary] = await Promise.all([
        settled(getOwnedGames(steamId)),
        settled(getOwnedGames(steamId, { includePlayedFreeGames: false, allowEmpty: true })),
        getPlayerSummary(steamId),
      ]);

      if (!libraryResult.ok) throw libraryResult.error;
      const library = libraryResult.value;

      // Если второй ответ не пришёл, список всё равно показываем — просто без пометок.
      const paidAppIds = paidOnlyResult.ok
        ? new Set(
          paidOnlyResult.value.games
            .map((game) => Number(game?.appid))
            .filter((appid) => Number.isFinite(appid) && appid > 0),
        )
        : null;

      const games = normalizeGames(library.games, {
        resolveIsFree: paidAppIds ? (appid) => !paidAppIds.has(appid) : undefined,
      });

      const freeCount = games.filter((game) => game.isFree === true).length;
      const paidCount = games.filter((game) => game.isFree === false).length;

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
        freeCount,
        paidCount,
        // false — Steam не дал второй список, скрывать бесплатные игры нельзя.
        freeInfoAvailable: paidAppIds !== null,
        games,
        names: games.map((game) => game.name),
      });
    } catch (error) {
      sendError(res, error);
    }
  });


  /**
   * Семейная библиотека через IFamilyGroupsService/GetSharedLibraryApps/v1.
   * Токен принимается только в теле POST, используется в памяти и нигде не
   * сохраняется; в ответ и логи он не попадает.
   */
  app.post('/api/family-games', async (req, res) => {
    try {
      const token = normalizeWebapiToken(req.body?.webapiToken ?? req.body?.token);

      if (!token) {
        throw new FamilyError('TOKEN_REQUIRED', 'Вставьте webapi_token из сессии Steam.', {
          status: 400,
          hint: 'Нажмите «Где получить токен?» рядом с полем — там пошаговая инструкция. Пароль, логин и cookies не нужны.',
        });
      }

      const tokenInfo = decodeWebapiToken(token);

      if (tokenInfo.expiresAt !== null && tokenInfo.expiresAt <= Date.now()) {
        throw new FamilyError('TOKEN_EXPIRED', 'Срок действия webapi_token истёк.', {
          status: 401,
          hint: 'Токен живёт около 24 часов. Получите новый (кнопка «Где получить токен?») и вставьте его в поле.',
        });
      }

      // В семейном режиме ссылка на профиль необязательна: SteamID берётся из токена.
      let requestedSteamId = null;
      const rawProfileUrl = req.body?.profileUrl ?? req.body?.url;

      if (typeof rawProfileUrl === 'string' && rawProfileUrl.trim()) {
        const parsed = parseSteamProfileUrl(rawProfileUrl);
        requestedSteamId = parsed.kind === 'vanity'
          ? await resolveVanityUrl(parsed.vanity)
          : parsed.steamId;

        if (requestedSteamId !== tokenInfo.steamId) {
          throw new FamilyError('PROFILE_TOKEN_MISMATCH', 'Ссылка на профиль и токен относятся к разным аккаунтам.', {
            status: 400,
            hint: 'Оставьте поле ссылки пустым — SteamID будет взят из токена. Или укажите профиль владельца токена.',
          });
        }
      }

      // Сначала группа (нужен family_groupid), параллельно — данные профиля.
      const [group, summary] = await Promise.all([
        getFamilyGroup(token),
        getPlayerSummary(tokenInfo.steamId),
      ]);

      const apps = await getSharedLibraryApps(token, group.groupId);
      const built = buildFamilyGames(apps, tokenInfo.steamId);

      if (built.games.length === 0) {
        throw new FamilyError('EMPTY_FAMILY_LIBRARY', 'Steam вернул пустую семейную библиотеку.', {
          status: 404,
          hint: 'Проверьте, что в группе Steam Families включён общий доступ к библиотеке и в ней есть игры.',
        });
      }

      res.json({
        mode: 'family',
        profile: {
          steamId: tokenInfo.steamId,
          vanity: null,
          personaName: summary?.personaName || null,
          avatar: summary?.avatar || null,
          profileUrl: summary?.profileUrl || `https://steamcommunity.com/profiles/${tokenInfo.steamId}/`,
        },
        family: {
          groupId: group.groupId,
          name: group.name,
          memberCount: group.members.length,
        },
        tokenExpiresAt: tokenInfo.expiresAt,
        total: built.games.length,
        personalCount: built.personalCount,
        familyCount: built.familyCount,
        playableCount: built.playableCount,
        unavailableCount: built.unavailableCount,
        withoutName: built.withoutName,
        games: built.games,
        names: built.games.map((game) => game.name),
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
        hint: 'Доступные методы: POST /api/games (личная библиотека) и POST /api/family-games (Steam Families).',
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
