import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';

import { createApp } from '../server/app.js';
import {
  EXPECTED_FREE_NAMES,
  EXPECTED_NAMES,
  EXPECTED_PAID_NAMES,
  PRIVATE_STEAM_ID,
  VALID_KEY,
  startMockSteam,
} from './mock-steam.mjs';

let mock;
let server;
let base;

before(async () => {
  mock = await startMockSteam();
  process.env.STEAM_API_BASE_URL = mock.url;
  process.env.STEAM_API_KEY = VALID_KEY;

  server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await mock.close();
});

async function postGames(payload) {
  const response = await fetch(`${base}/api/games`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: await response.json() };
}

test('GET /api/health отвечает и не раскрывает ключ', async () => {
  const response = await fetch(`${base}/api/health`);
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.hasApiKey, true);
  assert.equal(JSON.stringify(body).includes(VALID_KEY), false);
});

test('ссылка /id/username: получаем полный отсортированный список', async () => {
  const { status, body } = await postGames({
    profileUrl: 'https://steamcommunity.com/id/gaben/',
  });

  assert.equal(status, 200);
  assert.deepEqual(body.names, EXPECTED_NAMES);
  assert.equal(body.total, EXPECTED_NAMES.length);
  assert.equal(body.profile.steamId, '76561198000000000');
  assert.equal(body.profile.personaName, 'Test Player');
  assert.equal(body.profile.vanity, 'gaben');

  // Без дублей.
  assert.equal(new Set(body.names).size, body.names.length);
});

test('ссылка /profiles/SteamID: получаем ту же библиотеку', async () => {
  const { status, body } = await postGames({
    profileUrl: 'https://steamcommunity.com/profiles/76561198000000000/',
  });

  assert.equal(status, 200);
  assert.deepEqual(body.names, EXPECTED_NAMES);
});

test('бесплатные игры помечены, а игры из раздач считаются платными', async () => {
  const { status, body } = await postGames({
    profileUrl: 'https://steamcommunity.com/id/gaben/',
  });

  assert.equal(status, 200);
  assert.equal(body.freeInfoAvailable, true);
  assert.equal(body.total, EXPECTED_NAMES.length);
  assert.equal(body.freeCount, EXPECTED_FREE_NAMES.length);
  assert.equal(body.paidCount, EXPECTED_PAID_NAMES.length);

  const flags = Object.fromEntries(body.games.map((game) => [game.name, game.isFree]));

  for (const name of EXPECTED_FREE_NAMES) assert.equal(flags[name], true, `${name} — бесплатная`);
  for (const name of EXPECTED_PAID_NAMES) assert.equal(flags[name], false, `${name} — платная`);

  // R.E.P.O. когда-то раздавали бесплатно, но лицензия есть — значит платная.
  assert.equal(flags['R.E.P.O.'], false);
  // Counter-Strike 2 бесплатна всегда — лицензии нет.
  assert.equal(flags['Counter-Strike 2'], true);
});

test('если Steam не отдал второй список, библиотека всё равно возвращается', async () => {
  const flaky = await startMockSteam({ failPaidOnly: true });
  const savedBase = process.env.STEAM_API_BASE_URL;
  process.env.STEAM_API_BASE_URL = flaky.url;

  try {
    const { status, body } = await postGames({
      profileUrl: 'https://steamcommunity.com/profiles/76561198000000000/',
    });

    assert.equal(status, 200);
    assert.equal(body.total, EXPECTED_NAMES.length);
    assert.deepEqual(body.names, EXPECTED_NAMES);
    assert.equal(body.freeInfoAvailable, false);
    // Признак неизвестен — фильтровать бесплатные игры нельзя.
    assert.equal(body.games.every((game) => game.isFree === null), true);
  } finally {
    process.env.STEAM_API_BASE_URL = savedBase;
    await flaky.close();
  }
});

test('закрытый профиль: понятное сообщение о приватности', async () => {
  const { status, body } = await postGames({
    profileUrl: `https://steamcommunity.com/profiles/${PRIVATE_STEAM_ID}/`,
  });

  assert.equal(status, 403);
  assert.equal(body.error.code, 'PROFILE_PRIVATE');
  assert.match(body.error.message, /приватност/i);
  assert.match(body.error.hint, /Детали игр/);
});

test('несуществующий профиль: 404 и подсказка', async () => {
  const { status, body } = await postGames({
    profileUrl: 'https://steamcommunity.com/id/no-such-user/',
  });

  assert.equal(status, 404);
  assert.equal(body.error.code, 'PROFILE_NOT_FOUND');
  assert.match(body.error.message, /не найден/);
});

test('пустая библиотека обрабатывается отдельно', async () => {
  const { status, body } = await postGames({
    profileUrl: 'https://steamcommunity.com/profiles/76561198000000001/',
  });

  assert.equal(status, 404);
  assert.equal(body.error.code, 'EMPTY_LIBRARY');
});

test('некорректные входные данные отклоняются', async () => {
  const empty = await postGames({ profileUrl: '   ' });
  assert.equal(empty.status, 400);
  assert.equal(empty.body.error.code, 'INVALID_PROFILE_URL');

  const foreign = await postGames({ profileUrl: 'https://example.com/id/gaben' });
  assert.equal(foreign.status, 400);
  assert.match(foreign.body.error.message, /steamcommunity\.com/);

  const badId = await postGames({ profileUrl: 'https://steamcommunity.com/profiles/123/' });
  assert.equal(badId.status, 400);

  const noBody = await postGames({});
  assert.equal(noBody.status, 400);
});

test('без Steam API Key сервер просит настроить .env', async () => {
  const savedKey = process.env.STEAM_API_KEY;
  delete process.env.STEAM_API_KEY;

  try {
    const { status, body } = await postGames({
      profileUrl: 'https://steamcommunity.com/id/gaben/',
    });
    assert.equal(status, 500);
    assert.equal(body.error.code, 'MISSING_API_KEY');
    assert.match(body.error.hint, /\.env/);
  } finally {
    process.env.STEAM_API_KEY = savedKey;
  }
});

test('неверный Steam API Key даёт понятную ошибку', async () => {
  const savedKey = process.env.STEAM_API_KEY;
  process.env.STEAM_API_KEY = 'WRONG_KEY';

  try {
    const { status, body } = await postGames({
      profileUrl: 'https://steamcommunity.com/id/gaben/',
    });
    assert.equal(status, 502);
    assert.equal(body.error.code, 'INVALID_API_KEY');
  } finally {
    process.env.STEAM_API_KEY = savedKey;
  }
});

test('недоступный Steam API обрабатывается без падения сервера', async () => {
  const savedBase = process.env.STEAM_API_BASE_URL;
  process.env.STEAM_API_BASE_URL = 'http://127.0.0.1:1';

  try {
    const { status, body } = await postGames({
      profileUrl: 'https://steamcommunity.com/id/gaben/',
    });
    assert.equal(status, 504);
    assert.equal(body.error.code, 'NETWORK_ERROR');
    assert.match(body.error.hint, /интернет/i);
  } finally {
    process.env.STEAM_API_BASE_URL = savedBase;
  }

  // Сервер продолжает работать после ошибки.
  const health = await fetch(`${base}/api/health`);
  assert.equal(health.status, 200);
});

test('frontend отдаётся локальным сервером', async () => {
  const page = await fetch(`${base}/`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /Steam Library/);
  assert.match(html, /profile-url/);

  for (const asset of ['/styles.css', '/app.js', '/favicon.svg']) {
    const response = await fetch(`${base}${asset}`);
    assert.equal(response.status, 200, asset);
  }
});

test('backend не отдаёт ключ во frontend', async () => {
  const js = await (await fetch(`${base}/app.js`)).text();
  const html = await (await fetch(`${base}/`)).text();

  // Значение ключа не должно встречаться ни в одном файле для браузера.
  for (const asset of [js, html]) {
    assert.equal(asset.includes(VALID_KEY), false);
    assert.equal(asset.includes('api.steampowered.com'), false);
  }

  const config = await (await fetch(`${base}/api/config`)).json();
  assert.deepEqual(Object.keys(config), ['hasApiKey']);
});

test('несуществующий API-метод возвращает JSON 404', async () => {
  const response = await fetch(`${base}/api/unknown`);
  assert.equal(response.status, 404);
  assert.equal((await response.json()).error.code, 'NOT_FOUND');
});

test('запросы с чужим Host блокируются (доступ только с этого компьютера)', async () => {
  const port = server.address().port;

  const status = await new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        path: '/',
        headers: { host: 'evil.example:1234' },
      },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      },
    );
    request.on('error', reject);
    request.end();
  });

  assert.equal(status, 403);
});
