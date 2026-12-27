/* ============================================================
   Steam Library — логика интерфейса.
   Все обращения к Steam идут через локальный backend (/api/games).
   ============================================================ */

const els = {
  form: document.getElementById('search-form'),
  card: document.getElementById('search-card'),
  input: document.getElementById('profile-url'),
  submit: document.getElementById('submit-btn'),
  submitLabel: document.querySelector('#submit-btn .btn-label'),
  alertSlot: document.getElementById('alert-slot'),
  result: document.getElementById('result-card'),
  profileLink: document.getElementById('profile-link'),
  avatar: document.getElementById('profile-avatar'),
  avatarFallback: document.getElementById('profile-avatar-fallback'),
  profileName: document.getElementById('profile-name'),
  profileId: document.getElementById('profile-id'),
  count: document.getElementById('game-count'),
  countLabel: document.getElementById('game-count-label'),
  gamesText: document.getElementById('games-text'),
  hideFreeToggle: document.getElementById('hide-free-toggle'),
  hideFreeLabel: document.getElementById('hide-free-label'),
  filterNote: document.getElementById('filter-note'),
  modeButtons: Array.from(document.querySelectorAll('.mode-option')),
  tokenBlock: document.getElementById('token-block'),
  tokenInput: document.getElementById('webapi-token'),
  tokenClear: document.getElementById('token-clear-btn'),
  tokenHelpBtn: document.getElementById('token-help-btn'),
  tokenDialog: document.getElementById('token-dialog'),
  tokenDialogClose: document.getElementById('token-dialog-close'),
  tokenDialogOk: document.getElementById('token-dialog-ok'),
  availableOnlyToggle: document.getElementById('available-only-toggle'),
  availableOnlyLabel: document.getElementById('available-only-label'),
  familyStats: document.getElementById('family-stats'),
  statTotal: document.getElementById('stat-total'),
  statPersonal: document.getElementById('stat-personal'),
  statFamily: document.getElementById('stat-family'),
  statUnavailable: document.getElementById('stat-unavailable'),
  urlHint: document.getElementById('url-hint'),
  copyBtn: document.getElementById('copy-btn'),
  downloadBtn: document.getElementById('download-btn'),
  toast: document.getElementById('toast'),
  keyStatus: document.getElementById('key-status'),
  keyStatusText: document.getElementById('key-status-text'),
};

const DEFAULT_SUBMIT_LABEL = 'Получить игры';
const COPY_LABEL = 'Скопировать список';

let loading = false;
let toastTimer = null;
let copyTimer = null;
let currentProfile = null;

// Данные последнего ответа сервера и состояние фильтров.
const state = {
  mode: 'personal',   // 'personal' | 'family'
  games: [],          // [{ name, isFree, playable, ownedByMe }]
  hideFree: false,    // личный режим: скрыть F2P-игры
  availableOnly: true,// семейный режим: только доступные для запуска
  freeCount: 0,
  freeInfoAvailable: false,
  family: null,       // счётчики семейной библиотеки
  edited: false,      // пользователь правил список вручную
};

const URL_HINT_PERSONAL = 'Поддерживаются оба формата: <code>steamcommunity.com/id/username</code> и <code>steamcommunity.com/profiles/76561198000000000</code>';
const URL_HINT_FAMILY = 'Ссылку на профиль можно не указывать — SteamID берётся из токена. Если указать, она должна относиться к тому же аккаунту.';

/* ---------- утилиты ---------- */

function plural(count, one, few, many) {
  const abs = Math.abs(count) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

function pluralGames(count) {
  return plural(count, 'игра', 'игры', 'игр');
}

function pluralFree(count) {
  return plural(count, 'бесплатная игра', 'бесплатные игры', 'бесплатных игр');
}

function pluralUnavailable(count) {
  return plural(count, 'недоступная игра', 'недоступные игры', 'недоступных игр');
}

function currentListLines() {
  return els.gamesText.value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function updateCount() {
  const lines = currentListLines();
  els.count.textContent = String(lines.length);
  els.countLabel.textContent = pluralGames(lines.length);
  const empty = lines.length === 0;
  els.copyBtn.disabled = empty || loading;
  els.downloadBtn.disabled = empty || loading;
}

function showToast(message, { error = false } = {}) {
  clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.toggle('is-error', error);
  els.toast.classList.add('is-visible');
  toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 2600);
}

const ICONS = {
  error: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><circle cx="12" cy="16.6" r=".6" fill="currentColor" stroke="none"/></svg>',
  warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.2 21 19.5H3L12 4.2Z"/><path d="M12 9.5v4.4"/><circle cx="12" cy="16.7" r=".6" fill="currentColor" stroke="none"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.9" r=".6" fill="currentColor" stroke="none"/></svg>',
  success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.2 12.2 2.6 2.6 5-5.2"/></svg>',
};

/**
 * Сообщение над результатом (ошибка / предупреждение / подсказка).
 */
function showAlert({ variant = 'error', title, hint = '', dismissible = true }) {
  els.alertSlot.replaceChildren();

  const alert = document.createElement('div');
  alert.className = `alert alert-${variant}`;
  alert.setAttribute('role', variant === 'error' ? 'alert' : 'status');

  const icon = document.createElement('span');
  icon.className = 'alert-icon';
  icon.innerHTML = ICONS[variant] ?? ICONS.info;

  const body = document.createElement('div');
  body.className = 'alert-body';

  const titleEl = document.createElement('p');
  titleEl.className = 'alert-title';
  titleEl.textContent = title;
  body.append(titleEl);

  if (hint) {
    const hintEl = document.createElement('p');
    hintEl.className = 'alert-hint';
    hintEl.textContent = hint;
    body.append(hintEl);
  }

  alert.append(icon, body);

  if (dismissible) {
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'alert-close';
    close.setAttribute('aria-label', 'Скрыть сообщение');
    close.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>';
    close.addEventListener('click', () => els.alertSlot.replaceChildren());
    alert.append(close);
  }

  els.alertSlot.append(alert);
}

function clearAlert() {
  els.alertSlot.replaceChildren();
}

function setLoading(isLoading) {
  loading = isLoading;
  els.card.classList.toggle('is-loading', isLoading);
  els.submit.disabled = isLoading;
  els.input.disabled = isLoading;
  els.tokenInput.disabled = isLoading;
  els.tokenHelpBtn.disabled = isLoading;
  els.modeButtons.forEach((button) => {
    button.disabled = isLoading;
  });
  els.submit.setAttribute('aria-busy', String(isLoading));
  els.submitLabel.textContent = isLoading ? 'Получаем игры…' : DEFAULT_SUBMIT_LABEL;
  els.result.classList.toggle('is-stale', isLoading && !els.result.hidden);
  updateCount();
}

/* ---------- проверка настроек ---------- */

async function checkConfig() {
  try {
    const response = await fetch('/api/config', { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error('config failed');
    const data = await response.json();

    els.keyStatus.hidden = false;

    if (data.hasApiKey) {
      els.keyStatus.classList.remove('is-warning');
      els.keyStatusText.textContent = 'Ключ Steam API найден';
    } else {
      els.keyStatus.classList.add('is-warning');
      els.keyStatusText.textContent = 'Ключ Steam API не задан';
      showAlert({
        variant: 'warning',
        title: 'Steam API Key не настроен.',
        hint: 'Откройте файл .env в папке проекта, укажите STEAM_API_KEY=ваш_ключ и перезапустите приложение (start.bat). Ключ можно получить на steamcommunity.com/dev/apikey.',
      });
    }
  } catch {
    // Если локальный сервер недоступен, об этом сообщит основная кнопка.
  }
}

/* ---------- режимы и токен ---------- */

function applyModeUi() {
  const isFamily = state.mode === 'family';

  els.modeButtons.forEach((button) => {
    const active = button.dataset.mode === state.mode;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  });

  els.tokenBlock.hidden = !isFamily;
  els.urlHint.innerHTML = isFamily ? URL_HINT_FAMILY : URL_HINT_PERSONAL;

  if (!isFamily) clearTokenInput();
}

function setMode(mode) {
  if (loading) return;

  const next = mode === 'family' ? 'family' : 'personal';
  if (state.mode === next) return;

  state.mode = next;
  applyModeUi();
  resetResult();
  updateFilter();
}

function clearTokenInput() {
  els.tokenInput.value = '';
  els.tokenClear.hidden = true;
}

function syncTokenClearButton() {
  els.tokenClear.hidden = els.tokenInput.value.length === 0;
}

function openTokenDialog() {
  if (typeof els.tokenDialog.showModal === 'function') {
    els.tokenDialog.showModal();
  } else {
    els.tokenDialog.setAttribute('open', '');
  }
}

function closeTokenDialog() {
  if (typeof els.tokenDialog.close === 'function' && els.tokenDialog.open) {
    els.tokenDialog.close();
  } else {
    els.tokenDialog.removeAttribute('open');
  }
}

function resetResult() {
  state.games = [];
  state.family = null;
  state.freeCount = 0;
  state.freeInfoAvailable = false;
  state.hideFree = false;
  state.availableOnly = true;
  state.edited = false;

  els.result.hidden = true;
  els.familyStats.hidden = true;
  els.gamesText.value = '';
  clearAlert();
  updateCount();
}

/* ---------- получение списка ---------- */

/**
 * Пересобирает текстовое поле из данных Steam с учётом активного фильтра.
 * Ручные правки при переключении фильтра сбрасываются — об этом сообщает тост.
 */
function renderGamesText() {
  const games = state.games;
  const visible = games.filter((game) => {
    if (state.mode === 'family') {
      return state.availableOnly ? game.playable !== false : true;
    }
    return state.hideFree ? game.isFree !== true : true;
  });

  els.gamesText.value = visible.map((game) => game.name).join('\n');
  els.gamesText.scrollTop = 0;

  if (visible.length === 0 && games.length > 0) {
    els.gamesText.placeholder = state.mode === 'family'
      ? 'Все игры семейной библиотеки сейчас недоступны для запуска — выключите «Только доступные для запуска»'
      : 'Все игры в библиотеке бесплатные и скрыты переключателем';
  } else {
    els.gamesText.placeholder = '';
  }

  updateCount();
}

/**
 * Подписи и доступность переключателей для текущего режима.
 */
function updateFilter() {
  if (state.mode === 'family') {
    const unavailable = state.games.filter((game) => game.playable === false).length;

    els.hideFreeLabel.hidden = true;
    els.hideFreeToggle.disabled = true;
    els.availableOnlyLabel.hidden = false;
    els.availableOnlyToggle.disabled = unavailable === 0;
    els.availableOnlyToggle.checked = unavailable > 0 && state.availableOnly;

    if (unavailable === 0) {
      els.filterNote.textContent = 'Все игры доступны для запуска';
      els.availableOnlyLabel.title = '';
    } else if (state.availableOnly) {
      els.filterNote.innerHTML = `Скрыто <strong>${unavailable}</strong> ${pluralUnavailable(unavailable)}`;
      els.availableOnlyLabel.title = 'В семейной библиотеке есть игры, которые сейчас нельзя запустить';
    } else {
      els.filterNote.innerHTML = `Показаны все игры · <strong>${unavailable}</strong> ${pluralUnavailable(unavailable)}`;
      els.availableOnlyLabel.title = 'Показать игры, которые сейчас недоступны для запуска';
    }
    return;
  }

  const canFilter = state.freeInfoAvailable && state.freeCount > 0;

  els.hideFreeLabel.hidden = false;
  els.availableOnlyLabel.hidden = true;
  els.hideFreeToggle.disabled = !canFilter;
  els.hideFreeToggle.checked = canFilter && state.hideFree;

  if (!state.freeInfoAvailable) {
    els.filterNote.textContent = 'Steam не отдал данные о бесплатных играх';
    els.hideFreeLabel.title = 'Не удалось определить, какие игры бесплатные: Steam вернул неполный ответ.';
  } else if (state.freeCount === 0) {
    els.filterNote.textContent = 'Бесплатных игр в библиотеке нет';
    els.hideFreeLabel.title = '';
  } else if (state.hideFree) {
    els.filterNote.innerHTML = `Скрыто <strong>${state.freeCount}</strong> ${pluralFree(state.freeCount)}`;
    els.hideFreeLabel.title = 'В списке остались только игры с лицензией';
  } else {
    els.filterNote.innerHTML = `<strong>${state.freeCount}</strong> ${pluralFree(state.freeCount)} в списке`;
    els.hideFreeLabel.title = 'Игры без лицензии: их можно купить и играть бесплатно (F2P)';
  }
}

function applyProfile(profile) {
  currentProfile = profile;

  const name = profile?.personaName || (profile?.vanity ? profile.vanity : 'Steam-профиль');
  els.profileName.textContent = name;
  els.profileId.textContent = profile?.steamId ? `SteamID ${profile.steamId}` : '';

  if (profile?.avatar) {
    els.avatar.src = profile.avatar;
    els.avatar.hidden = false;
    els.avatarFallback.hidden = true;
  } else {
    els.avatar.removeAttribute('src');
    els.avatar.hidden = true;
    els.avatarFallback.hidden = false;
  }

  els.profileLink.href = profile?.profileUrl || `https://steamcommunity.com/profiles/${profile?.steamId ?? ''}`;
}

function renderResult(data) {
  state.mode = 'personal';
  applyProfile(data.profile);

  // Данные об играх вместе с признаком «бесплатная».
  const games = Array.isArray(data.games) && data.games.length
    ? data.games
      .map((game) => ({
        name: typeof game?.name === 'string' ? game.name : '',
        isFree: typeof game?.isFree === 'boolean' ? game.isFree : null,
        playable: true,
        ownedByMe: true,
      }))
      .filter((game) => game.name)
    : (data.names ?? []).map((gameName) => ({
      name: gameName,
      isFree: null,
      playable: true,
      ownedByMe: true,
    }));

  state.games = games;
  state.hideFree = false;
  state.availableOnly = true;
  state.edited = false;
  state.family = null;
  state.freeCount = Number.isFinite(data.freeCount)
    ? data.freeCount
    : games.filter((game) => game.isFree === true).length;
  state.freeInfoAvailable = data.freeInfoAvailable !== false
    && games.some((game) => typeof game.isFree === 'boolean');

  els.familyStats.hidden = true;
  els.result.hidden = false;
  updateFilter();
  renderGamesText();
}

function renderFamilyResult(data) {
  state.mode = 'family';
  applyProfile(data.profile);

  const games = Array.isArray(data.games)
    ? data.games
      .map((game) => ({
        name: typeof game?.name === 'string' ? game.name : '',
        isFree: null,
        playable: game?.playable !== false,
        ownedByMe: game?.ownedByMe === true,
      }))
      .filter((game) => game.name)
    : [];

  state.games = games;
  state.hideFree = false;
  state.availableOnly = true;
  state.edited = false;
  state.freeCount = 0;
  state.freeInfoAvailable = false;

  const total = Number.isFinite(data.total) ? data.total : games.length;
  const personal = Number.isFinite(data.personalCount)
    ? data.personalCount
    : games.filter((game) => game.ownedByMe).length;
  const familyShared = Number.isFinite(data.familyCount) ? data.familyCount : total - personal;
  const unavailable = Number.isFinite(data.unavailableCount)
    ? data.unavailableCount
    : games.filter((game) => !game.playable).length;

  state.family = {
    total,
    personal,
    family: familyShared,
    unavailable,
    groupName: data.family?.name ?? null,
    memberCount: Number.isFinite(data.family?.memberCount) ? data.family.memberCount : null,
  };

  els.statTotal.textContent = String(total);
  els.statPersonal.textContent = String(personal);
  els.statFamily.textContent = String(familyShared);
  els.statUnavailable.textContent = String(unavailable);
  els.familyStats.hidden = false;

  els.result.hidden = false;
  updateFilter();
  renderGamesText();
}

async function parseResponse(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function fetchGames(profileUrl) {
  const response = await fetch('/api/games', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ profileUrl }),
  });

  const payload = await parseResponse(response);

  if (!response.ok) {
    const error = payload?.error ?? {};
    return {
      ok: false,
      code: error.code ?? null,
      variant: error.code === 'PROFILE_PRIVATE' ? 'warning' : 'error',
      title: error.message || `Локальный сервер ответил ошибкой ${response.status}.`,
      hint: error.hint || '',
    };
  }

  return { ok: true, data: payload };
}

async function fetchFamilyGames(profileUrl, webapiToken) {
  const body = { webapiToken };
  if (profileUrl) body.profileUrl = profileUrl;

  const response = await fetch('/api/family-games', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });

  const payload = await parseResponse(response);

  if (!response.ok) {
    const error = payload?.error ?? {};
    const softCodes = ['TOKEN_EXPIRED', 'TOKEN_INVALID', 'TOKEN_MALFORMED', 'NO_FAMILY_GROUP', 'EMPTY_FAMILY_LIBRARY'];
    return {
      ok: false,
      code: error.code ?? null,
      variant: softCodes.includes(error.code) ? 'warning' : 'error',
      title: error.message || `Локальный сервер ответил ошибкой ${response.status}.`,
      hint: error.hint || '',
    };
  }

  return { ok: true, data: payload };
}

const TOKEN_ERROR_CODES = ['TOKEN_EXPIRED', 'TOKEN_INVALID', 'TOKEN_MALFORMED'];

async function handleSubmit(event) {
  event.preventDefault();
  if (loading) return;

  const isFamily = state.mode === 'family';
  const profileUrl = els.input.value.trim();
  const token = els.tokenInput.value.trim();

  if (!isFamily && !profileUrl) {
    showAlert({
      variant: 'error',
      title: 'Вставьте ссылку на Steam-профиль.',
      hint: 'Например: https://steamcommunity.com/id/username/',
    });
    els.input.focus();
    return;
  }

  if (isFamily && !token) {
    showAlert({
      variant: 'error',
      title: 'Вставьте webapi_token из сессии Steam.',
      hint: 'Нажмите «Где получить токен?» рядом с полем — там пошаговая инструкция. Пароль и cookies не нужны.',
    });
    els.tokenInput.focus();
    return;
  }

  clearAlert();
  setLoading(true);

  try {
    const result = isFamily
      ? await fetchFamilyGames(profileUrl, token)
      : await fetchGames(profileUrl);

    if (!result.ok) {
      if (isFamily && TOKEN_ERROR_CODES.includes(result.code)) {
        // Просроченный или неверный токен не держим в поле.
        clearTokenInput();
        els.tokenInput.focus();
      }
      showAlert({ variant: result.variant, title: result.title, hint: result.hint });
      return;
    }

    if (isFamily) {
      renderFamilyResult(result.data);
      // Токен больше не нужен: он был использован только для этого запроса.
      clearTokenInput();
    } else {
      renderResult(result.data);
    }

    const count = currentListLines().length;
    showToast(`Готово: ${count} ${pluralGames(count)}`);
  } catch {
    showAlert({
      variant: 'error',
      title: 'Не удалось связаться с локальным сервером.',
      hint: 'Проверьте, что окно с приложением (start.bat) всё ещё открыто, и обновите страницу.',
    });
  } finally {
    setLoading(false);
  }
}

/* ---------- копирование и скачивание ---------- */

async function copyList() {
  const text = els.gamesText.value;
  if (!text.trim()) {
    showToast('Список пуст — нечего копировать', { error: true });
    return;
  }

  let copied = false;

  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = false;
    }
  }

  if (!copied) {
    // Резервный способ для браузеров без Clipboard API.
    const selectionStart = els.gamesText.selectionStart;
    const selectionEnd = els.gamesText.selectionEnd;
    els.gamesText.focus();
    els.gamesText.select();
    els.gamesText.setSelectionRange(0, text.length);
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    els.gamesText.setSelectionRange(selectionStart, selectionEnd);
  }

  if (!copied) {
    showToast('Браузер не разрешил копирование — выделите текст и нажмите Ctrl+C', { error: true });
    return;
  }

  // Визуальная обратная связь на кнопке.
  clearTimeout(copyTimer);
  els.copyBtn.classList.add('is-done');
  els.copyBtn.querySelector('.btn-label').textContent = 'Скопировано';
  copyTimer = setTimeout(() => {
    els.copyBtn.classList.remove('is-done');
    els.copyBtn.querySelector('.btn-label').textContent = COPY_LABEL;
  }, 1800);

  showToast('Список скопирован в буфер обмена');
}

function buildFileName() {
  const name = (currentProfile?.personaName || currentProfile?.vanity || currentProfile?.steamId || 'steam')
    .toString()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'steam';

  const date = new Date();
  const stamp = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');

  return `steam-games-${name}-${stamp}.txt`;
}

function downloadList() {
  const text = els.gamesText.value;
  if (!text.trim()) {
    showToast('Список пуст — нечего скачивать', { error: true });
    return;
  }

  // Список без технических изменений: тот же текст, что и в поле.
  const blob = new Blob([`${text.replace(/\s+$/, '')}\n`], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildFileName();
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  showToast('Файл TXT скачан');
}

/* ---------- события ---------- */

els.form.addEventListener('submit', handleSubmit);
els.copyBtn.addEventListener('click', copyList);
els.downloadBtn.addEventListener('click', downloadList);
els.gamesText.addEventListener('input', () => {
  state.edited = true;
  updateCount();
});

els.modeButtons.forEach((button) => {
  button.addEventListener('click', () => setMode(button.dataset.mode));
});

els.availableOnlyToggle.addEventListener('change', () => {
  const wasEdited = state.edited;

  state.availableOnly = els.availableOnlyToggle.checked;
  state.edited = false;

  updateFilter();
  renderGamesText();

  if (wasEdited) {
    showToast('Список пересобран из данных Steam');
  }
});

els.tokenInput.addEventListener('input', syncTokenClearButton);

els.tokenClear.addEventListener('click', () => {
  clearTokenInput();
  els.tokenInput.focus();
});

els.tokenHelpBtn.addEventListener('click', openTokenDialog);
els.tokenDialogClose.addEventListener('click', closeTokenDialog);
els.tokenDialogOk.addEventListener('click', closeTokenDialog);

els.tokenDialog.addEventListener('click', (event) => {
  if (event.target === els.tokenDialog) closeTokenDialog();
});

els.tokenDialog.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeTokenDialog();
  }
});

els.hideFreeToggle.addEventListener('change', () => {
  const wasEdited = state.edited;

  state.hideFree = els.hideFreeToggle.checked;
  state.edited = false;

  updateFilter();
  renderGamesText();

  if (wasEdited) {
    showToast('Список пересобран из данных Steam');
  }
});

// Если аватар не загрузился — показываем нейтральную заглушку.
els.avatar.addEventListener('error', () => {
  els.avatar.hidden = true;
  els.avatarFallback.hidden = false;
});

// Ctrl/Cmd + Enter — быстро получить игры (из любого поля формы).
for (const field of [els.input, els.tokenInput]) {
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      els.form.requestSubmit();
    }
  });
}

applyModeUi();
updateFilter();
updateCount();
syncTokenClearButton();
checkConfig();
