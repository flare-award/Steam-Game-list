/**
 * Разбор ссылки на Steam-профиль.
 *
 * Поддерживаются оба официальных формата:
 *   https://steamcommunity.com/id/username/
 *   https://steamcommunity.com/profiles/76561198000000000/
 *
 * Дополнительно принимаются ссылки без схемы (steamcommunity.com/id/...),
 * с www., с query-параметрами, якорем и «хвостом» вроде /games/?tab=all.
 */

const VANITY_PATTERN = /^[A-Za-z0-9_-]{2,64}$/;
const STEAM_ID64_PATTERN = /^7656119\d{10}$/;
const ALLOWED_HOSTS = new Set(['steamcommunity.com', 'www.steamcommunity.com']);

export class ProfileUrlError extends Error {
  constructor(message, hint = 'Пример: https://steamcommunity.com/id/username/ или https://steamcommunity.com/profiles/76561198000000000/') {
    super(message);
    this.name = 'ProfileUrlError';
    this.code = 'INVALID_PROFILE_URL';
    this.status = 400;
    this.hint = hint;
  }
}

/**
 * @param {string} raw
 * @returns {{kind: 'vanity', vanity: string} | {kind: 'steamid', steamId: string}}
 */
export function parseSteamProfileUrl(raw) {
  if (typeof raw !== 'string') {
    throw new ProfileUrlError('Вставьте ссылку на Steam-профиль.');
  }

  const input = raw.trim();
  if (!input) {
    throw new ProfileUrlError('Поле пустое. Вставьте ссылку на Steam-профиль.');
  }
  if (input.length > 300) {
    throw new ProfileUrlError('Ссылка слишком длинная. Похоже, это не ссылка на Steam-профиль.');
  }

  // Ссылки вида "steamcommunity.com/id/name" принимаем без схемы.
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`;

  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw new ProfileUrlError('Не удалось распознать ссылку. Проверьте, что она скопирована целиком.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ProfileUrlError('Ссылка должна начинаться с https://');
  }

  const host = url.hostname.toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    throw new ProfileUrlError(
      `Ссылка должна вести на steamcommunity.com, а не на ${host || 'другой домен'}.`,
      'Откройте профиль в Steam и скопируйте адрес из строки браузера: https://steamcommunity.com/id/username/',
    );
  }

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw new ProfileUrlError(
      'В ссылке нет идентификатора профиля.',
      'Нужен формат https://steamcommunity.com/id/username/ или https://steamcommunity.com/profiles/76561198000000000/',
    );
  }

  const [kind, rawValue, ...rest] = segments;

  // /id/username — ровно один сегмент после /id/, иначе это уже не профиль.
  if (kind.toLowerCase() === 'id') {
    let vanity;
    try {
      vanity = decodeURIComponent(rawValue);
    } catch {
      vanity = rawValue;
    }
    if (rest.length > 0) {
      // Разрешаем «хвосты» страниц профиля: /id/name/games, /id/name/stats и т.п.
      const tail = rest[0].toLowerCase();
      const knownTails = new Set(['games', 'stats', 'wishlist', 'friends', 'badges', 'recommended', 'screenshots', 'videos', 'edit', 'myactivity', 'followedgames', 'inventory', 'home']);
      if (!knownTails.has(tail)) {
        throw new ProfileUrlError(
          'Ссылка не похожа на профиль Steam.',
          'Убедитесь, что между /id/ и именем нет лишних частей.',
        );
      }
    }
    if (!VANITY_PATTERN.test(vanity)) {
      throw new ProfileUrlError(
        `«${vanity}» не похоже на имя профиля Steam.`,
        'Имя профиля может содержать только латинские буквы, цифры, дефис и подчёркивание.',
      );
    }
    return { kind: 'vanity', vanity };
  }

  if (kind.toLowerCase() === 'profiles') {
    if (!/^\d+$/.test(rawValue)) {
      throw new ProfileUrlError(
        `«${rawValue}» не похоже на SteamID.`,
        'После /profiles/ должен идти числовой SteamID из 17 цифр, например 76561198000000000.',
      );
    }
    if (!STEAM_ID64_PATTERN.test(rawValue)) {
      throw new ProfileUrlError(
        'Некорректный SteamID.',
        'SteamID64 состоит из 17 цифр и начинается с 7656119. Откройте профиль и скопируйте ссылку заново.',
      );
    }
    return { kind: 'steamid', steamId: rawValue };
  }

  throw new ProfileUrlError(
    'Ссылка должна содержать /id/имя или /profiles/SteamID.',
    'Пример: https://steamcommunity.com/id/username/ или https://steamcommunity.com/profiles/76561198000000000/',
  );
}
