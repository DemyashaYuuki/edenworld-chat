const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');

const DEFAULT_STATE = {
  friendRequests: [],
  directMessages: [],
  globalMessages: []
};

function id() {
  return `${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeUserForStorage(input = {}, previous = {}) {
  const prevData = previous.data || previous || {};
  const friends = Array.isArray(input.friends)
    ? input.friends
    : (Array.isArray(prevData.friends) ? prevData.friends : []);

  return {
    id: String(input.id || previous.id || prevData.id || id()),
    username: String(input.username ?? prevData.username ?? '').trim(),
    email: String(input.email ?? prevData.email ?? '').trim().toLowerCase(),
    birthdate: String(input.birthdate ?? prevData.birthdate ?? ''),
    avatar: String(input.avatar ?? prevData.avatar ?? ''),
    bio: String(input.bio ?? prevData.bio ?? ''),
    role: String(input.role ?? prevData.role ?? 'Игрок'),
    minecraftNick: String(input.minecraftNick ?? prevData.minecraftNick ?? ''),
    friends: [...new Set(friends.map(String).filter(Boolean))],
    createdAt: input.createdAt || prevData.createdAt || Date.now(),
    lastSeenAt: input.lastSeenAt || prevData.lastSeenAt || Date.now()
  };
}

function publicUser(user) {
  if (!user) return null;
  const data = user.data || user;
  return {
    id: String(user.id || data.id),
    username: data.username || '',
    email: data.email || '',
    birthdate: data.birthdate || '',
    avatar: data.avatar || '',
    bio: data.bio || '',
    role: data.role || 'Игрок',
    minecraftNick: data.minecraftNick || '',
    friends: Array.isArray(data.friends) ? data.friends.map(String) : [],
    createdAt: data.createdAt || null,
    lastSeenAt: data.lastSeenAt || null
  };
}

class JsonStore {
  constructor() {
    this.name = 'json-file';
    this.file = path.join(__dirname, '..', 'data', 'db.json');
    this.db = { users: [], ...clone(DEFAULT_STATE) };
  }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.db = { users: [], ...clone(DEFAULT_STATE), ...parsed };
      await this.save();
    } catch (_err) {
      await this.save();
    }
  }

  async save() {
    await fs.writeFile(this.file, JSON.stringify(this.db, null, 2));
  }

  publicUser(user) { return publicUser(user); }

  async listUsers() {
    return this.db.users.map(publicUser);
  }

  async createUser({ username, email, birthdate, avatar, passwordHash }) {
    const data = normalizeUserForStorage({ username, email, birthdate, avatar });
    const user = {
      id: data.id,
      passwordHash,
      emailLower: data.email.toLowerCase(),
      usernameLower: data.username.toLowerCase(),
      data
    };
    this.db.users.push(user);
    await this.save();
    return user;
  }

  async findUserById(userId) {
    return this.db.users.find(u => String(u.id) === String(userId)) || null;
  }

  async findUserByEmail(email) {
    const e = String(email || '').trim().toLowerCase();
    return this.db.users.find(u => (u.emailLower || u.data?.email || '').toLowerCase() === e) || null;
  }

  async findUserByIdentity(identity) {
    const value = String(identity || '').trim().toLowerCase();
    return this.db.users.find(u =>
      (u.emailLower || '').toLowerCase() === value ||
      (u.usernameLower || '').toLowerCase() === value ||
      (u.data?.username || '').toLowerCase() === value
    ) || null;
  }

  async updateUserData(userId, patch) {
    const user = await this.findUserById(userId);
    if (!user) return null;
    const data = normalizeUserForStorage({ ...user.data, ...patch, id: user.id }, user);
    user.data = data;
    user.emailLower = data.email.toLowerCase();
    user.usernameLower = data.username.toLowerCase();
    await this.save();
    return user;
  }

  async updatePassword(userId, passwordHash) {
    const user = await this.findUserById(userId);
    if (!user) return null;
    user.passwordHash = passwordHash;
    await this.save();
    return user;
  }

  async getStateValue(key) {
    return clone(this.db[key] || []);
  }

  async setStateValue(key, value) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_STATE, key)) throw new Error(`Unknown state key: ${key}`);
    this.db[key] = Array.isArray(value) ? value : [];
    await this.save();
    return clone(this.db[key]);
  }
}

class PostgresStore {
  constructor() {
    this.name = 'postgres';
    this.pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_URL && !process.env.DATABASE_URL.includes('localhost') ? { rejectUnauthorized: false } : false
    });
  }

  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS app_users (
        id TEXT PRIMARY KEY,
        email_lower TEXT UNIQUE NOT NULL,
        username_lower TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS app_state (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL
      );
    `);
    for (const [key, value] of Object.entries(DEFAULT_STATE)) {
      await this.pool.query(
        'INSERT INTO app_state(key, value) VALUES($1, $2::jsonb) ON CONFLICT (key) DO NOTHING',
        [key, JSON.stringify(value)]
      );
    }
  }

  publicUser(user) { return publicUser(user); }

  rowToUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      emailLower: row.email_lower,
      usernameLower: row.username_lower,
      passwordHash: row.password_hash,
      data: row.data
    };
  }

  async listUsers() {
    const { rows } = await this.pool.query('SELECT id, email_lower, username_lower, password_hash, data FROM app_users ORDER BY created_at ASC');
    return rows.map(r => publicUser(this.rowToUser(r)));
  }

  async createUser({ username, email, birthdate, avatar, passwordHash }) {
    const data = normalizeUserForStorage({ username, email, birthdate, avatar });
    await this.pool.query(
      'INSERT INTO app_users(id, email_lower, username_lower, password_hash, data) VALUES($1, $2, $3, $4, $5::jsonb)',
      [data.id, data.email.toLowerCase(), data.username.toLowerCase(), passwordHash, JSON.stringify(data)]
    );
    return this.findUserById(data.id);
  }

  async findUserById(userId) {
    const { rows } = await this.pool.query('SELECT id, email_lower, username_lower, password_hash, data FROM app_users WHERE id=$1', [String(userId)]);
    return this.rowToUser(rows[0]);
  }

  async findUserByEmail(email) {
    const { rows } = await this.pool.query('SELECT id, email_lower, username_lower, password_hash, data FROM app_users WHERE email_lower=$1', [String(email || '').trim().toLowerCase()]);
    return this.rowToUser(rows[0]);
  }

  async findUserByIdentity(identity) {
    const value = String(identity || '').trim().toLowerCase();
    const { rows } = await this.pool.query(
      'SELECT id, email_lower, username_lower, password_hash, data FROM app_users WHERE email_lower=$1 OR username_lower=$1 LIMIT 1',
      [value]
    );
    return this.rowToUser(rows[0]);
  }

  async updateUserData(userId, patch) {
    const user = await this.findUserById(userId);
    if (!user) return null;
    const data = normalizeUserForStorage({ ...user.data, ...patch, id: user.id }, user);
    await this.pool.query(
      'UPDATE app_users SET email_lower=$2, username_lower=$3, data=$4::jsonb WHERE id=$1',
      [String(userId), data.email.toLowerCase(), data.username.toLowerCase(), JSON.stringify(data)]
    );
    return this.findUserById(userId);
  }

  async updatePassword(userId, passwordHash) {
    await this.pool.query('UPDATE app_users SET password_hash=$2 WHERE id=$1', [String(userId), passwordHash]);
    return this.findUserById(userId);
  }

  async getStateValue(key) {
    const { rows } = await this.pool.query('SELECT value FROM app_state WHERE key=$1', [key]);
    return rows[0]?.value ?? [];
  }

  async setStateValue(key, value) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_STATE, key)) throw new Error(`Unknown state key: ${key}`);
    await this.pool.query(
      'INSERT INTO app_state(key, value) VALUES($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value',
      [key, JSON.stringify(Array.isArray(value) ? value : [])]
    );
    return this.getStateValue(key);
  }
}

function createStore() {
  return process.env.DATABASE_URL ? new PostgresStore() : new JsonStore();
}

module.exports = { createStore, id };
