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

// Данные последнего ответа сервера и состояние фильтра бесплатных игр.
const state = {
  games: [],          // [{ name, isFree: true | false | null }]
  hideFree: false,
  freeCount: 0,
  freeInfoAvailable: false,
  edited: false,      // пользователь правил список вручную
};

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

/* ---------- получение списка ---------- */

/**
 * Пересобирает текстовое поле из данных Steam с учётом фильтра.
 * Ручные правки при переключении фильтра сбрасываются — об этом сообщает тост.
 */
function renderGamesText() {
  const games = state.games;
  const visible = state.hideFree
    ? games.filter((game) => game.isFree !== true)
    : games;

  els.gamesText.value = visible.map((game) => game.name).join('\n');
  els.gamesText.scrollTop = 0;
  els.gamesText.placeholder = visible.length === 0 && games.length > 0
    ? 'Все игры в библиотеке бесплатные и скрыты переключателем'
    : '';

  updateCount();
}

/**
 * Обновляет подпись и доступность переключателя «Скрыть бесплатные игры».
 */
function updateFilter() {
  const canFilter = state.freeInfoAvailable && state.freeCount > 0;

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

function renderResult(data) {
  currentProfile = data.profile;

  const name = data.profile?.personaName || (data.profile?.vanity ? data.profile.vanity : 'Steam-профиль');
  els.profileName.textContent = name;
  els.profileId.textContent = data.profile?.steamId ? `SteamID ${data.profile.steamId}` : '';

  if (data.profile?.avatar) {
    els.avatar.src = data.profile.avatar;
    els.avatar.hidden = false;
    els.avatarFallback.hidden = true;
  } else {
    els.avatar.removeAttribute('src');
    els.avatar.hidden = true;
    els.avatarFallback.hidden = false;
  }

  els.profileLink.href = data.profile?.profileUrl || `https://steamcommunity.com/profiles/${data.profile?.steamId ?? ''}`;

  // Данные об играх вместе с признаком «бесплатная».
  const games = Array.isArray(data.games) && data.games.length
    ? data.games
      .map((game) => ({
        name: typeof game?.name === 'string' ? game.name : '',
        isFree: typeof game?.isFree === 'boolean' ? game.isFree : null,
      }))
      .filter((game) => game.name)
    : (data.names ?? []).map((gameName) => ({ name: gameName, isFree: null }));

  state.games = games;
  state.hideFree = false;
  state.edited = false;
  state.freeCount = Number.isFinite(data.freeCount)
    ? data.freeCount
    : games.filter((game) => game.isFree === true).length;
  state.freeInfoAvailable = data.freeInfoAvailable !== false
    && games.some((game) => typeof game.isFree === 'boolean');

  els.result.hidden = false;
  updateFilter();
  renderGamesText();
}

async function fetchGames(profileUrl) {
  const response = await fetch('/api/games', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ profileUrl }),
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const error = payload?.error ?? {};
    return {
      ok: false,
      variant: error.code === 'PROFILE_PRIVATE' ? 'warning' : 'error',
      title: error.message || `Локальный сервер ответил ошибкой ${response.status}.`,
      hint: error.hint || '',
    };
  }

  return { ok: true, data: payload };
}

async function handleSubmit(event) {
  event.preventDefault();
  if (loading) return;

  const profileUrl = els.input.value.trim();

  if (!profileUrl) {
    showAlert({
      variant: 'error',
      title: 'Вставьте ссылку на Steam-профиль.',
      hint: 'Например: https://steamcommunity.com/id/username/',
    });
    els.input.focus();
    return;
  }

  clearAlert();
  setLoading(true);

  try {
    const result = await fetchGames(profileUrl);

    if (!result.ok) {
      showAlert({ variant: result.variant, title: result.title, hint: result.hint });
      return;
    }

    renderResult(result.data);

    showToast(`Готово: ${currentListLines().length} ${pluralGames(currentListLines().length)}`);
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

// Ctrl/Cmd + Enter — быстро получить игры.
els.input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    els.form.requestSubmit();
  }
});

updateCount();
checkConfig();
