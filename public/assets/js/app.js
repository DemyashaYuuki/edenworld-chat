const TOKEN_KEY = 'edenworld_token';
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
let appState = { currentUser: null, users: [], friendRequests: [], directMessages: [], globalMessages: [] };
let currentDmUserId = null;
let dmMedia = [];
let globalMedia = [];
let globalTimer = null;
let dmTimer = null;

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const esc = (value = '') => String(value).replace(/[&<>'"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]));
const token = () => localStorage.getItem(TOKEN_KEY) || '';
const setToken = value => localStorage.setItem(TOKEN_KEY, value);
const clearToken = () => localStorage.removeItem(TOKEN_KEY);
const isLoggedIn = () => Boolean(token());

function apiErrorText(code) {
  const map = {
    unauthorized: 'Нужно войти в аккаунт.',
    fill_required: 'Заполни все обязательные поля.',
    password_too_short: 'Пароль должен быть минимум 6 символов.',
    wrong_login: 'Неверный логин/e-mail или пароль.',
    email_used: 'Этот e-mail уже используется.',
    invalid_birthdate: 'Укажи корректную дату рождения.',
    age_restricted: 'Регистрация доступна только с 14 лет.',
    age_too_high: 'Уважаемый(-ая) дедушка (бабушка), вам вредно в таком возрасте сидеть за компьютером, отдохните.',
    current_password_wrong: 'Текущий пароль указан неверно.',
    request_exists: 'Заявка уже существует.',
    already_friends: 'Вы уже друзья.',
    not_friends: 'Личные сообщения доступны только между друзьями.',
    empty_message: 'Нельзя отправить пустое сообщение.'
  };
  return map[code] || 'Что-то пошло не так. Попробуй ещё раз.';
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) headers['Content-Type'] = headers['Content-Type'] || 'application/json';
  if (token()) headers.Authorization = `Bearer ${token()}`;
  const res = await fetch(path, { ...options, headers });
  let data = null;
  try { data = await res.json(); } catch (_err) { data = {}; }
  if (!res.ok) {
    const err = new Error(apiErrorText(data.error));
    err.code = data.error;
    err.data = data;
    throw err;
  }
  return data;
}

function avatar(user, size = '') {
  if (user?.avatar) return `<img class="avatar ${size}" src="${esc(user.avatar)}" alt="${esc(user.username || 'Аватар')}">`;
  const letter = (user?.username || '?').trim().charAt(0).toUpperCase() || '?';
  return `<span class="avatar ${size}">${esc(letter)}</span>`;
}

function userById(id) {
  return appState.users.find(u => String(u.id) === String(id)) || null;
}

function isFriend(a, b) {
  const user = userById(a) || appState.currentUser;
  return Boolean(user?.friends?.map(String).includes(String(b)));
}

function formatTime(ts) {
  return new Date(ts || Date.now()).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

async function bootstrap(silent = false) {
  if (!isLoggedIn()) return null;
  try {
    appState = await api('/api/bootstrap');
    renderHeader();
    return appState;
  } catch (err) {
    if (err.code === 'unauthorized') {
      clearToken();
      if (!silent) location.href = 'login.html';
    }
    return null;
  }
}

function requireAuth() {
  if (!isLoggedIn()) {
    location.href = `login.html?next=${encodeURIComponent(location.pathname.split('/').pop() || 'index.html')}`;
    return false;
  }
  return true;
}

function renderHeader() {
  const nav = $('#mainNav');
  if (!nav) return;
  const page = document.body.dataset.page || 'home';
  const logged = Boolean(appState.currentUser || isLoggedIn());
  nav.innerHTML = `
    <a class="${page === 'home' ? 'active' : ''}" href="index.html"><i class="bi bi-house"></i>Главная</a>
    <a class="${page === 'chat' ? 'active' : ''}" href="chat.html"><i class="bi bi-chat-square-text"></i>Общий чат</a>
    <a class="${page === 'friends' ? 'active' : ''}" href="friends.html"><i class="bi bi-people"></i>Друзья</a>
    <a class="${page === 'messenger' ? 'active' : ''}" href="messenger.html"><i class="bi bi-send"></i>Личка</a>
    ${logged ? `<a class="${page === 'settings' ? 'active' : ''}" href="settings.html"><i class="bi bi-gear"></i>Настройки</a><button id="logoutBtn"><i class="bi bi-box-arrow-right"></i>Выйти</button>` : `<a href="login.html"><i class="bi bi-box-arrow-in-right"></i>Войти</a><a class="primary-link" href="register.html"><i class="bi bi-person-plus"></i>Регистрация</a>`}
  `;
  $('#logoutBtn')?.addEventListener('click', () => { clearToken(); location.href = 'index.html'; });
}

function bindBaseUi() {
  $('#mobileToggle')?.addEventListener('click', () => $('#mainNav')?.classList.toggle('open'));
  $$('.copy-ip').forEach(btn => btn.addEventListener('click', async () => {
    await navigator.clipboard?.writeText('edenworld.gomc.fun');
    const old = btn.innerHTML;
    btn.innerHTML = '<i class="bi bi-check2"></i>';
    setTimeout(() => { btn.innerHTML = old; }, 1000);
  }));
}

function setMsg(id, text, ok = false) {
  const box = $(id);
  if (!box) return;
  box.textContent = text || '';
  box.className = `message ${text ? (ok ? 'ok' : 'err') : ''}`;
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    if (file.size > MAX_MEDIA_BYTES) return reject(new Error(`Файл ${file.name} слишком большой. Максимум 4 MB.`));
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, type: file.type || 'application/octet-stream', src: reader.result });
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.readAsDataURL(file);
  });
}

async function readFiles(input, target) {
  const files = [...(input.files || [])].slice(0, 5);
  const result = [];
  for (const file of files) result.push(await fileToBase64(file));
  target.splice(0, target.length, ...result);
}

function mediaHtml(media = []) {
  if (!media.length) return '';
  return `<div class="message-media">${media.map(file => {
    const src = esc(file.src || '');
    const name = esc(file.name || 'file');
    const type = file.type || '';
    if (type.startsWith('image/')) return `<img src="${src}" alt="${name}">`;
    if (type.startsWith('video/')) return `<video controls src="${src}"></video>`;
    if (type.startsWith('audio/')) return `<audio controls src="${src}"></audio>`;
    return `<a class="btn soft" download="${name}" href="${src}"><i class="bi bi-file-earmark"></i>${name}</a>`;
  }).join('')}</div>`;
}

function renderPreview(rootId, files, removeFn) {
  const root = $(rootId);
  if (!root) return;
  root.innerHTML = files.map((file, i) => `
    <div class="preview-item">
      ${String(file.type || '').startsWith('image/') ? `<img src="${esc(file.src)}" alt="">` : '<i class="bi bi-paperclip"></i>'}
      <span>${esc(file.name)}</span>
      <button type="button" data-remove="${i}"><i class="bi bi-x-lg"></i></button>
    </div>
  `).join('');
  $$('[data-remove]', root).forEach(btn => btn.addEventListener('click', () => removeFn(Number(btn.dataset.remove))));
}

function renderMessage(message) {
  const mine = String(message.from) === String(appState.currentUser?.id);
  const user = userById(message.from) || { username: 'Игрок' };
  return `<article class="message-row ${mine ? 'mine' : ''}">
    ${mine ? '' : avatar(user)}
    <div class="bubble">
      ${mine ? '' : `<header>${esc(user.username || 'Игрок')} ${user.minecraftNick ? `<span class="muted">@${esc(user.minecraftNick)}</span>` : ''}</header>`}
      ${mediaHtml(message.media)}
      ${message.text ? `<p>${esc(message.text)}</p>` : ''}
      <time>${formatTime(message.createdAt)}</time>
    </div>
    ${mine ? avatar(user) : ''}
  </article>`;
}

function renderOnlineList() {
  const root = $('#onlineList');
  if (!root) return;
  const users = [...appState.users].sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0)).slice(0, 12);
  root.innerHTML = users.length ? users.map(u => `<a class="user-pill" href="profile.html?id=${encodeURIComponent(u.id)}">${avatar(u)}<span><strong>${esc(u.username)}</strong><small>${u.minecraftNick ? '@' + esc(u.minecraftNick) : esc(u.role || 'Игрок')}</small></span></a>`).join('') : '<div class="empty">Пока нет зарегистрированных игроков.</div>';
}

async function initHome() {
  if (isLoggedIn()) await bootstrap(true);
  const name = appState.currentUser?.username || 'игрок';
  $('#homeUserName') && ($('#homeUserName').textContent = name);
  $('#homeAuthCta') && ($('#homeAuthCta').innerHTML = appState.currentUser
    ? '<a class="btn primary" href="chat.html"><i class="bi bi-chat-square-text"></i>Открыть чат EdenWorld</a><a class="btn soft" href="friends.html"><i class="bi bi-people"></i>Найти друзей</a>'
    : '<a class="btn primary" href="register.html"><i class="bi bi-person-plus"></i>Создать аккаунт</a><a class="btn soft" href="login.html"><i class="bi bi-box-arrow-in-right"></i>Войти</a>');
}

function initRegister() {
  $('#registerForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    setMsg('#registerMsg', '');
    const form = new FormData(e.currentTarget);
    if (form.get('password') !== form.get('confirmPassword')) return setMsg('#registerMsg', 'Пароли не совпадают.');
    try {
      const data = await api('/api/auth/register', { method: 'POST', body: JSON.stringify(Object.fromEntries(form.entries())) });
      setToken(data.token);
      location.href = 'chat.html';
    } catch (err) { setMsg('#registerMsg', err.message); }
  });
}

function initLogin() {
  $('#loginForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    setMsg('#loginMsg', '');
    const form = new FormData(e.currentTarget);
    try {
      const data = await api('/api/auth/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(form.entries())) });
      setToken(data.token);
      const next = new URLSearchParams(location.search).get('next') || 'chat.html';
      location.href = next;
    } catch (err) { setMsg('#loginMsg', err.message); }
  });
}

async function initGlobalChat() {
  if (!requireAuth()) return;
  await bootstrap();
  const messagesRoot = $('#messages');
  const render = () => {
    messagesRoot.innerHTML = appState.globalMessages.length ? appState.globalMessages.map(renderMessage).join('') : '<div class="empty">В общем чате пока тихо. Напиши первым!</div>';
    messagesRoot.scrollTop = messagesRoot.scrollHeight;
    renderOnlineList();
  };
  render();

  const updateGlobalPreview = () => renderPreview('#globalPreview', globalMedia, i => { globalMedia.splice(i, 1); updateGlobalPreview(); });
  $('#globalMedia')?.addEventListener('change', async e => {
    try { await readFiles(e.target, globalMedia); updateGlobalPreview(); }
    catch (err) { setMsg('#chatMsg', err.message); }
  });

  $('#globalForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const input = $('#globalInput');
    const text = input.value.trim();
    if (!text && !globalMedia.length) return;
    try {
      const data = await api('/api/chat/global', { method: 'POST', body: JSON.stringify({ text, media: globalMedia }) });
      appState.globalMessages = data.messages;
      appState.users = data.users;
      input.value = '';
      globalMedia = [];
      $('#globalMedia').value = '';
      updateGlobalPreview();
      render();
    } catch (err) { setMsg('#chatMsg', err.message); }
  });

  clearInterval(globalTimer);
  globalTimer = setInterval(async () => {
    try {
      const data = await api('/api/chat/global');
      appState.globalMessages = data.messages;
      appState.users = data.users;
      render();
    } catch (_err) {}
  }, 2500);
}

function requestStatus(userId) {
  if (String(userId) === String(appState.currentUser?.id)) return 'me';
  if (isFriend(appState.currentUser?.id, userId)) return 'friends';
  const req = appState.friendRequests.find(r => (String(r.from) === String(appState.currentUser?.id) && String(r.to) === String(userId)) || (String(r.to) === String(appState.currentUser?.id) && String(r.from) === String(userId)));
  if (!req) return 'none';
  return String(req.from) === String(appState.currentUser?.id) ? 'outgoing' : 'incoming';
}

function userRow(user) {
  const status = requestStatus(user.id);
  let actions = '';
  if (status === 'friends') actions = `<a class="btn primary" href="messenger.html?user=${encodeURIComponent(user.id)}"><i class="bi bi-send"></i>Написать</a><button class="btn danger" data-remove-friend="${esc(user.id)}"><i class="bi bi-person-dash"></i>Удалить</button>`;
  if (status === 'outgoing') actions = `<button class="btn soft" disabled><i class="bi bi-hourglass-split"></i>Заявка отправлена</button>`;
  if (status === 'incoming') actions = `<button class="btn primary" data-accept-from="${esc(user.id)}"><i class="bi bi-check2"></i>Принять</button><button class="btn soft" data-decline-from="${esc(user.id)}"><i class="bi bi-x-lg"></i>Отклонить</button>`;
  if (status === 'none') actions = `<button class="btn primary" data-add-friend="${esc(user.id)}"><i class="bi bi-person-plus"></i>Добавить</button>`;
  return `<article class="user-row">${avatar(user)}<div class="user-row-copy"><strong><a href="profile.html?id=${encodeURIComponent(user.id)}">${esc(user.username)}</a></strong><span>${user.minecraftNick ? '@' + esc(user.minecraftNick) + ' · ' : ''}${esc(user.bio || user.role || 'Игрок EdenWorld')}</span></div><div class="user-row-actions">${actions}</div></article>`;
}

async function refreshFriends() {
  const data = await api('/api/friends');
  appState.currentUser = data.me;
  appState.users = data.users;
  appState.friendRequests = data.friendRequests;
}

async function initFriends() {
  if (!requireAuth()) return;
  await bootstrap();
  const render = () => {
    const q = ($('#friendSearch')?.value || '').trim().toLowerCase();
    const users = appState.users.filter(u => String(u.id) !== String(appState.currentUser.id));
    const filtered = users.filter(u => !q || `${u.username} ${u.email} ${u.minecraftNick}`.toLowerCase().includes(q));
    const friends = users.filter(u => isFriend(appState.currentUser.id, u.id));
    const incoming = appState.friendRequests.filter(r => String(r.to) === String(appState.currentUser.id)).map(r => userById(r.from)).filter(Boolean);
    const outgoing = appState.friendRequests.filter(r => String(r.from) === String(appState.currentUser.id)).map(r => userById(r.to)).filter(Boolean);
    $('#friendsList').innerHTML = friends.length ? friends.map(userRow).join('') : '<div class="empty">Пока нет друзей. Найди игрока ниже и отправь заявку.</div>';
    $('#incomingList').innerHTML = incoming.length ? incoming.map(userRow).join('') : '<div class="empty">Входящих заявок нет.</div>';
    $('#outgoingList').innerHTML = outgoing.length ? outgoing.map(userRow).join('') : '<div class="empty">Исходящих заявок нет.</div>';
    $('#allUsers').innerHTML = filtered.length ? filtered.map(userRow).join('') : '<div class="empty">Игроки не найдены.</div>';
  };
  render();
  $('#friendSearch')?.addEventListener('input', render);
  document.addEventListener('click', async e => {
    const add = e.target.closest('[data-add-friend]');
    const acceptFrom = e.target.closest('[data-accept-from]');
    const declineFrom = e.target.closest('[data-decline-from]');
    const remove = e.target.closest('[data-remove-friend]');
    try {
      if (add) await api('/api/friends/request', { method: 'POST', body: JSON.stringify({ to: add.dataset.addFriend }) });
      if (acceptFrom) {
        const req = appState.friendRequests.find(r => String(r.from) === String(acceptFrom.dataset.acceptFrom) && String(r.to) === String(appState.currentUser.id));
        if (req) await api('/api/friends/accept', { method: 'POST', body: JSON.stringify({ requestId: req.id }) });
      }
      if (declineFrom) {
        const req = appState.friendRequests.find(r => String(r.from) === String(declineFrom.dataset.declineFrom) && String(r.to) === String(appState.currentUser.id));
        if (req) await api('/api/friends/decline', { method: 'POST', body: JSON.stringify({ requestId: req.id }) });
      }
      if (remove) await api(`/api/friends/${encodeURIComponent(remove.dataset.removeFriend)}`, { method: 'DELETE' });
      if (add || acceptFrom || declineFrom || remove) { await refreshFriends(); render(); }
    } catch (err) { setMsg('#friendsMsg', err.message); }
  });
}

function renderDmList() {
  const root = $('#dmList');
  if (!root) return;
  const friends = appState.users.filter(u => isFriend(appState.currentUser?.id, u.id));
  root.innerHTML = friends.length ? friends.map(u => {
    const msgs = appState.directMessages.filter(m => (String(m.from) === String(u.id) || String(m.to) === String(u.id)));
    const last = msgs[msgs.length - 1];
    return `<button class="chat-list-item ${String(currentDmUserId) === String(u.id) ? 'active' : ''}" data-open-dm="${esc(u.id)}">${avatar(u)}<span><strong>${esc(u.username)}</strong><small>${last ? esc(last.text || 'медиафайл') : 'Начать диалог'}</small></span></button>`;
  }).join('') : '<div class="empty">Личные сообщения появятся после добавления друзей.</div>';
}

async function openDm(userId) {
  currentDmUserId = String(userId || '');
  const user = userById(currentDmUserId);
  if (!user) return;
  $('#dmHeader').innerHTML = `<div class="chat-head-title">${avatar(user)}<div><strong>${esc(user.username)}</strong><div class="muted">Личная переписка EdenWorld</div></div></div><a class="btn soft" href="profile.html?id=${encodeURIComponent(user.id)}"><i class="bi bi-person"></i>Профиль</a>`;
  try {
    const data = await api(`/api/dm/${encodeURIComponent(currentDmUserId)}`);
    appState.directMessages = data.messages;
    appState.users = data.users;
    renderDmMessages();
    renderDmList();
    history.replaceState(null, '', `messenger.html?user=${encodeURIComponent(currentDmUserId)}`);
  } catch (err) { $('#dmMessages').innerHTML = `<div class="empty">${esc(err.message)}</div>`; }
}

function renderDmMessages() {
  const root = $('#dmMessages');
  if (!root || !currentDmUserId) return;
  root.innerHTML = appState.directMessages.length ? appState.directMessages.map(renderMessage).join('') : '<div class="empty">Диалог пуст. Напиши первое сообщение.</div>';
  root.scrollTop = root.scrollHeight;
}

async function initMessenger() {
  if (!requireAuth()) return;
  await bootstrap();
  renderDmList();
  const initial = new URLSearchParams(location.search).get('user');
  if (initial && isFriend(appState.currentUser.id, initial)) await openDm(initial);
  else $('#dmMessages').innerHTML = '<div class="empty">Выбери друга слева, чтобы открыть личную переписку.</div>';

  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-open-dm]');
    if (btn) openDm(btn.dataset.openDm);
  });
  const updateDmPreview = () => renderPreview('#dmPreview', dmMedia, i => { dmMedia.splice(i, 1); updateDmPreview(); });
  $('#dmMedia')?.addEventListener('change', async e => {
    try { await readFiles(e.target, dmMedia); updateDmPreview(); }
    catch (err) { setMsg('#dmMsg', err.message); }
  });
  $('#dmForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    if (!currentDmUserId) return;
    const input = $('#dmInput');
    const text = input.value.trim();
    if (!text && !dmMedia.length) return;
    try {
      const data = await api(`/api/dm/${encodeURIComponent(currentDmUserId)}`, { method: 'POST', body: JSON.stringify({ text, media: dmMedia }) });
      appState.directMessages = data.messages;
      appState.users = data.users;
      input.value = '';
      dmMedia = [];
      $('#dmMedia').value = '';
      updateDmPreview();
      renderDmMessages();
      renderDmList();
    } catch (err) { setMsg('#dmMsg', err.message); }
  });
  clearInterval(dmTimer);
  dmTimer = setInterval(() => { if (currentDmUserId) openDm(currentDmUserId); }, 3000);
}

async function initProfile() {
  if (!requireAuth()) return;
  await bootstrap();
  const id = new URLSearchParams(location.search).get('id') || appState.currentUser.id;
  const user = userById(id) || appState.currentUser;
  if (!user) return;
  const own = String(user.id) === String(appState.currentUser.id);
  $('#profileCard').innerHTML = `
    <div class="profile-head">${avatar(user)}<div><h2>${esc(user.username)}</h2><p class="muted">${user.minecraftNick ? '@' + esc(user.minecraftNick) + ' · ' : ''}${esc(user.role || 'Игрок EdenWorld')}</p><p>${esc(user.bio || 'Этот игрок пока не написал о себе.')}</p></div></div>
    <div class="profile-actions">${own ? '<a class="btn primary" href="settings.html"><i class="bi bi-gear"></i>Редактировать профиль</a>' : profileAction(user)}</div>
  `;
  $('#profileAddFriend')?.addEventListener('click', async () => {
    try { await api('/api/friends/request', { method: 'POST', body: JSON.stringify({ to: user.id }) }); await bootstrap(); await initProfile(); }
    catch (err) { setMsg('#profileMsg', err.message); }
  });
}


function profileAction(user) {
  const st = requestStatus(user.id);
  if (st === 'friends') return `<a class="btn primary" href="messenger.html?user=${encodeURIComponent(user.id)}"><i class="bi bi-send"></i>Написать</a>`;
  if (st === 'incoming') return `<a class="btn primary" href="friends.html"><i class="bi bi-person-check"></i>Принять заявку</a>`;
  if (st === 'outgoing') return `<button class="btn soft" disabled><i class="bi bi-hourglass-split"></i>Заявка отправлена</button>`;
  return `<button class="btn primary" id="profileAddFriend"><i class="bi bi-person-plus"></i>Добавить в друзья</button>`;
}

async function initSettings() {
  if (!requireAuth()) return;
  await bootstrap();
  const me = appState.currentUser;
  $('#username').value = me.username || '';
  $('#email').value = me.email || '';
  $('#minecraftNick').value = me.minecraftNick || '';
  $('#bio').value = me.bio || '';
  $('#avatarPreview').innerHTML = avatar(me);
  $('#avatarFile')?.addEventListener('change', async e => {
    try {
      const files = [];
      await readFiles(e.target, files);
      if (files[0]) {
        $('#avatarData').value = files[0].src;
        $('#avatarPreview').innerHTML = `<img class="avatar" src="${esc(files[0].src)}" alt="Аватар">`;
      }
    } catch (err) { setMsg('#settingsMsg', err.message); }
  });
  $('#profileForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget).entries());
    body.avatar = $('#avatarData').value || me.avatar || '';
    try {
      const data = await api('/api/me', { method: 'PUT', body: JSON.stringify(body) });
      appState.currentUser = data.user;
      setMsg('#settingsMsg', 'Профиль сохранён.', true);
      renderHeader();
    } catch (err) { setMsg('#settingsMsg', err.message); }
  });
  $('#passwordForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget).entries());
    if (body.newPassword !== body.confirmNewPassword) return setMsg('#passwordMsg', 'Новые пароли не совпадают.');
    try {
      await api('/api/auth/change-password', { method: 'POST', body: JSON.stringify(body) });
      e.currentTarget.reset();
      setMsg('#passwordMsg', 'Пароль изменён.', true);
    } catch (err) { setMsg('#passwordMsg', err.message); }
  });
}

async function initPage() {
  bindBaseUi();
  renderHeader();
  const page = document.body.dataset.page;
  if (page === 'home') await initHome();
  if (page === 'register') initRegister();
  if (page === 'login') initLogin();
  if (page === 'chat') await initGlobalChat();
  if (page === 'friends') await initFriends();
  if (page === 'messenger') await initMessenger();
  if (page === 'profile') await initProfile();
  if (page === 'settings') await initSettings();
}

document.addEventListener('DOMContentLoaded', initPage);
