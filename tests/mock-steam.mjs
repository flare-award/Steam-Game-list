/**
 * Локальная заглушка Steam Web API для автотестов.
 * Повторяет формат ответов настоящего API и НЕ используется самим приложением.
 */

import http from 'node:http';

export const VALID_KEY = 'TEST_STEAM_KEY';

export const PUBLIC_STEAM_ID = '76561198000000000';
export const PRIVATE_STEAM_ID = '76561197960287930';
export const EMPTY_STEAM_ID = '76561198000000001';

export const FAMILY_GROUP_ID = '9876543210';
export const FAMILY_MEMBER_ID = '76561198000000099';
export const FAMILY_SECOND_MEMBER_ID = '76561198000000077';

function parseJwtPayload(token) {
  const parts = String(token ?? '').split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function encodeSegment(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** Собирает JWT с нужным payload (подпись не проверяется ни приложением, ни заглушкой). */
export function makeJwt(payload) {
  return `${encodeSegment({ alg: 'HS256', typ: 'JWT' })}.${encodeSegment(payload)}.signature-for-tests`;
}

/** Валидный по формату webapi_token: sub — SteamID, exp — срок действия. */
export function makeWebapiToken({ steamId = PUBLIC_STEAM_ID, expiresInSeconds = 3600, expiresAtMs } = {}) {
  const exp = expiresAtMs
    ? Math.floor(expiresAtMs / 1000)
    : Math.floor(Date.now() / 1000) + expiresInSeconds;
  return makeJwt({ sub: steamId, exp, iat: Math.floor(Date.now() / 1000) });
}

/**
 * Семейная библиотека в формате GetSharedLibraryApps.
 * R.E.P.O. принадлежит мне и участнику семьи; Stardew Valley приходит дважды
 * (проверка склейки дублей по AppID); Satisfactory исключена издателем.
 */
const FAMILY_APPS = [
  { appid: 730, name: 'Counter-Strike 2', owner_steamids: [PUBLIC_STEAM_ID], exclude_reason: 0, app_type: 1 },
  { appid: 620, name: 'Portal 2', owner_steamids: [PUBLIC_STEAM_ID], exclude_reason: 0, app_type: 1 },
  { appid: 3241660, name: 'R.E.P.O.', owner_steamids: [PUBLIC_STEAM_ID, FAMILY_MEMBER_ID], exclude_reason: 0, app_type: 1 },
  { appid: 413150, name: 'Stardew Valley', owner_steamids: [FAMILY_MEMBER_ID], exclude_reason: 0, app_type: 1 },
  { appid: 1234, name: 'White Knuckle', owner_steamids: [FAMILY_MEMBER_ID], exclude_reason: 0, app_type: 1 },
  { appid: 526870, name: 'Satisfactory', owner_steamids: [FAMILY_MEMBER_ID], exclude_reason: 1, app_type: 1 },
  { appid: 413150, name: 'Stardew Valley', owner_steamids: [FAMILY_MEMBER_ID, FAMILY_SECOND_MEMBER_ID], exclude_reason: 0, app_type: 1 },
];

/**
 * F2P-игры (free: true) Steam отдаёт только при include_played_free_games=true:
 * у аккаунта на них нет лицензии.
 * Portal 2, R.E.P.O. и White Knuckle лицензию имеют (куплены или получены
 * в раздаче), поэтому они есть в обоих ответах и считаются платными.
 */
const LIBRARY = [
  { appid: 730, name: 'Counter-Strike 2', playtime_forever: 120, free: true },
  { appid: 1422450, name: 'Deadlock', playtime_forever: 0, free: true },
  { appid: 570, name: 'Dota 2', playtime_forever: 60, free: true },
  { appid: 620, name: 'Portal 2', playtime_forever: 300 },
  { appid: 3241660, name: 'R.E.P.O.', playtime_forever: 12 },
  { appid: 1234, name: 'White Knuckle', playtime_forever: 5 },
  // Проверка дедупликации: тот же appid и то же имя в другом регистре.
  { appid: 730, name: 'Counter-Strike 2', free: true },
  { appid: 9999, name: 'dota 2', free: true },
  // Запись без названия не должна попасть в результат.
  { appid: 8888, name: '' },
];

const PUBLIC_GAMES = LIBRARY.map(({ appid, name, playtime_forever }) => ({ appid, name, playtime_forever }));
const PAID_ONLY_GAMES = LIBRARY
  .filter((game) => game.free !== true)
  .map(({ appid, name, playtime_forever }) => ({ appid, name, playtime_forever }));

/**
 * @param {{apiKey?: string, failVanity?: boolean}} [options]
 */
export function startMockSteam({
  apiKey = VALID_KEY,
  failVanity = false,
  failPaidOnly = false,
  noFamilyGroup = false,
  familyWithoutGames = false,
  port = 0,
} = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');

    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    const { pathname } = url;
    // Семейные методы не принимают обычный API-ключ — у них своя авторизация.
    const isFamilyPath = pathname.startsWith('/IFamilyGroupsService/');

    if (!isFamilyPath && url.searchParams.get('key') !== apiKey) {
      return send(403, { error: 'forbidden' });
    }


    if (pathname.startsWith('/ISteamUser/ResolveVanityURL/')) {
      if (failVanity) return send(500, { error: 'boom' });
      const vanity = url.searchParams.get('vanityurl');
      if (vanity === 'gaben') {
        return send(200, { response: { steamid: PUBLIC_STEAM_ID, success: 1 } });
      }
      return send(200, { response: { success: 42, message: 'No match' } });
    }

    if (pathname.startsWith('/IPlayerService/GetOwnedGames/')) {
      const steamId = url.searchParams.get('steamid');
      const withFreeGames = url.searchParams.get('include_played_free_games') === 'true';

      if (steamId === PUBLIC_STEAM_ID) {
        if (!withFreeGames) {
          if (failPaidOnly) return send(500, { error: 'steam is unavailable' });
          return send(200, { response: { game_count: PAID_ONLY_GAMES.length, games: PAID_ONLY_GAMES } });
        }
        return send(200, { response: { game_count: PUBLIC_GAMES.length, games: PUBLIC_GAMES } });
      }
      if (steamId === EMPTY_STEAM_ID) {
        return send(200, { response: { game_count: 0 } });
      }
      // Закрытый профиль: официальный API возвращает пустой response.
      return send(200, { response: {} });
    }

    // ---- Steam Families ----
    if (pathname.startsWith('/IFamilyGroupsService/')) {
      const payload = parseJwtPayload(url.searchParams.get('access_token'));
      const nowSeconds = Math.floor(Date.now() / 1000);
      const tokenAccepted = Boolean(
        payload
        && payload.sub === PUBLIC_STEAM_ID
        && Number(payload.exp) > nowSeconds,
      );

      if (!tokenAccepted) return send(403, { response: {} });

      if (pathname.startsWith('/IFamilyGroupsService/GetFamilyGroupForUser/')) {
        if (noFamilyGroup) return send(200, { response: {} });
        return send(200, {
          response: {
            family_groupid: FAMILY_GROUP_ID,
            family_group: {
              family_groupid: FAMILY_GROUP_ID,
              name: 'Test Family',
              members: [
                { steamid: PUBLIC_STEAM_ID, role: 1 },
                { steamid: FAMILY_MEMBER_ID, role: 2 },
                { steamid: FAMILY_SECOND_MEMBER_ID, role: 2 },
              ],
            },
          },
        });
      }

      if (pathname.startsWith('/IFamilyGroupsService/GetSharedLibraryApps/')) {
        // Приложение обязано запрашивать объединённый список.
        if (url.searchParams.get('include_own') !== 'true') {
          return send(400, { error: 'include_own is required' });
        }

        const includeExcluded = url.searchParams.get('include_excluded') === 'true';
        const apps = familyWithoutGames
          ? []
          : FAMILY_APPS.filter((app) => includeExcluded || app.exclude_reason === 0);

        return send(200, { response: { apps } });
      }

      return send(404, { error: 'unknown family method' });
    }

    if (pathname.startsWith('/ISteamUser/GetPlayerSummaries/')) {
      const ids = url.searchParams.get('steamids');
      return send(200, {
        response: {
          players: [
            {
              steamid: ids,
              personaname: 'Test Player',
              avatarfull: 'https://example.invalid/avatar.jpg',
              profileurl: `https://steamcommunity.com/profiles/${ids}/`,
            },
          ],
        },
      });
    }

    return send(404, { error: 'unknown method' });
  });

  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const actualPort = server.address().port;
      resolve({
        url: `http://127.0.0.1:${actualPort}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

export const EXPECTED_NAMES = [
  'Counter-Strike 2',
  'Deadlock',
  'Dota 2',
  'Portal 2',
  'R.E.P.O.',
  'White Knuckle',
];

/** Игры, на которые у аккаунта нет лицензии — «именно бесплатные». */
export const EXPECTED_FREE_NAMES = ['Counter-Strike 2', 'Deadlock', 'Dota 2'];

/** Игры с лицензией: купленные и полученные в раздачах. */
export const EXPECTED_PAID_NAMES = ['Portal 2', 'R.E.P.O.', 'White Knuckle'];

/** Объединённая семейная библиотека: свои + игры других участников. */
export const EXPECTED_FAMILY_NAMES = [
  'Counter-Strike 2',
  'Portal 2',
  'R.E.P.O.',
  'Satisfactory',
  'Stardew Valley',
  'White Knuckle',
];

/** Только доступные для запуска (Satisfactory исключена издателем). */
export const EXPECTED_FAMILY_PLAYABLE_NAMES = [
  'Counter-Strike 2',
  'Portal 2',
  'R.E.P.O.',
  'Stardew Valley',
  'White Knuckle',
];
