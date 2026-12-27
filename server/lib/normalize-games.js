/**
 * Приведение библиотеки к простому виду: без дублей, по алфавиту.
 */

const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

/**
 * @param {Array<{appid?: number|string, name?: string}>} rawGames
 * @returns {Array<{appid: number|null, name: string}>}
 */
export function normalizeGames(rawGames) {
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

    if (Number.isFinite(appid) && appid > 0) seenAppIds.add(appid);
    seenNames.add(nameKey);
    result.push({
      appid: Number.isFinite(appid) && appid > 0 ? appid : null,
      name,
    });
  }

  result.sort((a, b) => collator.compare(a.name, b.name));
  return result;
}
