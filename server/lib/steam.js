/**
 * Клиент официального Steam Web API.
 *
 * Используются только официальные методы:
 *   ISteamUser/ResolveVanityURL   — определение SteamID по короткому имени профиля
 *   IPlayerService/GetOwnedGames  — библиотека игр (include_appinfo + include_played_free_games)
 *   ISteamUser/GetPlayerSummaries — имя/аватар профиля (необязательный штрих интерфейса)
 *
 * Ключ читается только на сервере из .env и никогда не попадает в браузер.
 */

const DEFAULT_BASE_URL = 'https://api.steampowered.com';
const REQUEST_TIMEOUT_MS = 20_000;

export class SteamApiError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{status?: number, hint?: string}} [options]
   */
  constructor(code, message, { status = 502, hint = '' } = {}) {
    super(message);
    this.name = 'SteamApiError';
    this.code = code;
    this.status = status;
    this.hint = hint;
  }
}

function getApiBaseUrl() {
  const configured = (process.env.STEAM_API_BASE_URL || '').trim() || DEFAULT_BASE_URL;
  return configured.replace(/\/+$/, '');
}

function getApiKey() {
  return (process.env.STEAM_API_KEY || '').trim();
}

export function hasApiKey() {
  return getApiKey().length > 0;
}

/**
 * Универсальный вызов метода Steam Web API.
 * @param {string} path например "/IPlayerService/GetOwnedGames/v1/"
 * @param {Record<string, string|number>} params
 */
async function callSteamApi(path, params) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new SteamApiError(
      'MISSING_API_KEY',
      'Steam API Key не настроен.',
      {
        status: 500,
        hint: 'Откройте файл .env в папке проекта, укажите STEAM_API_KEY=ваш_ключ и перезапустите приложение.',
      },
    );
  }

  let url;
  try {
    url = new URL(`${getApiBaseUrl()}${path}`);
  } catch {
    throw new SteamApiError('BAD_CONFIG', 'Некорректный адрес Steam API в настройках.', { status: 500 });
  }

  url.searchParams.set('key', apiKey);
  for (const [name, value] of Object.entries(params)) {
    url.searchParams.set(name, String(value));
  }

  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    throw new SteamApiError(
      isTimeout ? 'STEAM_TIMEOUT' : 'NETWORK_ERROR',
      isTimeout
        ? 'Steam API не ответил за 20 секунд. Попробуйте ещё раз.'
        : 'Не удалось подключиться к Steam API.',
      {
        status: 504,
        hint: 'Проверьте подключение к интернету. Steam API доступен по адресу api.steampowered.com.',
      },
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw new SteamApiError(
      'INVALID_API_KEY',
      'Steam отклонил API-ключ.',
      {
        status: 502,
        hint: 'Проверьте ключ в файле .env. Новый ключ можно получить на https://steamcommunity.com/dev/apikey',
      },
    );
  }

  if (response.status === 429) {
    throw new SteamApiError(
      'STEAM_RATE_LIMIT',
      'Steam временно ограничил количество запросов (429).',
      { status: 429, hint: 'Подождите минуту и повторите попытку.' },
    );
  }

  if (!response.ok) {
    throw new SteamApiError(
      'STEAM_ERROR',
      `Steam API вернул ошибку ${response.status}.`,
      { status: 502, hint: 'Попробуйте повторить запрос позже.' },
    );
  }

  try {
    return await response.json();
  } catch {
    throw new SteamApiError(
      'BAD_RESPONSE',
      'Steam API вернул ответ в неизвестном формате.',
      { status: 502, hint: 'Обычно это означает временную проблему на стороне Steam. Попробуйте позже.' },
    );
  }
}

/**
 * Короткое имя профиля → SteamID64.
 * @param {string} vanity
 * @returns {Promise<string>}
 */
export async function resolveVanityUrl(vanity) {
  const data = await callSteamApi('/ISteamUser/ResolveVanityURL/v1/', {
    vanityurl: vanity,
  });

  const payload = data?.response ?? {};
  const success = Number(payload.success);

  if (success === 1 && typeof payload.steamid === 'string' && /^\d{17}$/.test(payload.steamid)) {
    return payload.steamid;
  }

  if (success === 42 || payload.message === 'No match') {
    throw new SteamApiError(
      'PROFILE_NOT_FOUND',
      `Профиль «${vanity}» не найден.`,
      {
        status: 404,
        hint: 'Проверьте имя в ссылке: /id/имя — это адрес профиля, а не никнейм. Его видно в строке браузера на странице профиля.',
      },
    );
  }

  throw new SteamApiError(
    'RESOLVE_FAILED',
    'Steam не смог определить SteamID по этой ссылке.',
    {
      status: 502,
      hint: payload.message ? `Ответ Steam: ${payload.message}` : 'Попробуйте ссылку формата https://steamcommunity.com/profiles/76561198000000000/',
    },
  );
}

/**
 * Библиотека игр пользователя.
 *
 * `includePlayedFreeGames` напрямую соответствует одноимённому параметру Steam:
 *   true  — все игры, включая бесплатные (F2P), в которые играли;
 *   false — только игры, на которые у аккаунта есть лицензия (купленные
 *           и полученные бесплатно в раздачах — для Steam они «платные»).
 * Разница между двумя ответами и позволяет отличить «сейчас бесплатную» игру
 * от игры, которую когда-то раздавали бесплатно.
 *
 * @param {string} steamId
 * @param {{includePlayedFreeGames?: boolean, allowEmpty?: boolean}} [options]
 * @returns {Promise<{gameCount: number, games: Array<{appid: number, name?: string}>}>}
 */
export async function getOwnedGames(steamId, { includePlayedFreeGames = true, allowEmpty = false } = {}) {
  const data = await callSteamApi('/IPlayerService/GetOwnedGames/v1/', {
    steamid: steamId,
    include_appinfo: 'true',
    include_played_free_games: includePlayedFreeGames ? 'true' : 'false',
  });

  const payload = data?.response;

  // Закрытый профиль: Steam отдаёт пустой объект response.
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new SteamApiError(
      'PROFILE_PRIVATE',
      'Steam не вернул список игр: данные об играх скрыты настройками приватности.',
      {
        status: 403,
        hint: 'Откройте Steam → Профиль → Изменить профиль → Приватность → «Детали игр» → «Публично». Затем повторите запрос.',
      },
    );
  }

  const games = Array.isArray(payload.games) ? payload.games : [];
  const gameCount = Number(payload.game_count);

  // Пустой список допустим для дополнительного запроса (например, если все игры
  // в библиотеке бесплатные): отсутствие названий проверяет вызывающий код.
  if (games.length === 0 && allowEmpty) {
    return { gameCount: 0, games: [] };
  }

  if (games.length === 0) {
    if (Number.isFinite(gameCount) && gameCount === 0) {
      throw new SteamApiError(
        'EMPTY_LIBRARY',
        'В библиотеке не найдено ни одной игры.',
        {
          status: 404,
          hint: 'Возможные причины: библиотека пуста, игры скрыты настройками приватности, или этим ключом нельзя получить данные профиля.',
        },
      );
    }
    throw new SteamApiError(
      'PROFILE_PRIVATE',
      'Steam не вернул список игр: данные об играх скрыты настройками приватности.',
      {
        status: 403,
        hint: 'Откройте Steam → Профиль → Изменить профиль → Приватность → «Детали игр» → «Публично». Затем повторите запрос.',
      },
    );
  }

  return {
    gameCount: Number.isFinite(gameCount) && gameCount > 0 ? gameCount : games.length,
    games,
  };
}

/**
 * Имя и аватар профиля. Не критично для результата — при ошибке просто вернётся null.
 * @param {string} steamId
 */
export async function getPlayerSummary(steamId) {
  try {
    const data = await callSteamApi('/ISteamUser/GetPlayerSummaries/v2/', {
      steamids: steamId,
    });
    const player = data?.response?.players?.[0];
    if (!player) return null;
    return {
      personaName: typeof player.personaname === 'string' ? player.personaname : '',
      avatar: player.avatarfull || player.avatarmedium || null,
      profileUrl: player.profileurl || null,
    };
  } catch {
    return null;
  }
}
