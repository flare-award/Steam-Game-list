/**
 * Steam Families — недокументированный, но реально работающий интерфейс
 * IFamilyGroupsService.
 *
 * Авторизация: webapi_token из авторизованной веб-сессии Steam (JWT),
 * а не обычный Steam API Key. Токен передаётся только сюда, на локальный
 * сервер, и живёт исключительно в памяти на время запроса: он не пишется
 * в файлы, не кэшируется и не логируется.
 *
 * Используемые методы:
 *   IFamilyGroupsService/GetFamilyGroupForUser/v1/   — группа и её участники
 *   IFamilyGroupsService/GetSharedLibraryApps/v1/    — объединённая библиотека
 *     (include_own=true, include_excluded=true, include_free=true,
 *      include_non_games=false)
 *
 * Формат ответа GetSharedLibraryApps (проверено по живым реализациям):
 *   { response: { apps: [ {
 *       appid, name, owner_steamids: [...], exclude_reason,
 *       img_icon_hash, capsule_filename, rt_time_acquired,
 *       rt_last_played, rt_playtime, app_type
 *   } ] } }
 * exclude_reason === 0 — игра доступна для запуска через семью,
 * exclude_reason > 0   — исключена (opt-out издателя, сторонний лончер,
 *                        регион/DRM, бан или родительский контроль).
 */

const DEFAULT_BASE_URL = 'https://api.steampowered.com';
const REQUEST_TIMEOUT_MS = 20_000;

const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

export class FamilyError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{status?: number, hint?: string}} [options]
   */
  constructor(code, message, { status = 502, hint = '' } = {}) {
    super(message);
    this.name = 'FamilyError';
    this.code = code;
    this.status = status;
    this.hint = hint;
  }
}

function apiBaseUrl() {
  const configured = (process.env.STEAM_API_BASE_URL || '').trim() || DEFAULT_BASE_URL;
  return configured.replace(/\/+$/, '');
}

/**
 * Приводит вставленное значение к «чистому» токену.
 * Понимает сам JWT, его значение в кавычках, целый JSON со страницы
 * pointssummary/ajaxgetasyncconfig и строку вида "<steamid>||<jwt>".
 *
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeWebapiToken(raw) {
  if (typeof raw !== 'string') return '';

  let value = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (!value) return '';

  if (value.startsWith('{')) {
    try {
      const parsed = JSON.parse(value);
      const candidate = parsed?.data?.webapi_token
        ?? parsed?.webapi_token
        ?? parsed?.data?.token
        ?? parsed?.token
        ?? '';
      value = String(candidate).trim().replace(/^["']|["']$/g, '');
    } catch {
      // Не JSON — оставляем как есть и проверим формат ниже.
    }
  }

  // Строка вида "76561198000000000||eyJ..." (значение cookie steamLoginSecure).
  if (value.includes('||')) {
    value = value.split('||').pop().trim();
  }

  return value;
}

/**
 * Локально разбирает payload JWT: SteamID владельца сессии и срок действия.
 * Подпись не проверяется — она проверяется на стороне Steam при запросе.
 *
 * @param {string} token
 * @returns {{steamId: string, expiresAt: number|null}}
 */
export function decodeWebapiToken(token) {
  const parts = String(token).split('.');
  if (parts.length !== 3 || !parts[1]) {
    throw new FamilyError(
      'TOKEN_MALFORMED',
      'Это не похоже на webapi_token.',
      {
        status: 400,
        hint: 'Токен — длинная строка, которая начинается с «eyJ» и состоит из трёх частей через точку. Скопируйте значение webapi_token целиком.',
      },
    );
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    throw new FamilyError(
      'TOKEN_MALFORMED',
      'Не удалось разобрать webapi_token.',
      {
        status: 400,
        hint: 'Скопируйте токен ещё раз: возможно, он скопирован частично или с лишними символами.',
      },
    );
  }

  const steamId = String(payload?.sub ?? '').trim();
  if (!/^\d{17}$/.test(steamId)) {
    throw new FamilyError(
      'TOKEN_MALFORMED',
      'В токене нет корректного SteamID.',
      {
        status: 400,
        hint: 'Похоже, это не webapi_token из Steam. Откройте «Где получить токен?» и скопируйте значение заново.',
      },
    );
  }

  const exp = Number(payload?.exp);
  return {
    steamId,
    expiresAt: Number.isFinite(exp) && exp > 0 ? exp * 1000 : null,
  };
}

/**
 * Вызов метода семейного сервиса. Токен передаётся только в query-параметре
 * запроса к Steam и никогда не попадает в текст ошибок и логи.
 */
async function callFamilyApi(path, params) {
  let url;
  try {
    url = new URL(`${apiBaseUrl()}${path}`);
  } catch {
    throw new FamilyError('BAD_CONFIG', 'Некорректный адрес Steam API в настройках.', { status: 500 });
  }

  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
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
    throw new FamilyError(
      isTimeout ? 'STEAM_TIMEOUT' : 'NETWORK_ERROR',
      isTimeout
        ? 'Steam не ответил за 20 секунд. Попробуйте ещё раз.'
        : 'Не удалось подключиться к Steam.',
      {
        status: 504,
        hint: 'Проверьте подключение к интернету. Steam API доступен по адресу api.steampowered.com.',
      },
    );
  }

  if (response.status === 401 || response.status === 403) {
    throw new FamilyError(
      'TOKEN_INVALID',
      'Steam отклонил webapi_token.',
      {
        status: 403,
        hint: 'Скорее всего, токен истёк или скопирован не полностью. Получите новый токен и вставьте его снова.',
      },
    );
  }

  if (response.status === 429) {
    throw new FamilyError(
      'STEAM_RATE_LIMIT',
      'Steam временно ограничил количество запросов (429).',
      { status: 429, hint: 'Подождите минуту и повторите попытку.' },
    );
  }

  if (!response.ok) {
    throw new FamilyError(
      'STEAM_ERROR',
      `Steam вернул ошибку ${response.status} для семейной библиотеки.`,
      { status: 502, hint: 'Попробуйте повторить запрос позже.' },
    );
  }

  try {
    return await response.json();
  } catch {
    throw new FamilyError(
      'BAD_RESPONSE',
      'Steam вернул ответ в неизвестном формате.',
      { status: 502, hint: 'Обычно это означает временную проблему на стороне Steam. Попробуйте позже.' },
    );
  }
}

/**
 * Семейная группа текущего пользователя.
 *
 * @param {string} token
 * @returns {Promise<{groupId: string, name: string|null, members: Array<{steamId: string, role: number|null}>}>}
 */
export async function getFamilyGroup(token) {
  const data = await callFamilyApi('/IFamilyGroupsService/GetFamilyGroupForUser/v1/', {
    access_token: token,
    include_family_group_response: 'true',
  });

  const payload = data?.response ?? {};
  const group = payload?.family_group ?? {};
  const groupId = String(payload?.family_groupid ?? group?.family_groupid ?? '').trim();

  if (!groupId || groupId === '0') {
    throw new FamilyError(
      'NO_FAMILY_GROUP',
      'Этот аккаунт не состоит в Steam Families.',
      {
        status: 404,
        hint: 'Семейная библиотека доступна только участникам группы Steam Families (Steam → Настройки → Семья). Личная библиотека работает как обычно.',
      },
    );
  }

  const members = Array.isArray(group?.members)
    ? group.members
      .map((member) => ({
        steamId: String(member?.steamid ?? '').trim(),
        role: Number.isFinite(Number(member?.role)) ? Number(member.role) : null,
      }))
      .filter((member) => /^\d{17}$/.test(member.steamId))
    : [];

  return {
    groupId,
    name: typeof group?.name === 'string' && group.name.trim() ? group.name.trim() : null,
    members,
  };
}

/**
 * Объединённая семейная библиотека: свои игры (include_own=true) и игры
 * других участников, включая недоступные для запуска (include_excluded=true).
 *
 * @param {string} token
 * @param {string} groupId
 * @returns {Promise<Array<object>>}
 */
export async function getSharedLibraryApps(token, groupId) {
  const data = await callFamilyApi('/IFamilyGroupsService/GetSharedLibraryApps/v1/', {
    access_token: token,
    family_groupid: groupId || undefined,
    include_own: 'true',
    include_excluded: 'true',
    include_free: 'true',
    include_non_games: 'false',
  });

  const payload = data?.response;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new FamilyError(
      'BAD_RESPONSE',
      'Steam не вернул семейную библиотеку.',
      {
        status: 502,
        hint: 'Убедитесь, что аккаунт состоит в Steam Families, и попробуйте ещё раз. Если ошибка повторяется, получите новый токен.',
      },
    );
  }

  return Array.isArray(payload.apps) ? payload.apps : [];
}

/**
 * Превращает ответ Steam в плоский список игр:
 *  - дубликаты по AppID склеиваются (владельцы объединяются);
 *  - ownedByMe — мой SteamID есть среди владельцев;
 *  - playable — игра доступна для запуска (моя игра или exclude_reason === 0);
 *  - сортировка по алфавиту.
 *
 * @param {Array<object>} apps
 * @param {string} mySteamId
 */
export function buildFamilyGames(apps, mySteamId) {
  const byAppId = new Map();
  let withoutName = 0;

  for (const app of apps ?? []) {
    const appid = Number(app?.appid);
    if (!Number.isFinite(appid) || appid <= 0) continue;

    const rawName = typeof app?.name === 'string' ? app.name : '';
    const name = rawName.trim();
    const owners = Array.isArray(app?.owner_steamids)
      ? app.owner_steamids.map((owner) => String(owner)).filter(Boolean)
      : [];
    const excludeReasonRaw = Number(app?.exclude_reason);
    const excludeReason = Number.isFinite(excludeReasonRaw) && excludeReasonRaw > 0 ? excludeReasonRaw : 0;

    const existing = byAppId.get(appid);
    if (existing) {
      for (const owner of owners) {
        if (!existing.ownerSteamIds.includes(owner)) existing.ownerSteamIds.push(owner);
      }
      if (!existing.name && name) existing.name = name;
      // Игра может быть исключена частично: недоступность сохраняем,
      // но если запись без исключения подтверждает доступность — доверяем ей.
      if (excludeReason === 0) existing.excludeReason = 0;
      existing.playable = existing.ownerSteamIds.includes(mySteamId) || existing.excludeReason === 0;
      existing.ownedByMe = existing.ownerSteamIds.includes(mySteamId);
      continue;
    }

    byAppId.set(appid, {
      appid,
      name,
      ownerSteamIds: owners,
      excludeReason,
      ownedByMe: owners.includes(mySteamId),
      playable: owners.includes(mySteamId) || excludeReason === 0,
    });
  }

  const games = [];
  for (const game of byAppId.values()) {
    if (!game.name) {
      withoutName += 1;
      continue;
    }
    games.push(game);
  }

  games.sort((a, b) => collator.compare(a.name, b.name));

  return {
    games,
    personalCount: games.filter((game) => game.ownedByMe).length,
    familyCount: games.filter((game) => !game.ownedByMe).length,
    playableCount: games.filter((game) => game.playable).length,
    unavailableCount: games.filter((game) => !game.playable).length,
    // Игры, которые Steam вернул без названия (например, не-игровые приложения).
    withoutName,
  };
}
