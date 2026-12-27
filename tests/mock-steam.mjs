/**
 * Локальная заглушка Steam Web API для автотестов.
 * Повторяет формат ответов настоящего API и НЕ используется самим приложением.
 */

import http from 'node:http';

export const VALID_KEY = 'TEST_STEAM_KEY';

export const PUBLIC_STEAM_ID = '76561198000000000';
export const PRIVATE_STEAM_ID = '76561197960287930';
export const EMPTY_STEAM_ID = '76561198000000001';

const LIBRARY = [
  { appid: 730, name: 'Counter-Strike 2', playtime_forever: 120 },
  { appid: 1422450, name: 'Deadlock', playtime_forever: 0 },
  { appid: 570, name: 'Dota 2', playtime_forever: 60 },
  { appid: 620, name: 'Portal 2', playtime_forever: 300 },
  { appid: 3241660, name: 'R.E.P.O.', playtime_forever: 12 },
  { appid: 1234, name: 'White Knuckle', playtime_forever: 5 },
  // Проверка дедупликации: тот же appid и то же имя в другом регистре.
  { appid: 730, name: 'Counter-Strike 2' },
  { appid: 9999, name: 'dota 2' },
  // Запись без названия не должна попасть в результат.
  { appid: 8888, name: '' },
];

/**
 * @param {{apiKey?: string, failVanity?: boolean}} [options]
 */
export function startMockSteam({ apiKey = VALID_KEY, failVanity = false, port = 0 } = {}) {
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
      if (steamId === PUBLIC_STEAM_ID) {
        return send(200, { response: { game_count: LIBRARY.length, games: LIBRARY } });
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
