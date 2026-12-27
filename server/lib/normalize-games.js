/**
 * Приведение библиотеки к простому виду: без дублей, по алфавиту.
 *
 * Дополнительно каждая игра помечается признаком `isFree`:
 *   true  — игра бесплатная (F2P): у аккаунта нет лицензии на неё;
 *   false — игра платная с точки зрения Steam (куплена или получена
 *           в раздаче, то есть лицензия есть);
 *   null  — определить не удалось (Steam не дал второй список).
 */

const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

/**
 * @param {Array<{appid?: number|string, name?: string}>} rawGames
 * @param {{resolveIsFree?: (appid: number|null) => boolean|null}} [options]
 * @returns {Array<{appid: number|null, name: string, isFree: boolean|null}>}
 */
export function normalizeGames(rawGames, { resolveIsFree } = {}) {
  const seenAppIds = new Set();
  const seenNames = new Set();
  const result = [];

  for (const game of rawGames ?? []) {
    const rawName = typeof game?.name === 'string' ? game.name : '';
    const name = rawName.trim();
    if (!name) continue;

    const appid = Number(game?.appid);

    if (Number.isFinite(appid) && appid > 0) {
      if (seenAppIds.has(appid)) continue;
    }

    // Защита от дублей с тем же названием (разный регистр/пробелы).
    const nameKey = name.toLocaleLowerCase('ru');
    if (seenNames.has(nameKey)) continue;

    const normalizedAppId = Number.isFinite(appid) && appid > 0 ? appid : null;

    if (normalizedAppId !== null) seenAppIds.add(normalizedAppId);
    seenNames.add(nameKey);

    let isFree = null;
    if (typeof resolveIsFree === 'function' && normalizedAppId !== null) {
      const value = resolveIsFree(normalizedAppId);
      isFree = typeof value === 'boolean' ? value : null;
    }

    result.push({ appid: normalizedAppId, name, isFree });
  }

  result.sort((a, b) => collator.compare(a.name, b.name));
  return result;
}
