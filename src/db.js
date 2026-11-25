const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'app.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT UNIQUE NOT NULL COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  user_note TEXT,
  admin_note TEXT,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending | approved | rejected | blocked
  session_token TEXT,
  created_at INTEGER NOT NULL,
  approved_at INTEGER,
  last_login_at INTEGER,
  last_ip TEXT
);
CREATE TABLE IF NOT EXISTS presentations (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  filename TEXT NOT NULL,
  original_name TEXT,
  size INTEGER,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS grants (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  presentation_id INTEGER NOT NULL REFERENCES presentations(id) ON DELETE CASCADE,
  expires_at INTEGER,               -- NULL = unlimited
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, presentation_id)
);
CREATE TABLE IF NOT EXISTS views (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  presentation_id INTEGER NOT NULL REFERENCES presentations(id) ON DELETE CASCADE,
  viewed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
`);

function getSetting(key, def = null) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : def;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, value == null ? null : String(value));
}

const randomToken = (bytes = 16) => crypto.randomBytes(bytes).toString('hex');

if (!getSetting('session_secret')) setSetting('session_secret', randomToken(32));
if (!getSetting('invite_code')) setSetting('invite_code', randomToken(8));
if (getSetting('registration_open') == null) setSetting('registration_open', '1');
if (getSetting('single_session') == null) setSetting('single_session', '1');
if (getSetting('site_title') == null) setSetting('site_title', 'מצגות');

module.exports = { db, getSetting, setSetting, randomToken, UPLOAD_DIR, DATA_DIR };
