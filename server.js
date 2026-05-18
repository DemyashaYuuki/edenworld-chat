require('dotenv').config();

const path = require('path');
const express = require('express');
const compression = require('compression');
const cors = require('cors');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createStore, id } = require('./src/store');

const app = express();
const store = createStore();
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_MESSAGES = 250;

app.set('trust proxy', 1);
app.use(compression());
app.use(cors());
app.use(express.json({ limit: '30mb' }));
app.use(express.urlencoded({ extended: true, limit: '30mb' }));
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

function signToken(user) {
  return jwt.sign({ sub: String(user.id), email: user.data?.email || user.emailLower }, JWT_SECRET, { expiresIn: '30d' });
}

function getToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return '';
}

function publicUser(user) {
  return store.publicUser(user);
}

async function optionalAuth(req, _res, next) {
  req.user = null;
  const token = getToken(req);
  if (!token) return next();
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = await store.findUserById(payload.sub);
    if (user) {
      req.user = user;
      await store.updateUserData(user.id, { lastSeenAt: Date.now() });
    }
  } catch (_err) {
    req.user = null;
  }
  return next();
}

async function requireAuth(req, res, next) {
  await optionalAuth(req, res, () => {});
  if (!req.user) return res.status(401).json({ error: 'unauthorized' });
  return next();
}

function validAge(birthdate) {
  const date = new Date(`${birthdate}T00:00:00`);
  if (!birthdate || Number.isNaN(date.getTime()) || date > new Date()) return { ok: false, code: 'invalid_birthdate' };
  const today = new Date();
  let age = today.getFullYear() - date.getFullYear();
  const month = today.getMonth() - date.getMonth();
  if (month < 0 || (month === 0 && today.getDate() < date.getDate())) age -= 1;
  if (age < 14) return { ok: false, code: 'age_restricted' };
  if (age > 120) return { ok: false, code: 'age_too_high' };
  return { ok: true, age };
}

function sanitizeText(value, limit = 4000) {
  return String(value || '').replace(/\u0000/g, '').trim().slice(0, limit);
}

function publicMessage(message) {
  return {
    id: String(message.id),
    from: String(message.from),
    to: message.to ? String(message.to) : null,
    pair: message.pair || null,
    text: message.text || '',
    media: Array.isArray(message.media) ? message.media.slice(0, 5) : [],
    createdAt: message.createdAt || Date.now()
  };
}

function pairId(a, b) {
  return [String(a), String(b)].sort().join('::');
}

async function usersById() {
  const list = await store.listUsers();
  return new Map(list.map(u => [String(u.id), u]));
}

async function areFriends(a, b) {
  const user = publicUser(await store.findUserById(a));
  return Boolean(user && user.friends.map(String).includes(String(b)));
}

async function addFriend(a, b) {
  const ua = publicUser(await store.findUserById(a));
  const ub = publicUser(await store.findUserById(b));
  if (!ua || !ub) return false;
  await store.updateUserData(a, { friends: [...new Set([...ua.friends.map(String), String(b)])] });
  await store.updateUserData(b, { friends: [...new Set([...ub.friends.map(String), String(a)])] });
  return true;
}

async function removeFriend(a, b) {
  const ua = publicUser(await store.findUserById(a));
  const ub = publicUser(await store.findUserById(b));
  if (ua) await store.updateUserData(a, { friends: ua.friends.map(String).filter(x => x !== String(b)) });
  if (ub) await store.updateUserData(b, { friends: ub.friends.map(String).filter(x => x !== String(a)) });
}

async function bootstrapFor(userId) {
  const users = await store.listUsers();
  const requests = await store.getStateValue('friendRequests');
  const directMessages = await store.getStateValue('directMessages');
  const globalMessages = await store.getStateValue('globalMessages');
  return {
    currentUser: userId ? publicUser(await store.findUserById(userId)) : null,
    users,
    friendRequests: requests.filter(r => String(r.from) === String(userId) || String(r.to) === String(userId)),
    directMessages: directMessages.filter(m => String(m.from) === String(userId) || String(m.to) === String(userId)).map(publicMessage).slice(-MAX_MESSAGES),
    globalMessages: globalMessages.map(publicMessage).slice(-MAX_MESSAGES)
  };
}

app.get('/api/health', async (_req, res) => {
  res.json({ ok: true, storage: store.name, app: 'edenworld-portal' });
});

app.get('/api/bootstrap', requireAuth, async (req, res) => {
  res.json(await bootstrapFor(req.user.id));
});

app.get('/api/me', requireAuth, async (req, res) => {
  res.json({ user: publicUser(await store.findUserById(req.user.id)) });
});

app.put('/api/me', requireAuth, async (req, res) => {
  const username = sanitizeText(req.body?.username, 40);
  const email = sanitizeText(req.body?.email, 120).toLowerCase();
  const avatar = sanitizeText(req.body?.avatar, 200000);
  const bio = sanitizeText(req.body?.bio, 600);
  const minecraftNick = sanitizeText(req.body?.minecraftNick, 32);

  if (!username || !email) return res.status(400).json({ error: 'fill_required' });
  const existingEmail = await store.findUserByEmail(email);
  if (existingEmail && String(existingEmail.id) !== String(req.user.id)) return res.status(409).json({ error: 'email_used' });

  const user = await store.updateUserData(req.user.id, { username, email, avatar, bio, minecraftNick });
  res.json({ user: publicUser(user) });
});

app.get('/api/users', requireAuth, async (req, res) => {
  const q = sanitizeText(req.query?.q, 80).toLowerCase();
  let users = await store.listUsers();
  if (q) users = users.filter(u => `${u.username} ${u.email} ${u.minecraftNick}`.toLowerCase().includes(q));
  res.json({ users });
});

app.post('/api/auth/register', async (req, res) => {
  const username = sanitizeText(req.body?.username, 40);
  const email = sanitizeText(req.body?.email, 120).toLowerCase();
  const birthdate = sanitizeText(req.body?.birthdate, 20);
  const password = String(req.body?.password || '');
  const avatar = sanitizeText(req.body?.avatar, 200000);

  if (!username || !email || !birthdate || !password) return res.status(400).json({ error: 'fill_required' });
  if (password.length < 6) return res.status(400).json({ error: 'password_too_short' });
  const age = validAge(birthdate);
  if (!age.ok) return res.status(400).json({ error: age.code });
  if (await store.findUserByEmail(email)) return res.status(409).json({ error: 'email_used' });

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await store.createUser({ username, email, birthdate, avatar, passwordHash });
  const token = signToken(user);
  res.status(201).json({ token, user: publicUser(user) });
});

app.post('/api/auth/login', async (req, res) => {
  const identity = sanitizeText(req.body?.identity, 120).toLowerCase();
  const password = String(req.body?.password || '');
  if (!identity || !password) return res.status(400).json({ error: 'fill_required' });

  const user = await store.findUserByIdentity(identity);
  if (!user || !(await bcrypt.compare(password, user.passwordHash || ''))) {
    return res.status(401).json({ error: 'wrong_login' });
  }

  const token = signToken(user);
  res.json({ token, user: publicUser(user) });
});

app.post('/api/auth/change-password', requireAuth, async (req, res) => {
  const oldPassword = String(req.body?.oldPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (!(await bcrypt.compare(oldPassword, req.user.passwordHash || ''))) return res.status(400).json({ error: 'current_password_wrong' });
  if (newPassword.length < 6) return res.status(400).json({ error: 'password_too_short' });
  await store.updatePassword(req.user.id, await bcrypt.hash(newPassword, 10));
  res.json({ ok: true });
});

app.get('/api/friends', requireAuth, async (req, res) => {
  const users = await store.listUsers();
  const me = publicUser(await store.findUserById(req.user.id));
  const requests = (await store.getStateValue('friendRequests')).filter(r => String(r.from) === String(req.user.id) || String(r.to) === String(req.user.id));
  res.json({ me, users, friendRequests: requests });
});

app.post('/api/friends/request', requireAuth, async (req, res) => {
  const to = String(req.body?.to || '');
  if (!to || to === String(req.user.id)) return res.status(400).json({ error: 'bad_target' });
  const target = await store.findUserById(to);
  if (!target) return res.status(404).json({ error: 'user_not_found' });
  if (await areFriends(req.user.id, to)) return res.status(409).json({ error: 'already_friends' });

  let requests = await store.getStateValue('friendRequests');
  const duplicate = requests.find(r =>
    (String(r.from) === String(req.user.id) && String(r.to) === to) ||
    (String(r.from) === to && String(r.to) === String(req.user.id))
  );
  if (duplicate) return res.status(409).json({ error: 'request_exists' });

  requests.push({ id: id(), from: String(req.user.id), to, createdAt: Date.now() });
  requests = await store.setStateValue('friendRequests', requests);
  res.status(201).json({ friendRequests: requests.filter(r => String(r.from) === String(req.user.id) || String(r.to) === String(req.user.id)) });
});

app.post('/api/friends/accept', requireAuth, async (req, res) => {
  const requestId = String(req.body?.requestId || '');
  let requests = await store.getStateValue('friendRequests');
  const request = requests.find(r => String(r.id) === requestId && String(r.to) === String(req.user.id));
  if (!request) return res.status(404).json({ error: 'request_not_found' });
  await addFriend(request.from, request.to);
  requests = requests.filter(r => String(r.id) !== requestId);
  await store.setStateValue('friendRequests', requests);
  res.json(await bootstrapFor(req.user.id));
});

app.post('/api/friends/decline', requireAuth, async (req, res) => {
  const requestId = String(req.body?.requestId || '');
  let requests = await store.getStateValue('friendRequests');
  const request = requests.find(r => String(r.id) === requestId && (String(r.to) === String(req.user.id) || String(r.from) === String(req.user.id)));
  if (!request) return res.status(404).json({ error: 'request_not_found' });
  requests = requests.filter(r => String(r.id) !== requestId);
  await store.setStateValue('friendRequests', requests);
  res.json(await bootstrapFor(req.user.id));
});

app.delete('/api/friends/:id', requireAuth, async (req, res) => {
  const otherId = String(req.params.id || '');
  if (!otherId || otherId === String(req.user.id)) return res.status(400).json({ error: 'bad_target' });
  await removeFriend(req.user.id, otherId);
  res.json(await bootstrapFor(req.user.id));
});

app.get('/api/chat/global', requireAuth, async (_req, res) => {
  const messages = (await store.getStateValue('globalMessages')).map(publicMessage).slice(-MAX_MESSAGES);
  const users = await store.listUsers();
  res.json({ messages, users });
});

app.post('/api/chat/global', requireAuth, async (req, res) => {
  const text = sanitizeText(req.body?.text, 1200);
  const media = Array.isArray(req.body?.media) ? req.body.media.slice(0, 3) : [];
  if (!text && !media.length) return res.status(400).json({ error: 'empty_message' });
  let messages = await store.getStateValue('globalMessages');
  messages.push(publicMessage({ id: id(), from: String(req.user.id), text, media, createdAt: Date.now() }));
  messages = messages.slice(-MAX_MESSAGES);
  await store.setStateValue('globalMessages', messages);
  res.status(201).json({ messages, users: await store.listUsers() });
});

app.get('/api/dm/:userId', requireAuth, async (req, res) => {
  const otherId = String(req.params.userId || '');
  if (!(await areFriends(req.user.id, otherId))) return res.status(403).json({ error: 'not_friends' });
  const pair = pairId(req.user.id, otherId);
  const messages = (await store.getStateValue('directMessages')).filter(m => m.pair === pair).map(publicMessage).slice(-MAX_MESSAGES);
  res.json({ messages, users: await store.listUsers() });
});

app.post('/api/dm/:userId', requireAuth, async (req, res) => {
  const otherId = String(req.params.userId || '');
  if (!(await areFriends(req.user.id, otherId))) return res.status(403).json({ error: 'not_friends' });
  const text = sanitizeText(req.body?.text, 1500);
  const media = Array.isArray(req.body?.media) ? req.body.media.slice(0, 5) : [];
  if (!text && !media.length) return res.status(400).json({ error: 'empty_message' });
  const pair = pairId(req.user.id, otherId);
  let messages = await store.getStateValue('directMessages');
  messages.push(publicMessage({ id: id(), pair, from: String(req.user.id), to: otherId, text, media, createdAt: Date.now() }));
  messages = messages.slice(-1000);
  await store.setStateValue('directMessages', messages);
  res.status(201).json({ messages: messages.filter(m => m.pair === pair).map(publicMessage).slice(-MAX_MESSAGES), users: await store.listUsers() });
});

app.use(express.static(PUBLIC_DIR, { extensions: ['html'], maxAge: '1h' }));

app.get('*', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

store.init().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EdenWorld portal running on http://localhost:${PORT}`);
    console.log(`Storage: ${store.name}`);
  });
}).catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
