process.env.TZ = process.env.TZ || 'Asia/Jerusalem';

const path = require('path');
const fs = require('fs');
const express = require('express');
const cookieSession = require('cookie-session');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const { db, getSetting, randomToken, UPLOAD_DIR } = require('./db');
const util = require('./util');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));

app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'"],
      'worker-src': ["'self'", 'blob:'],
      'img-src': ["'self'", 'data:', 'blob:'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
      'upgrade-insecure-requests': process.env.NODE_ENV === 'production' ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'same-origin' },
}));

app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(cookieSession({
  name: 'mp_sess',
  keys: [process.env.SESSION_SECRET || getSetting('session_secret')],
  httpOnly: true,
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
  maxAge: 30 * util.DAY,
}));

// Basic CSRF protection: reject cross-site POSTs
app.use((req, res, next) => {
  if (req.method !== 'POST') return next();
  const origin = req.get('origin') || req.get('referer');
  if (!origin) return next();
  try {
    if (new URL(origin).host !== req.get('host')) return res.status(403).send('Forbidden');
  } catch { return res.status(403).send('Forbidden'); }
  next();
});

app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1d' }));
const PDFJS = path.join(__dirname, '..', 'node_modules', 'pdfjs-dist');
app.use('/static/pdfjs', express.static(path.join(PDFJS, 'build'), { maxAge: '7d' }));
app.use('/static/pdfjs-fonts', express.static(path.join(PDFJS, 'standard_fonts'), { maxAge: '7d' }));
app.use('/static/pdfjs-cmaps', express.static(path.join(PDFJS, 'cmaps'), { maxAge: '7d' }));

// Load current identity + template locals
app.use((req, res, next) => {
  res.locals.util = util;
  res.locals.siteTitle = getSetting('site_title', 'מצגות');
  res.locals.flash = req.session.flash || null;
  if (req.session.flash) req.session.flash = null;
  res.locals.me = null;
  res.locals.isAdmin = false;

  if (req.session.adminId) {
    const admin = db.prepare('SELECT id, username FROM admins WHERE id = ?').get(req.session.adminId);
    if (admin) { req.admin = admin; res.locals.isAdmin = true; res.locals.me = { name: admin.username }; }
    else req.session.adminId = null;
  } else if (req.session.userId) {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
    const singleSession = getSetting('single_session') === '1';
    if (user && user.status === 'approved' && (!singleSession || user.session_token === req.session.token)) {
      req.user = user;
      res.locals.me = { name: user.full_name };
    } else {
      if (user && singleSession && user.session_token !== req.session.token) {
        res.locals.flash = { type: 'error', msg: 'החשבון התחבר ממכשיר אחר, ולכן נותקת.' };
      }
      req.session.userId = null;
    }
  }
  next();
});

const flash = (req, type, msg) => { req.session.flash = { type, msg }; };
app.locals.flash = flash;

const requireAdmin = (req, res, next) => (req.admin ? next() : res.redirect('/login'));
const requireUser = (req, res, next) => (req.user ? next() : res.redirect('/login'));

// ---------- simple login rate limiter ----------
const attempts = new Map();
function tooManyAttempts(key) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || now - rec.first > 15 * 60000) return false;
  return rec.count >= 10;
}
function recordFailure(key) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (!rec || now - rec.first > 15 * 60000) attempts.set(key, { first: now, count: 1 });
  else rec.count++;
}

// ---------- setup (first admin) ----------
const hasAdmin = () => !!db.prepare('SELECT 1 FROM admins LIMIT 1').get();

(function bootstrapAdminFromEnv() {
  const u = process.env.ADMIN_USERNAME, p = process.env.ADMIN_PASSWORD;
  if (u && p && !hasAdmin()) {
    db.prepare('INSERT INTO admins(username, password_hash, created_at) VALUES(?,?,?)')
      .run(u, bcrypt.hashSync(p, 10), Date.now());
    console.log(`Admin "${u}" created from environment variables.`);
  }
})();

app.use((req, res, next) => {
  if (!hasAdmin() && !req.path.startsWith('/setup') && !req.path.startsWith('/static')) return res.redirect('/setup');
  next();
});

app.get('/setup', (req, res) => {
  if (hasAdmin()) return res.redirect('/login');
  res.render('setup', { error: null });
});
app.post('/setup', (req, res) => {
  if (hasAdmin()) return res.redirect('/login');
  const { username, password, password2 } = req.body;
  if (!username || !password || password.length < 8) return res.render('setup', { error: 'יש להזין שם משתמש וסיסמה באורך 8 תווים לפחות.' });
  if (password !== password2) return res.render('setup', { error: 'הסיסמאות אינן תואמות.' });
  const info = db.prepare('INSERT INTO admins(username, password_hash, created_at) VALUES(?,?,?)')
    .run(username.trim(), bcrypt.hashSync(password, 10), Date.now());
  req.session.adminId = info.lastInsertRowid;
  flash(req, 'success', 'חשבון המנהל נוצר. ברוך הבא!');
  res.redirect('/admin');
});

// ---------- auth ----------
app.get('/', (req, res) => res.redirect(req.admin ? '/admin' : req.user ? '/my' : '/login'));

app.get('/login', (req, res) => {
  if (req.admin) return res.redirect('/admin');
  if (req.user) return res.redirect('/my');
  res.render('login', { error: null, username: '' });
});

app.post('/login', (req, res) => {
  const username = (req.body.username || '').trim();
  const password = req.body.password || '';
  const key = `${req.ip}|${username.toLowerCase()}`;
  const fail = (error) => { recordFailure(key); res.status(401).render('login', { error, username }); };
  if (tooManyAttempts(key)) return res.status(429).render('login', { error: 'יותר מדי ניסיונות. נסה שוב בעוד 15 דקות.', username });

  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  if (admin && bcrypt.compareSync(password, admin.password_hash)) {
    req.session = { adminId: admin.id };
    return res.redirect('/admin');
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) return fail('שם משתמש או סיסמה שגויים.');
  if (user.status === 'pending') return res.render('message', { title: 'ממתין לאישור', text: 'ההרשמה שלך התקבלה ומחכה לאישור המנהל. ברגע שתאושר תוכל להתחבר ולצפות במצגות.' });
  if (user.status === 'rejected') return res.render('message', { title: 'הבקשה לא אושרה', text: 'בקשת ההרשמה שלך לא אושרה. לפרטים נוספים פנה למנהל.' });
  if (user.status === 'blocked') return res.render('message', { title: 'החשבון חסום', text: 'הגישה לחשבון זה הושבתה. לפרטים נוספים פנה למנהל.' });

  const token = randomToken();
  db.prepare('UPDATE users SET session_token = ?, last_login_at = ?, last_ip = ? WHERE id = ?').run(token, Date.now(), req.ip, user.id);
  req.session = { userId: user.id, token };
  res.redirect('/my');
});

app.post('/logout', (req, res) => { req.session = null; res.redirect('/login'); });

// ---------- registration via invite link ----------
function registrationAllowed(code) {
  return getSetting('registration_open') === '1' && code && code === getSetting('invite_code');
}

app.get('/register/:code', (req, res) => {
  if (!registrationAllowed(req.params.code)) return res.status(404).render('message', { title: 'הקישור אינו פעיל', text: 'קישור ההרשמה אינו בתוקף. פנה למנהל לקבלת קישור חדש.' });
  res.render('register', { code: req.params.code, error: null, form: {} });
});

app.post('/register/:code', (req, res) => {
  const code = req.params.code;
  if (!registrationAllowed(code)) return res.status(404).render('message', { title: 'הקישור אינו פעיל', text: 'קישור ההרשמה אינו בתוקף.' });
  const form = {
    full_name: (req.body.full_name || '').trim().slice(0, 100),
    username: (req.body.username || '').trim().slice(0, 50),
    email: (req.body.email || '').trim().slice(0, 120),
    phone: (req.body.phone || '').trim().slice(0, 30),
    user_note: (req.body.user_note || '').trim().slice(0, 1000),
  };
  const { password = '', password2 = '' } = req.body;
  const err = (error) => res.status(400).render('register', { code, error, form });
  if (!form.full_name) return err('יש להזין שם מלא.');
  if (!/^[\p{L}\p{N}._-]{3,50}$/u.test(form.username)) return err('שם משתמש: 3 תווים לפחות, אותיות, ספרות, נקודה, מקף או קו תחתון בלבד.');
  if (password.length < 6) return err('הסיסמה צריכה להכיל 6 תווים לפחות.');
  if (password !== password2) return err('הסיסמאות אינן תואמות.');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(form.username) || db.prepare('SELECT 1 FROM admins WHERE username = ?').get(form.username)) {
    return err('שם המשתמש תפוס, בחר שם אחר.');
  }
  db.prepare(`INSERT INTO users(username, password_hash, full_name, email, phone, user_note, status, created_at)
              VALUES(?,?,?,?,?,?, 'pending', ?)`)
    .run(form.username, bcrypt.hashSync(password, 10), form.full_name, form.email, form.phone, form.user_note, Date.now());
  res.render('message', { title: 'ההרשמה התקבלה', text: 'הפרטים נשלחו למנהל. לאחר שהבקשה תאושר תוכל להתחבר עם שם המשתמש והסיסמה שבחרת.', link: { href: '/login', label: 'למסך ההתחברות' } });
});

// ---------- viewer area ----------
function userGrants(userId) {
  return db.prepare(`
    SELECT p.id, p.title, p.description, g.expires_at
    FROM grants g JOIN presentations p ON p.id = g.presentation_id
    WHERE g.user_id = ? ORDER BY p.sort_order, p.created_at DESC`).all(userId);
}
function activeGrant(userId, presId) {
  const g = db.prepare('SELECT * FROM grants WHERE user_id = ? AND presentation_id = ?').get(userId, presId);
  if (!g) return null;
  if (g.expires_at != null && g.expires_at <= Date.now()) return null;
  return g;
}

app.get('/my', requireUser, (req, res) => {
  const items = userGrants(req.user.id);
  res.render('my', { items });
});

app.get('/view/:id', requireUser, (req, res) => {
  const pres = db.prepare('SELECT * FROM presentations WHERE id = ?').get(req.params.id);
  const g = pres && activeGrant(req.user.id, pres.id);
  if (!g) { flash(req, 'error', 'אין לך גישה פעילה למצגת זו.'); return res.redirect('/my'); }
  db.prepare('INSERT INTO views(user_id, presentation_id, viewed_at) VALUES(?,?,?)').run(req.user.id, pres.id, Date.now());
  res.render('viewer', { pres, expiresAt: g.expires_at, fileUrl: `/file/${pres.id}`, watermark: `${req.user.full_name} · ${req.user.username}`, backUrl: '/my' });
});

function sendPdf(res, pres) {
  const file = path.join(UPLOAD_DIR, pres.filename);
  if (!fs.existsSync(file)) return res.status(404).send('Not found');
  res.set({
    'Content-Type': 'application/pdf',
    'Cache-Control': 'private, no-store',
    'Content-Disposition': 'inline',
    'X-Robots-Tag': 'noindex',
  });
  fs.createReadStream(file).pipe(res);
}

app.get('/file/:id', (req, res) => {
  const pres = db.prepare('SELECT * FROM presentations WHERE id = ?').get(req.params.id);
  if (!pres) return res.status(404).send('Not found');
  if (req.admin) return sendPdf(res, pres);
  if (!req.user || !activeGrant(req.user.id, pres.id)) return res.status(403).send('Forbidden');
  // only serve to our own viewer page (not direct navigation)
  if (req.get('sec-fetch-dest') === 'document') return res.redirect(`/view/${pres.id}`);
  sendPdf(res, pres);
});

app.use('/admin', requireAdmin, require('./admin'));

app.use((req, res) => res.status(404).render('message', { title: 'הדף לא נמצא', text: 'הדף שחיפשת אינו קיים.', link: { href: '/', label: 'לדף הבית' } }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('message', { title: 'שגיאה', text: err.userMessage || 'אירעה שגיאה. נסה שוב.', link: { href: '/', label: 'לדף הבית' } });
});

app.listen(PORT, () => console.log(`Server running on http://localhost:${PORT}`));
