import assert from 'node:assert/strict';
import test from 'node:test';

import { ProfileUrlError, parseSteamProfileUrl } from '../server/lib/parse-profile-url.js';
import { normalizeGames } from '../server/lib/normalize-games.js';

test('короткая ссылка /id/username распознаётся', () => {
  assert.deepEqual(parseSteamProfileUrl('https://steamcommunity.com/id/gaben/'), {
    kind: 'vanity',
    vanity: 'gaben',
  });
  assert.deepEqual(parseSteamProfileUrl('https://steamcommunity.com/id/gaben'), {
    kind: 'vanity',
    vanity: 'gaben',
  });
  assert.deepEqual(parseSteamProfileUrl('  https://www.steamcommunity.com/id/Test_User-01/?tab=all  '), {
    kind: 'vanity',
    vanity: 'Test_User-01',
  });
});

test('ссылка /profiles/SteamID распознаётся', () => {
  assert.deepEqual(parseSteamProfileUrl('https://steamcommunity.com/profiles/76561198000000000/'), {
    kind: 'steamid',
    steamId: '76561198000000000',
  });
  assert.deepEqual(parseSteamProfileUrl('steamcommunity.com/profiles/76561198000000000'), {
    kind: 'steamid',
    steamId: '76561198000000000',
  });
  assert.deepEqual(parseSteamProfileUrl('https://steamcommunity.com/profiles/76561198000000000/games/?tab=all'), {
    kind: 'steamid',
    steamId: '76561198000000000',
  });
});

test('некорректные ссылки отклоняются', () => {
  const invalid = [
    '',
    '   ',
    'https://example.com/id/gaben',
    'https://steamcommunity.com/',
    'https://steamcommunity.com/id/',
    'https://steamcommunity.com/id/имя',
    'https://steamcommunity.com/profiles/123',
    'https://steamcommunity.com/profiles/86561198000000000',
    'https://steamcommunity.com/groups/somegroup',
    'ftp://steamcommunity.com/id/gaben',
  ];

  for (const value of invalid) {
    assert.throws(() => parseSteamProfileUrl(value), ProfileUrlError, `должно упасть: ${value}`);
  }
});

test('у ошибки разбора есть понятное сообщение и подсказка', () => {
  try {
    parseSteamProfileUrl('https://steamcommunity.com/profiles/123');
    assert.fail('ожидалась ошибка');
  } catch (error) {
    assert.equal(error.code, 'INVALID_PROFILE_URL');
    assert.equal(error.status, 400);
    assert.match(error.message, /\S/);
    assert.match(error.hint, /7656119/);
  }
});

test('список очищается от дублей и сортируется по алфавиту', () => {
  const games = normalizeGames([
    { appid: 730, name: 'Counter-Strike 2' },
    { appid: 570, name: 'Dota 2' },
    { appid: 730, name: 'Counter-Strike 2' },
    { appid: 620, name: '  Portal 2  ' },
    { appid: 999, name: 'dota 2' },
    { appid: 1000, name: '' },
    { appid: 1001, name: 'R.E.P.O.' },
    { appid: 1002, name: 'Deadlock' },
  ]);

  assert.deepEqual(games.map((game) => game.name), [
    'Counter-Strike 2',
    'Deadlock',
    'Dota 2',
    'Portal 2',
    'R.E.P.O.',
  ]);
});

test('признак бесплатной игры проставляется по списку с лицензиями', () => {
  const paid = new Set([620, 3241660]);
  const games = normalizeGames(
    [
      { appid: 730, name: 'Counter-Strike 2' },
      { appid: 620, name: 'Portal 2' },
      { appid: 3241660, name: 'R.E.P.O.' },
    ],
    { resolveIsFree: (appid) => !paid.has(appid) },
  );

  assert.deepEqual(games.map((game) => [game.name, game.isFree]), [
    ['Counter-Strike 2', true],
    ['Portal 2', false],
    ['R.E.P.O.', false],
  ]);
});

test('без классификатора признак бесплатной игры остаётся неизвестным', () => {
  const games = normalizeGames([{ appid: 730, name: 'Counter-Strike 2' }]);
  assert.equal(games[0].isFree, null);
});

test('названия с цифрами сортируются естественным образом', () => {
  const games = normalizeGames([
    { appid: 1, name: 'Half-Life 10' },
    { appid: 2, name: 'Half-Life 2' },
  ]);
  assert.deepEqual(games.map((game) => game.name), ['Half-Life 2', 'Half-Life 10']);
});
