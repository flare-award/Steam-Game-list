/**
 * Локальная заглушка Steam Web API для автотестов.
 * Повторяет формат ответов настоящего API и НЕ используется самим приложением.
 */

import http from 'node:http';

export const VALID_KEY = 'TEST_STEAM_KEY';

export const PUBLIC_STEAM_ID = '76561198000000000';
export const PRIVATE_STEAM_ID = '76561197960287930';
export const EMPTY_STEAM_ID = '76561198000000001';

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
export function startMockSteam({ apiKey = VALID_KEY, failVanity = false, failPaidOnly = false, port = 0 } = {}) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');

    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (url.searchParams.get('key') !== apiKey) {
      return send(403, { error: 'forbidden' });
    }

    const { pathname } = url;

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
