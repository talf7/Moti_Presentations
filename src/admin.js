const path = require('path');
const fs = require('fs');
const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { db, getSetting, setSetting, randomToken, UPLOAD_DIR } = require('./db');
const { expiryFromForm, DAY } = require('./util');

const router = express.Router();
const flash = (req, type, msg) => { req.session.flash = { type, msg }; };
const now = () => Date.now();
const back = (req, def) => (typeof req.body.back === 'string' && /^\/admin(\/|\?|$)/.test(req.body.back) ? req.body.back : def);

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, `${randomToken(12)}.pdf`),
  }),
  limits: { fileSize: 300 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /\.pdf$/i.test(file.originalname) || file.mimetype === 'application/pdf'),
});

function baseUrl(req) {
  return (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

const userStatusCounts = () => Object.fromEntries(
  db.prepare('SELECT status, COUNT(*) c FROM users GROUP BY status').all().map(r => [r.status, r.c]));

// ---------- dashboard ----------
router.get('/', (req, res) => {
  const pending = db.prepare("SELECT * FROM users WHERE status = 'pending' ORDER BY created_at").all();
  const presentations = db.prepare(`
    SELECT p.*, (SELECT COUNT(*) FROM grants g WHERE g.presentation_id = p.id AND (g.expires_at IS NULL OR g.expires_at > ?)) active
    FROM presentations p ORDER BY sort_order, created_at DESC`).all(now());
  const expiringSoon = db.prepare(`
    SELECT u.id, u.full_name, p.title, g.expires_at FROM grants g
    JOIN users u ON u.id = g.user_id JOIN presentations p ON p.id = g.presentation_id
    WHERE u.status = 'approved' AND g.expires_at > ? AND g.expires_at < ? ORDER BY g.expires_at LIMIT 10`).all(now(), now() + 3 * DAY);
  const recentViews = db.prepare(`
    SELECT u.id uid, u.full_name, p.title, v.viewed_at FROM views v
    JOIN users u ON u.id = v.user_id JOIN presentations p ON p.id = v.presentation_id
    ORDER BY v.viewed_at DESC LIMIT 8`).all();
  res.render('admin/dashboard', {
    pending, presentations, expiringSoon, recentViews, counts: userStatusCounts(),
    inviteUrl: `${baseUrl(req)}/register/${getSetting('invite_code')}`,
    registrationOpen: getSetting('registration_open') === '1',
  });
});

// ---------- users ----------
router.get('/users', (req, res) => {
  const filter = ['pending', 'approved', 'rejected', 'blocked'].includes(req.query.status) ? req.query.status : null;
  const q = (req.query.q || '').trim();
  let sql = `SELECT u.*,
      (SELECT COUNT(*) FROM grants g WHERE g.user_id = u.id AND (g.expires_at IS NULL OR g.expires_at > @now)) active_grants,
      (SELECT MAX(CASE WHEN g.expires_at IS NULL THEN 9e15 ELSE g.expires_at END) FROM grants g WHERE g.user_id = u.id) max_expiry,
      (SELECT MAX(viewed_at) FROM views v WHERE v.user_id = u.id) last_view
    FROM users u WHERE 1=1`;
  const params = { now: now() };
  if (filter) { sql += ' AND u.status = @status'; params.status = filter; }
  if (q) { sql += ' AND (u.full_name LIKE @q OR u.username LIKE @q OR u.email LIKE @q OR u.phone LIKE @q)'; params.q = `%${q}%`; }
  sql += " ORDER BY CASE u.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, u.created_at DESC";
  const users = db.prepare(sql).all(params).map(u => ({ ...u, max_expiry: u.max_expiry >= 9e15 ? null : u.max_expiry, has_grants: u.max_expiry != null }));
  res.render('admin/users', { users, filter, q, counts: userStatusCounts() });
});

router.get('/users/new', (req, res) => {
  const presentations = db.prepare('SELECT id, title FROM presentations ORDER BY sort_order, created_at DESC').all();
  res.render('admin/user_new', { presentations, error: null, form: {} });
});

router.post('/users/new', (req, res) => {
  const presentations = db.prepare('SELECT id, title FROM presentations ORDER BY sort_order, created_at DESC').all();
  const form = { full_name: (req.body.full_name || '').trim(), username: (req.body.username || '').trim(), email: (req.body.email || '').trim(), phone: (req.body.phone || '').trim(), admin_note: (req.body.admin_note || '').trim() };
  const password = req.body.password || '';
  const err = (error) => res.status(400).render('admin/user_new', { presentations, error, form });
  if (!form.full_name || !form.username) return err('יש למלא שם מלא ושם משתמש.');
  if (password.length < 6) return err('סיסמה של 6 תווים לפחות.');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(form.username)) return err('שם המשתמש תפוס.');
  const info = db.prepare(`INSERT INTO users(username, password_hash, full_name, email, phone, admin_note, status, created_at, approved_at)
    VALUES(?,?,?,?,?,?, 'approved', ?, ?)`).run(form.username, bcrypt.hashSync(password, 10), form.full_name, form.email, form.phone, form.admin_note, now(), now());
  applyGrants(info.lastInsertRowid, req.body);
  flash(req, 'success', `המשתמש ${form.full_name} נוצר ואושר.`);
  res.redirect(`/admin/users/${info.lastInsertRowid}`);
});

function loadUser(req, res, next) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) { flash(req, 'error', 'המשתמש לא נמצא.'); return res.redirect('/admin/users'); }
  req.target = user;
  next();
}

// grant selected presentations (body.pres = id or [ids], or body.all=1) with expiry from form
function applyGrants(userId, body) {
  let ids = body.pres ? [].concat(body.pres).map(Number) : [];
  if (body.all_pres === '1') ids = db.prepare('SELECT id FROM presentations').all().map(r => r.id);
  const exp = expiryFromForm(body);
  if (exp === undefined) return 0;
  const stmt = db.prepare(`INSERT INTO grants(user_id, presentation_id, expires_at, created_at) VALUES(?,?,?,?)
    ON CONFLICT(user_id, presentation_id) DO UPDATE SET expires_at = excluded.expires_at`);
  db.transaction(() => ids.forEach(pid => stmt.run(userId, pid, exp, now())))();
  return ids.length;
}

router.get('/users/:id', loadUser, (req, res) => {
  const u = req.target;
  const grants = db.prepare(`SELECT g.*, p.title,
      (SELECT COUNT(*) FROM views v WHERE v.user_id = g.user_id AND v.presentation_id = g.presentation_id) view_count,
      (SELECT MAX(viewed_at) FROM views v WHERE v.user_id = g.user_id AND v.presentation_id = g.presentation_id) last_view
    FROM grants g JOIN presentations p ON p.id = g.presentation_id WHERE g.user_id = ? ORDER BY p.sort_order, p.created_at DESC`).all(u.id);
  const granted = new Set(grants.map(g => g.presentation_id));
  const available = db.prepare('SELECT id, title FROM presentations ORDER BY sort_order, created_at DESC').all().filter(p => !granted.has(p.id));
  const allPresentations = db.prepare('SELECT id, title FROM presentations ORDER BY sort_order, created_at DESC').all();
  res.render('admin/user', { u, grants, available, allPresentations });
});

router.post('/users/:id/approve', loadUser, (req, res) => {
  const u = req.target;
  const exp = expiryFromForm(req.body);
  if (exp === undefined) { flash(req, 'error', 'יש לבחור משך זמן לצפייה.'); return res.redirect(`/admin/users/${u.id}`); }
  db.prepare("UPDATE users SET status = 'approved', approved_at = ? WHERE id = ?").run(now(), u.id);
  const n = applyGrants(u.id, req.body);
  flash(req, 'success', `${u.full_name} אושר/ה${n ? ` עם גישה ל-${n} מצגות` : ''}.`);
  res.redirect(back(req, `/admin/users/${u.id}`));
});

const setStatus = (status, msg) => [loadUser, (req, res) => {
  db.prepare('UPDATE users SET status = ?, session_token = NULL WHERE id = ?').run(status, req.target.id);
  flash(req, 'success', msg(req.target));
  res.redirect(back(req, `/admin/users/${req.target.id}`));
}];
router.post('/users/:id/reject', ...setStatus('rejected', u => `הבקשה של ${u.full_name} נדחתה.`));
router.post('/users/:id/block', ...setStatus('blocked', u => `הגישה של ${u.full_name} נחסמה.`));
router.post('/users/:id/unblock', loadUser, (req, res) => {
  db.prepare("UPDATE users SET status = 'approved', approved_at = COALESCE(approved_at, ?) WHERE id = ?").run(now(), req.target.id);
  flash(req, 'success', `${req.target.full_name} הופעל/ה מחדש.`);
  res.redirect(`/admin/users/${req.target.id}`);
});

router.post('/users/:id/delete', loadUser, (req, res) => {
  db.prepare('DELETE FROM users WHERE id = ?').run(req.target.id);
  flash(req, 'success', `${req.target.full_name} נמחק/ה.`);
  res.redirect('/admin/users');
});

router.post('/users/:id/edit', loadUser, (req, res) => {
  const b = req.body;
  const username = (b.username || '').trim();
  if (!username || !b.full_name) { flash(req, 'error', 'שם ושם משתמש הם שדות חובה.'); return res.redirect(`/admin/users/${req.target.id}`); }
  const clash = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(username, req.target.id);
  if (clash) { flash(req, 'error', 'שם המשתמש תפוס.'); return res.redirect(`/admin/users/${req.target.id}`); }
  db.prepare('UPDATE users SET full_name = ?, username = ?, email = ?, phone = ?, admin_note = ? WHERE id = ?')
    .run(b.full_name.trim(), username, (b.email || '').trim(), (b.phone || '').trim(), (b.admin_note || '').trim(), req.target.id);
  flash(req, 'success', 'הפרטים עודכנו.');
  res.redirect(`/admin/users/${req.target.id}`);
});

router.post('/users/:id/password', loadUser, (req, res) => {
  const p = req.body.password || '';
  if (p.length < 6) { flash(req, 'error', 'סיסמה של 6 תווים לפחות.'); return res.redirect(`/admin/users/${req.target.id}`); }
  db.prepare('UPDATE users SET password_hash = ?, session_token = NULL WHERE id = ?').run(bcrypt.hashSync(p, 10), req.target.id);
  flash(req, 'success', 'הסיסמה עודכנה.');
  res.redirect(`/admin/users/${req.target.id}`);
});

router.post('/users/:id/logout', loadUser, (req, res) => {
  db.prepare('UPDATE users SET session_token = NULL WHERE id = ?').run(req.target.id);
  flash(req, 'success', 'המשתמש נותק מכל המכשירים.');
  res.redirect(`/admin/users/${req.target.id}`);
});

router.post('/users/:id/grants', loadUser, (req, res) => {
  const n = applyGrants(req.target.id, req.body);
  flash(req, n ? 'success' : 'error', n ? `ניתנה גישה ל-${n} מצגות.` : 'יש לבחור מצגת ומשך זמן.');
  res.redirect(`/admin/users/${req.target.id}`);
});

// extend / set all grants of a user at once
router.post('/users/:id/grants/all', loadUser, (req, res) => {
  const grants = db.prepare('SELECT * FROM grants WHERE user_id = ?').all(req.target.id);
  const stmt = db.prepare('UPDATE grants SET expires_at = ? WHERE id = ?');
  let changed = 0;
  db.transaction(() => grants.forEach(g => {
    const base = req.body.mode === 'extend' ? Math.max(now(), g.expires_at ?? now()) : now();
    if (req.body.mode === 'extend' && g.expires_at == null) return;
    const exp = expiryFromForm(req.body, base);
    if (exp === undefined) return;
    stmt.run(exp, g.id); changed++;
  }))();
  flash(req, changed ? 'success' : 'error', changed ? 'זמן הצפייה עודכן לכל המצגות.' : 'לא בוצע שינוי.');
  res.redirect(`/admin/users/${req.target.id}`);
});

router.post('/grants/:gid', (req, res) => {
  const g = db.prepare('SELECT * FROM grants WHERE id = ?').get(req.params.gid);
  if (!g) return res.redirect('/admin/users');
  if (req.body.action === 'delete') {
    db.prepare('DELETE FROM grants WHERE id = ?').run(g.id);
    flash(req, 'success', 'הגישה למצגת הוסרה.');
  } else if (req.body.action === 'expire') {
    db.prepare('UPDATE grants SET expires_at = ? WHERE id = ?').run(now(), g.id);
    flash(req, 'success', 'הגישה הופסקה מיידית.');
  } else {
    const base = req.body.action === 'extend' ? Math.max(now(), g.expires_at ?? now()) : now();
    const exp = expiryFromForm(req.body, base);
    if (exp === undefined) flash(req, 'error', 'יש להזין משך זמן.');
    else { db.prepare('UPDATE grants SET expires_at = ? WHERE id = ?').run(exp, g.id); flash(req, 'success', 'זמן הצפייה עודכן.'); }
  }
  res.redirect(`/admin/users/${g.user_id}`);
});

// ---------- presentations ----------
router.get('/presentations', (req, res) => {
  const presentations = db.prepare(`
    SELECT p.*,
      (SELECT COUNT(*) FROM grants g WHERE g.presentation_id = p.id AND (g.expires_at IS NULL OR g.expires_at > ?)) active,
      (SELECT COUNT(*) FROM views v WHERE v.presentation_id = p.id) view_count
    FROM presentations p ORDER BY sort_order, created_at DESC`).all(now());
  res.render('admin/presentations', { presentations });
});

router.post('/presentations', upload.single('file'), (req, res) => {
  const f = req.file;
  if (!f) { flash(req, 'error', 'יש לבחור קובץ PDF.'); return res.redirect('/admin/presentations'); }
  const fullPath = path.join(UPLOAD_DIR, f.filename);
  const head = Buffer.alloc(5);
  const fd = fs.openSync(fullPath, 'r'); fs.readSync(fd, head, 0, 5, 0); fs.closeSync(fd);
  if (head.toString() !== '%PDF-') {
    fs.unlinkSync(fullPath);
    flash(req, 'error', 'הקובץ אינו PDF תקין.');
    return res.redirect('/admin/presentations');
  }
  const title = (req.body.title || '').trim() || f.originalname.replace(/\.pdf$/i, '');
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), 0) m FROM presentations').get().m;
  const info = db.prepare('INSERT INTO presentations(title, description, filename, original_name, size, sort_order, created_at) VALUES(?,?,?,?,?,?,?)')
    .run(title, (req.body.description || '').trim(), f.filename, Buffer.from(f.originalname, 'latin1').toString('utf8'), f.size, maxOrder + 1, now());
  if (req.body.grant_all === '1') {
    const users = db.prepare("SELECT id FROM users WHERE status = 'approved'").all();
    const exp = expiryFromForm(req.body);
    if (exp !== undefined) {
      const stmt = db.prepare('INSERT OR IGNORE INTO grants(user_id, presentation_id, expires_at, created_at) VALUES(?,?,?,?)');
      db.transaction(() => users.forEach(u => stmt.run(u.id, info.lastInsertRowid, exp, now())))();
    }
  }
  flash(req, 'success', `המצגת "${title}" הועלתה.`);
  res.redirect('/admin/presentations');
});

router.post('/presentations/:id/edit', (req, res) => {
  const title = (req.body.title || '').trim();
  if (title) db.prepare('UPDATE presentations SET title = ?, description = ? WHERE id = ?').run(title, (req.body.description || '').trim(), req.params.id);
  flash(req, 'success', 'המצגת עודכנה.');
  res.redirect('/admin/presentations');
});

router.post('/presentations/:id/move', (req, res) => {
  const list = db.prepare('SELECT id FROM presentations ORDER BY sort_order, created_at DESC').all().map(r => r.id);
  const i = list.indexOf(Number(req.params.id));
  const j = req.body.dir === 'up' ? i - 1 : i + 1;
  if (i >= 0 && j >= 0 && j < list.length) {
    [list[i], list[j]] = [list[j], list[i]];
    const stmt = db.prepare('UPDATE presentations SET sort_order = ? WHERE id = ?');
    db.transaction(() => list.forEach((id, k) => stmt.run(k + 1, id)))();
  }
  res.redirect('/admin/presentations');
});

router.post('/presentations/:id/delete', (req, res) => {
  const p = db.prepare('SELECT * FROM presentations WHERE id = ?').get(req.params.id);
  if (p) {
    db.prepare('DELETE FROM presentations WHERE id = ?').run(p.id);
    fs.rm(path.join(UPLOAD_DIR, p.filename), { force: true }, () => {});
    flash(req, 'success', `המצגת "${p.title}" נמחקה.`);
  }
  res.redirect('/admin/presentations');
});

router.get('/presentations/:id/preview', (req, res) => {
  const pres = db.prepare('SELECT * FROM presentations WHERE id = ?').get(req.params.id);
  if (!pres) return res.redirect('/admin/presentations');
  res.render('viewer', { pres, expiresAt: null, fileUrl: `/file/${pres.id}`, watermark: 'תצוגה מקדימה · מנהל', backUrl: '/admin/presentations' });
});

// ---------- settings ----------
router.get('/settings', (req, res) => {
  res.render('admin/settings', {
    inviteUrl: `${baseUrl(req)}/register/${getSetting('invite_code')}`,
    registrationOpen: getSetting('registration_open') === '1',
    singleSession: getSetting('single_session') === '1',
    siteTitle: getSetting('site_title'),
  });
});

router.post('/settings', (req, res) => {
  setSetting('registration_open', req.body.registration_open === '1' ? '1' : '0');
  setSetting('single_session', req.body.single_session === '1' ? '1' : '0');
  if ((req.body.site_title || '').trim()) setSetting('site_title', req.body.site_title.trim().slice(0, 80));
  flash(req, 'success', 'ההגדרות נשמרו.');
  res.redirect(back(req, '/admin/settings'));
});

router.post('/invite/regenerate', (req, res) => {
  setSetting('invite_code', randomToken(8));
  flash(req, 'success', 'נוצר קישור הרשמה חדש. הקישור הקודם הפסיק לעבוד.');
  res.redirect(back(req, '/admin/settings'));
});

router.post('/account/password', (req, res) => {
  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
  const { current = '', password = '', password2 = '' } = req.body;
  if (!bcrypt.compareSync(current, admin.password_hash)) flash(req, 'error', 'הסיסמה הנוכחית שגויה.');
  else if (password.length < 8) flash(req, 'error', 'סיסמה חדשה של 8 תווים לפחות.');
  else if (password !== password2) flash(req, 'error', 'הסיסמאות אינן תואמות.');
  else { db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(password, 10), admin.id); flash(req, 'success', 'סיסמת המנהל עודכנה.'); }
  res.redirect('/admin/settings');
});

router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) { flash(req, 'error', err.code === 'LIMIT_FILE_SIZE' ? 'הקובץ גדול מדי (עד 300MB).' : 'שגיאה בהעלאה.'); return res.redirect('/admin/presentations'); }
  next(err);
});

module.exports = router;
