// Moti Presentations – single page app (GitHub Pages + Supabase)
const CFG = window.APP_CONFIG || {};
const configured = CFG.supabaseUrl && !CFG.supabaseUrl.startsWith('PASTE_');
const sb = configured ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey) : null;
const app = document.getElementById('app');
const BUCKET = 'presentations';
const DAY = 864e5, HOUR = 36e5;

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ts = (v) => (v == null ? null : new Date(v).getTime());
const dtf = new Intl.DateTimeFormat('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtDate = (v) => (v == null ? '—' : dtf.format(new Date(v)));
const fmtSize = (b) => (!b ? '' : b < 1048576 ? `${Math.round(b / 1024)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const authEmail = (username) => `${username.trim().toLowerCase()}@${CFG.authEmailDomain}`;

function fmtRemaining(expires, now = Date.now()) {
  if (expires == null) return 'ללא הגבלת זמן';
  let ms = expires - now;
  if (ms <= 0) return 'פג תוקף';
  const d = Math.floor(ms / DAY); ms -= d * DAY;
  const h = Math.floor(ms / HOUR); ms -= h * HOUR;
  const m = Math.floor(ms / 6e4);
  const p = (n, one, two, many) => (n === 1 ? one : n === 2 ? two : `${n} ${many}`);
  const parts = [];
  if (d) parts.push(p(d, 'יום אחד', 'יומיים', 'ימים'));
  if (h && d < 7) parts.push(p(h, 'שעה אחת', 'שעתיים', 'שעות'));
  if (!d && m) parts.push(p(m, 'דקה אחת', 'שתי דקות', 'דקות'));
  return parts.length ? parts.join(' ו-') : 'פחות מדקה';
}
const level = (expires) => (expires == null ? 'ok' : expires <= Date.now() ? 'expired' : expires - Date.now() < 2 * DAY ? 'warn' : 'ok');
const badge = (expires, prefix = '') => {
  const lvl = level(expires);
  const live = expires != null && lvl !== 'expired' ? ` data-expires="${expires}" data-prefix="${esc(prefix)}"` : '';
  return `<span class="badge badge-${lvl}"${live}>${lvl === 'expired' ? 'פג תוקף' : esc(prefix) + fmtRemaining(expires)}</span>`;
};

function errMsg(e) {
  const m = (e && (e.message || e.error_description)) || String(e);
  if (/Invalid login credentials/i.test(m)) return 'שם משתמש או סיסמה שגויים.';
  if (/already registered|already exists/i.test(m)) return 'שם המשתמש תפוס, בחר שם אחר.';
  if (/invalid invite/i.test(m)) return 'קישור ההרשמה אינו בתוקף.';
  if (/invalid setup code/i.test(m)) return 'קוד ההגדרה שגוי או שכבר נוצר מנהל.';
  if (/Email not confirmed/i.test(m)) return 'יש לכבות את "Confirm email" בהגדרות Supabase (ראה README).';
  if (/invalid recovery code/i.test(m)) return 'שם המשתמש או קוד השחזור שגויים.';
  if (/password too short/i.test(m)) return 'הסיסמה קצרה מדי.';
  if (/rate limit/i.test(m)) return 'יותר מדי ניסיונות. נסה שוב בעוד כמה דקות.';
  if (/Password should be/i.test(m)) return 'הסיסמה קצרה מדי (6 תווים לפחות).';
  if (/exceeded the maximum allowed size|Payload too large/i.test(m)) return 'הקובץ גדול מדי (עד 50MB).';
  return m;
}
async function q(promise) {
  const { data, error } = await promise;
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------- state
const state = { session: null, profile: null, siteTitle: 'מצגות', flash: null, dur: { amount: 1, unit: 'months' } };
const UNITS = { hours: 'שעות', days: 'ימים', weeks: 'שבועות', months: 'חודשים' };
// admin's default viewing period, stored in settings as "<amount>:<unit>"
function parseDur(v) {
  const [a, u] = String(v || '').split(':');
  const amount = parseInt(a, 10);
  return amount > 0 && UNITS[u] ? { amount, unit: u } : { amount: 1, unit: 'months' };
}
const durText = (d) => d.amount === 1 ? { hours: 'שעה', days: 'יום', weeks: 'שבוע', months: 'חודש' }[d.unit] : `${d.amount} ${UNITS[d.unit]}`;
const flash = (type, msg) => { state.flash = { type, msg }; };
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
const inviteUrl = (code) => `${location.origin}${location.pathname}#/register/${code}`;
const isAdmin = () => state.profile?.role === 'admin';

// ---------------------------------------------------------------- layout
function shell(content, { title, bare = false, keepFlash = false } = {}) {
  document.title = (title ? `${title} · ` : '') + state.siteTitle;
  const f = keepFlash ? null : state.flash;
  if (!keepFlash) state.flash = null;
  const flashHtml = f ? `<div class="alert alert-${f.type}">${esc(f.msg)}</div>` : '';
  if (bare) {
    app.innerHTML = `<div class="center-page"><main class="wrap main">${flashHtml}${content}</main></div>`;
  } else {
    const nav = isAdmin() ? `<nav class="nav">
        <a href="#/admin">לוח בקרה</a><a href="#/admin/users">משתמשים</a>
        <a href="#/admin/presentations">מצגות</a><a href="#/admin/settings">הגדרות</a></nav>` : '';
    app.innerHTML = `<header class="topbar"><div class="wrap topbar-inner">
        <a class="brand" href="#/"><span class="brand-mark">▶</span>${esc(state.siteTitle)}</a>${nav}
        <div class="logout"><span class="muted hide-sm">${esc(state.profile?.full_name || '')}</span>
        <button class="btn btn-ghost btn-sm" data-act="logout">יציאה</button></div></div></header>
      <main class="wrap main">${flashHtml}${content}</main>`;
  }
  enhance();
}
const loading = () => shell('<div class="spinner-inline">טוען…</div>', { keepFlash: true });

// default: one month
function durationHtml(label = 'משך זמן הצפייה', defAmount = state.dur.amount, defUnit = state.dur.unit) {
  return `<fieldset class="duration" data-duration><legend>${esc(label)}</legend>
    <div class="chips">
      ${[[1, 'days', 'יום'], [3, 'days', '3 ימים'], [7, 'days', 'שבוע'], [14, 'days', 'שבועיים'], [1, 'months', 'חודש'], [3, 'months', '3 חודשים'], [12, 'months', 'שנה']]
        .map(([a, u, l]) => `<button type="button" class="chip${a === defAmount && u === defUnit ? ' on' : ''}" data-amount="${a}" data-unit="${u}">${l}</button>`).join('')}
    </div>
    <div class="row">
      <label class="field grow">כמות<input type="number" name="amount" min="0" step="1" value="${defAmount}" inputmode="numeric"></label>
      <label class="field grow">יחידה<select name="unit">${[['hours', 'שעות'], ['days', 'ימים'], ['weeks', 'שבועות'], ['months', 'חודשים']]
        .map(([v, l]) => `<option value="${v}"${v === defUnit ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="field grow">או עד תאריך<input type="date" name="until"></label>
    </div>
    <label class="check"><input type="checkbox" name="unlimited" value="1"> ללא הגבלת זמן</label>
  </fieldset>`;
}
// returns ISO string, null (=unlimited) or undefined (=invalid)
function expiryFrom(fd, base = Date.now()) {
  if (fd.get('unlimited')) return null;
  const until = fd.get('until');
  if (until) { const d = new Date(`${until}T23:59:00`); if (!isNaN(d)) return d.toISOString(); }
  const amount = parseFloat(fd.get('amount') || '0');
  if (!(amount > 0)) return undefined;
  const unit = { hours: HOUR, days: DAY, weeks: 7 * DAY, months: 30 * DAY }[fd.get('unit')] || DAY;
  return new Date(base + amount * unit).toISOString();
}

function enhance() {
  app.querySelectorAll('[data-duration]').forEach((fs) => {
    const amount = fs.querySelector('[name=amount]'), unit = fs.querySelector('[name=unit]');
    const until = fs.querySelector('[name=until]'), unlimited = fs.querySelector('[name=unlimited]');
    const chips = fs.querySelectorAll('.chip');
    const clear = () => chips.forEach((c) => c.classList.remove('on'));
    const sync = () => { until.disabled = unlimited.checked; amount.disabled = unit.disabled = unlimited.checked || !!until.value; };
    chips.forEach((c) => c.addEventListener('click', () => {
      amount.value = c.dataset.amount; unit.value = c.dataset.unit; until.value = ''; unlimited.checked = false;
      clear(); c.classList.add('on'); sync();
    }));
    [amount, unit].forEach((el) => el.addEventListener('input', clear));
    until.addEventListener('input', () => { clear(); sync(); });
    unlimited.addEventListener('change', sync);
    sync();
  });
  app.querySelectorAll('[data-dropzone]').forEach((dz) => {
    const input = dz.querySelector('input'), label = dz.querySelector('[data-dropzone-label]');
    input.addEventListener('change', () => { if (input.files[0]) label.textContent = '📄 ' + input.files[0].name; });
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.add('over')));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('over')));
  });
}

// live countdown badges
setInterval(() => document.querySelectorAll('[data-expires]').forEach((b) => {
  const exp = Number(b.dataset.expires), lvl = level(exp);
  b.textContent = lvl === 'expired' ? 'פג תוקף' : (b.dataset.prefix || '') + fmtRemaining(exp);
  b.className = `badge badge-${lvl}`;
}), 30000);

// ---------------------------------------------------------------- event wiring
const forms = {}, actions = {};
app.addEventListener('submit', async (e) => {
  const form = e.target, name = form.dataset.form;
  if (!name || !forms[name]) return;
  e.preventDefault();
  if (form.dataset.confirm && !confirm(form.dataset.confirm)) return;
  const btns = form.querySelectorAll('button');
  btns.forEach((b) => (b.disabled = true));
  const submitter = e.submitter;
  const oldText = submitter?.textContent;
  if (submitter && form.dataset.busy) submitter.textContent = form.dataset.busy;
  try { await forms[name](form, new FormData(form), submitter); }
  catch (err) {
    console.error(err);
    if (!form.isConnected) { flash('error', errMsg(err)); return route(); }
    let box = form.querySelector(':scope > .form-error');
    if (!box) { box = document.createElement('div'); box.className = 'alert alert-error form-error'; form.prepend(box); }
    box.textContent = errMsg(err);
  }
  finally { btns.forEach((b) => (b.disabled = false)); if (submitter && oldText) submitter.textContent = oldText; }
});
app.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || !actions[el.dataset.act]) return;
  e.preventDefault();
  if (el.dataset.confirm && !confirm(el.dataset.confirm)) return;
  try { await actions[el.dataset.act](el); }
  catch (err) { console.error(err); flash('error', errMsg(err)); route(); }
});

actions.logout = async () => { await sb.auth.signOut(); state.profile = null; go('#/login'); };
actions.copy = async (el) => {
  const input = document.querySelector(el.dataset.target);
  try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
  const t = el.textContent; el.textContent = 'הועתק ✓'; setTimeout(() => (el.textContent = t), 1500);
};

// ---------------------------------------------------------------- routes
const routes = [];
const on = (re, handler, opts = {}) => routes.push({ re, handler, ...opts });
let viewerCleanup = null;

async function route() {
  if (viewerCleanup) { viewerCleanup(); viewerCleanup = null; }
  const hash = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = hash.split('?');
  const params = new URLSearchParams(qs || '');
  for (const r of routes) {
    const m = path.match(r.re);
    if (!m) continue;
    if (r.auth === 'admin' && !isAdmin()) return go(state.profile ? '#/my' : '#/login');
    if (r.auth === 'user' && !state.profile) return go('#/login');
    try { return await r.handler(m, params); }
    catch (err) { console.error(err); state.flash = { type: 'error', msg: errMsg(err) }; return shell('', { title: 'שגיאה' }); }
  }
  shell(`<div class="card narrow center"><h1>הדף לא נמצא</h1><a class="btn" href="#/">לדף הבית</a></div>`, { bare: true });
}

on(/^\/$/, () => go(isAdmin() ? '#/admin' : state.profile ? '#/my' : '#/login'));

// ---------- login
on(/^\/login$/, async () => {
  if (state.profile) return go(isAdmin() ? '#/admin' : '#/my');
  const info = await q(sb.rpc('public_info', {}));
  shell(`<div class="card narrow">
    <div class="auth-head"><span class="brand-mark big">▶</span><h1>${esc(state.siteTitle)}</h1><p class="muted">התחבר כדי לצפות במצגות שלך</p></div>
    ${info.setup_needed ? `<div class="alert alert-error">עדיין לא נוצר חשבון מנהל. היכנס לקישור ההגדרה הראשונית עם קוד ההגדרה.</div>` : ''}
    <form data-form="login" class="stack">
      <label class="field">שם משתמש<input name="username" autocomplete="username" required autofocus dir="ltr"></label>
      <label class="field">סיסמה<input type="password" name="password" autocomplete="current-password" required></label>
      <button class="btn btn-block">כניסה</button>
    </form>
    <p class="center"><a href="#/forgot">שכחתי סיסמה</a></p>
    <p class="muted small center">אין לך חשבון? ההרשמה מתבצעת דרך קישור שתקבל מהמנהל.</p></div>`, { bare: true, title: 'התחברות' });
});
forms.login = async (form, fd) => {
  const { error } = await sb.auth.signInWithPassword({ email: authEmail(fd.get('username')), password: fd.get('password') });
  if (error) throw error;
  const p = await q(sb.rpc('on_login'));
  if (p.status !== 'approved') {
    await sb.auth.signOut();
    const msg = { pending: ['ממתין לאישור', 'ההרשמה שלך התקבלה ומחכה לאישור המנהל. ברגע שתאושר תוכל להתחבר ולצפות במצגות.'],
      rejected: ['הבקשה לא אושרה', 'בקשת ההרשמה שלך לא אושרה. לפרטים נוספים פנה למנהל.'],
      blocked: ['החשבון חסום', 'הגישה לחשבון זה הושבתה. לפרטים נוספים פנה למנהל.'] }[p.status];
    return message(msg[0], msg[1]);
  }
  await loadProfile();
  go(isAdmin() ? '#/admin' : '#/my');
};

function message(title, text, link = { href: '#/login', label: 'למסך ההתחברות' }) {
  shell(`<div class="card narrow center"><h1>${esc(title)}</h1><p class="lead">${esc(text)}</p>
    <a class="btn" href="${link.href}">${esc(link.label)}</a></div>`, { bare: true, title });
}

// ---------- forgot password
on(/^\/forgot$/, () => {
  shell(`<div class="card narrow">
    <div class="auth-head"><span class="brand-mark big">▶</span><h1>שכחתי סיסמה</h1>
      <p class="muted">הזן את שם המשתמש שלך. הבקשה תגיע למנהל, והוא יקבע לך סיסמה חדשה וימסור לך אותה.</p></div>
    <form data-form="forgot" class="stack" data-busy="שולח…">
      <label class="field">שם משתמש<input name="username" autocomplete="username" required autofocus dir="ltr"></label>
      <label class="field">איך להעביר לך את הסיסמה החדשה? (טלפון או הערה, לא חובה)<textarea name="note" rows="2"></textarea></label>
      <button class="btn btn-block">שליחת בקשה למנהל</button>
    </form>
    <p class="center"><a href="#/login">חזרה להתחברות</a></p>
    <p class="muted small center">אתה המנהל? <a href="#/forgot/admin">שחזור עם קוד שחזור</a></p></div>`, { bare: true, title: 'שכחתי סיסמה' });
});
forms.forgot = async (form, fd) => {
  const username = (fd.get('username') || '').trim();
  if (!username) throw new Error('יש להזין שם משתמש.');
  await q(sb.rpc('request_password_reset', { p_username: username, p_note: fd.get('note') || null }));
  message('הבקשה נשלחה', 'אם שם המשתמש קיים, המנהל יקבל את הבקשה ויעביר לך סיסמה חדשה. אחרי זה תוכל להתחבר כרגיל.');
};

on(/^\/forgot\/admin$/, () => {
  shell(`<div class="card narrow">
    <div class="auth-head"><span class="brand-mark big">▶</span><h1>שחזור סיסמת מנהל</h1>
      <p class="muted">את קוד השחזור שמרת מדף ההגדרות. אחרי השחזור יינתן לך קוד חדש.</p></div>
    <form data-form="adminRecover" class="stack" data-busy="בודק…">
      <label class="field">שם משתמש של המנהל<input name="username" autocomplete="username" required dir="ltr"></label>
      <label class="field">קוד שחזור<input name="code" required dir="ltr" class="mono" autocomplete="off"></label>
      <div class="row">
        <label class="field grow">סיסמה חדשה (8 תווים לפחות)<input type="password" name="password" minlength="8" required autocomplete="new-password"></label>
        <label class="field grow">אימות סיסמה<input type="password" name="password2" minlength="8" required autocomplete="new-password"></label>
      </div>
      <button class="btn btn-block">קביעת סיסמה חדשה</button>
    </form>
    <p class="center"><a href="#/login">חזרה להתחברות</a></p></div>`, { bare: true, title: 'שחזור סיסמת מנהל' });
});
forms.adminRecover = async (form, fd) => {
  if ((fd.get('password') || '').length < 8) throw new Error('סיסמה של 8 תווים לפחות.');
  if (fd.get('password') !== fd.get('password2')) throw new Error('הסיסמאות אינן תואמות.');
  const code = await q(sb.rpc('admin_recover', { p_username: fd.get('username'), p_code: fd.get('code'), p_password: fd.get('password') }));
  shell(`<div class="card narrow"><h1>הסיסמה עודכנה</h1>
    <p class="lead">עכשיו אפשר להתחבר עם הסיסמה החדשה.</p>
    <p><b>קוד השחזור הקודם כבר לא עובד.</b> זה הקוד החדש. שמור אותו במקום בטוח:</p>
    <div class="copy-row"><input id="rcode" class="mono" value="${esc(code)}" readonly dir="ltr">
      <button class="btn" data-act="copy" data-target="#rcode">העתקה</button></div>
    <a class="btn btn-block mt" href="#/login">להתחברות</a></div>`, { bare: true, title: 'הסיסמה עודכנה' });
};

// ---------- registration
on(/^\/register\/([\w-]+)$/, async (m) => {
  const code = m[1];
  const info = await q(sb.rpc('public_info', { p_invite: code }));
  if (!info.invite_valid) return message('הקישור אינו פעיל', 'קישור ההרשמה אינו בתוקף. פנה למנהל לקבלת קישור חדש.');
  shell(`<div class="card narrow">
    <div class="auth-head"><span class="brand-mark big">▶</span><h1>הרשמה לצפייה במצגות</h1><p class="muted">מלא את הפרטים. לאחר אישור המנהל תוכל להתחבר.</p></div>
    <form data-form="register" class="stack" data-code="${esc(code)}" data-busy="שולח…">
      <label class="field">שם מלא *<input name="full_name" required autocomplete="name"></label>
      <div class="row">
        <label class="field grow">טלפון<input name="phone" type="tel" autocomplete="tel" dir="ltr"></label>
        <label class="field grow">אימייל<input name="email" type="email" autocomplete="email" dir="ltr"></label>
      </div>
      <label class="field">שם משתמש * <span class="muted small">(אותיות באנגלית, ספרות, נקודה או מקף)</span>
        <input name="username" required minlength="3" maxlength="30" pattern="[A-Za-z0-9._\\-]{3,30}" autocomplete="username" dir="ltr"></label>
      <div class="row">
        <label class="field grow">סיסמה *<input type="password" name="password" minlength="6" required autocomplete="new-password"></label>
        <label class="field grow">אימות סיסמה *<input type="password" name="password2" minlength="6" required autocomplete="new-password"></label>
      </div>
      <label class="field">הערה למנהל (לא חובה)<textarea name="note" rows="2"></textarea></label>
      <button class="btn btn-block">שליחת בקשת הרשמה</button>
    </form></div>`, { bare: true, title: 'הרשמה' });
});

async function signUpUser(client, fd, extra) {
  const username = (fd.get('username') || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) throw new Error('שם משתמש: 3–30 תווים, אותיות באנגלית, ספרות, נקודה, מקף או קו תחתון.');
  if ((fd.get('password') || '').length < 6) throw new Error('הסיסמה צריכה להכיל 6 תווים לפחות.');
  if (fd.has('password2') && fd.get('password') !== fd.get('password2')) throw new Error('הסיסמאות אינן תואמות.');
  if (!(fd.get('full_name') || '').trim()) throw new Error('יש להזין שם מלא.');
  if (!(await q(sb.rpc('username_available', { p_username: username })))) throw new Error('שם המשתמש תפוס, בחר שם אחר.');
  const { data, error } = await client.auth.signUp({
    email: authEmail(username), password: fd.get('password'),
    options: { data: { username, full_name: fd.get('full_name'), phone: fd.get('phone'), contact_email: fd.get('email'), note: fd.get('note'), ...extra } },
  });
  if (error) throw error;
  return data.user;
}
// a throw-away client so signing someone up never touches the current login
const tempClient = () => window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'tmp-signup' } });

forms.register = async (form, fd) => {
  await signUpUser(tempClient(), fd, { invite: form.dataset.code });
  message('ההרשמה התקבלה', 'הפרטים נשלחו למנהל. לאחר שהבקשה תאושר תוכל להתחבר עם שם המשתמש והסיסמה שבחרת.');
};

// ---------- first admin
on(/^\/setup\/([\w-]+)$/, async (m) => {
  const info = await q(sb.rpc('public_info', { p_setup: m[1] }));
  if (!info.setup_valid) return message('הגדרה ראשונית', info.setup_needed ? 'קוד ההגדרה שגוי.' : 'חשבון המנהל כבר נוצר.');
  shell(`<div class="card narrow"><h1>יצירת חשבון מנהל</h1>
    <p class="muted">רק לחשבון זה תהיה גישה לממשק הניהול.</p>
    <form data-form="setup" class="stack" data-code="${esc(m[1])}">
      <label class="field">שם מלא<input name="full_name" required></label>
      <label class="field">שם משתמש (באנגלית)<input name="username" required dir="ltr" pattern="[A-Za-z0-9._\\-]{3,30}"></label>
      <label class="field">סיסמה (8 תווים לפחות)<input type="password" name="password" minlength="8" required autocomplete="new-password"></label>
      <label class="field">אימות סיסמה<input type="password" name="password2" minlength="8" required autocomplete="new-password"></label>
      <button class="btn btn-block">יצירת חשבון מנהל</button>
    </form></div>`, { bare: true, title: 'הגדרה ראשונית' });
});
forms.setup = async (form, fd) => {
  if (fd.get('password').length < 8) throw new Error('סיסמה של 8 תווים לפחות.');
  await signUpUser(tempClient(), fd, { setup_code: form.dataset.code });
  const { error } = await sb.auth.signInWithPassword({ email: authEmail(fd.get('username')), password: fd.get('password') });
  if (error) throw error;
  await sb.rpc('on_login');
  await loadProfile();
  flash('success', 'חשבון המנהל נוצר. ברוך הבא!');
  go('#/admin');
};

// ---------- viewer: my presentations
on(/^\/my$/, async () => {
  loading();
  const rows = await q(sb.from('grants').select('expires_at, presentations(id, title, description, sort_order, created_at)').eq('user_id', state.profile.id));
  const items = rows.filter((r) => r.presentations).sort((a, b) => a.presentations.sort_order - b.presentations.sort_order);
  const cards = items.map((g) => {
    const p = g.presentations, exp = ts(g.expires_at), active = level(exp) !== 'expired';
    const tag = active ? `a href="#/view/${p.id}"` : 'div';
    return `<${tag} class="pcard ${active ? 'pcard-link' : 'is-expired'}">
      <div class="pcard-thumb"><span>▶</span></div>
      <div class="pcard-body"><h2>${esc(p.title)}</h2>${p.description ? `<p class="muted">${esc(p.description)}</p>` : ''}
        <div>${active ? (exp ? badge(exp, 'נותרו ') : badge(null)) : '<span class="badge badge-expired">תקופת הצפייה הסתיימה</span>'}</div>
        ${exp ? `<div class="muted small">בתוקף עד ${fmtDate(exp)}</div>` : ''}</div>
      ${active ? '<span class="btn btn-block">צפייה במצגת</span>' : '<span class="btn btn-block btn-disabled">לא זמין</span>'}
    </${active ? 'a' : 'div'}>`;
  }).join('');
  shell(`<h1>המצגות שלי</h1>${items.length ? `<div class="grid">${cards}</div>` : '<div class="card empty">עדיין לא שויכו אליך מצגות. פנה למנהל.</div>'}`, { title: 'המצגות שלי' });
}, { auth: 'user' });

on(/^\/view\/(\d+)$/, async (m) => {
  const id = Number(m[1]);
  const g = await q(sb.from('grants').select('expires_at, presentations(id, title, storage_path)').eq('user_id', state.profile.id).eq('presentation_id', id).maybeSingle());
  const exp = ts(g?.expires_at);
  if (!g?.presentations || level(exp) === 'expired') { flash('error', 'אין לך גישה פעילה למצגת זו.'); return go('#/my'); }
  sb.rpc('log_view', { p_presentation: id }).then(() => {});
  openViewer(g.presentations, { expires: exp, watermark: `${state.profile.full_name} · ${state.profile.username}`, back: '#/my' });
}, { auth: 'user' });

// ---------------------------------------------------------------- PDF viewer
let pdfjs = null;
async function openViewer(pres, { expires, watermark, back }) {
  document.title = `${pres.title} · ${state.siteTitle}`;
  app.innerHTML = `<div class="viewer-body"><div id="viewer" class="viewer">
    <header class="vbar"><a class="vbtn" href="${back}">→ חזרה</a><div class="vtitle">${esc(pres.title)}</div>
      <div class="vmeta">${expires ? badge(expires, 'נותרו ') : ''}</div></header>
    <div class="stage" id="stage"><div class="loading" id="vloading">טוען מצגת…</div>
      <canvas id="canvas" dir="ltr"></canvas><div class="watermark" id="watermark"></div>
      <button class="nav-zone nav-prev" id="prevZone" aria-label="השקף הקודם"></button>
      <button class="nav-zone nav-next" id="nextZone" aria-label="השקף הבא"></button></div>
    <footer class="vbar vbar-bottom"><button class="vbtn" id="prev">‹ הקודם</button>
      <div class="pager"><input id="pageInput" type="number" min="1" value="1" inputmode="numeric"> / <span id="pageCount">–</span></div>
      <button class="vbtn" id="next">הבא ›</button><button class="vbtn" id="fs">⛶ מסך מלא</button></footer>
  </div></div>`;
  document.body.classList.add('viewer-mode');
  const $ = (id) => document.getElementById(id);
  const root = $('viewer'), stage = $('stage'), canvas = $('canvas'), ctx = canvas.getContext('2d');
  let pdf = null, page = 1, task = null, pendingPage = null, alive = true;
  const timers = [];

  const block = (e) => e.preventDefault();
  const keyBlock = (e) => { if ((e.ctrlKey || e.metaKey) && ['s', 'p'].includes(e.key.toLowerCase())) e.preventDefault(); };
  document.addEventListener('contextmenu', block);
  document.addEventListener('keydown', keyBlock);

  function drawWatermark() {
    const wm = $('watermark'); if (!wm) return;
    wm.innerHTML = '';
    const { width, height } = stage.getBoundingClientRect();
    for (let y = -40, row = 0; y < height + 80; y += 140, row++) for (let x = -80; x < width + 200; x += 320) {
      const s = document.createElement('span'); s.textContent = watermark;
      s.style.left = `${x + (row % 2) * 160}px`; s.style.top = `${y}px`; wm.appendChild(s);
    }
  }
  async function render(n) {
    if (!pdf || !alive) return;
    if (task) { pendingPage = n; return; }
    page = Math.min(Math.max(1, n), pdf.numPages);
    const p = await pdf.getPage(page);
    const box = stage.getBoundingClientRect(), pad = innerWidth < 600 ? 8 : 24;
    const base = p.getViewport({ scale: 1 });
    const scale = Math.min((box.width - pad * 2) / base.width, (box.height - pad * 2) / base.height);
    const dpr = Math.min(devicePixelRatio || 1, 3), vp = p.getViewport({ scale: scale * dpr });
    canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
    canvas.style.width = `${Math.floor(vp.width / dpr)}px`; canvas.style.height = `${Math.floor(vp.height / dpr)}px`;
    task = p.render({ canvasContext: ctx, viewport: vp });
    try { await task.promise; } catch (_) {}
    task = null;
    $('pageInput').value = page; $('prev').disabled = page <= 1; $('next').disabled = page >= pdf.numPages;
    try { sessionStorage.setItem(`page:${pres.id}`, page); } catch (_) {}
    if (pendingPage != null) { const n2 = pendingPage; pendingPage = null; render(n2); }
  }
  const step = (d) => render(page + d);
  $('prev').onclick = () => step(-1); $('next').onclick = () => step(1);
  $('prevZone').onclick = () => step(-1); $('nextZone').onclick = () => step(1);
  $('pageInput').onchange = () => render(parseInt($('pageInput').value, 10) || 1);
  const onKey = (e) => {
    if (e.target.id === 'pageInput') return;
    if (['ArrowLeft', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); step(1); }
    else if (['ArrowRight', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); step(-1); }
    else if (e.key === 'Home') render(1);
    else if (e.key === 'End' && pdf) render(pdf.numPages);
    else if (e.key.toLowerCase() === 'f') toggleFs();
  };
  document.addEventListener('keydown', onKey);
  let sx = null, sy = null;
  stage.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx > 0 ? 1 : -1);
    sx = sy = null;
  });
  const rerender = () => setTimeout(() => { drawWatermark(); render(page); }, 80);
  function toggleFs() {
    if (document.fullscreenElement) return document.exitFullscreen();
    if (root.classList.contains('fs-fallback')) { root.classList.remove('fs-fallback'); return rerender(); }
    if (root.requestFullscreen) root.requestFullscreen().catch(() => { root.classList.add('fs-fallback'); rerender(); });
    else { root.classList.add('fs-fallback'); rerender(); }
  }
  $('fs').onclick = toggleFs; stage.addEventListener('dblclick', toggleFs);
  let rt; const onResize = () => { clearTimeout(rt); rt = setTimeout(() => { drawWatermark(); render(page); }, 120); };
  addEventListener('resize', onResize); document.addEventListener('fullscreenchange', rerender);
  if (expires) timers.push(setInterval(() => { if (Date.now() >= expires) { alert('תקופת הצפייה במצגת זו הסתיימה.'); go(back); } }, 15000));

  viewerCleanup = () => {
    alive = false; timers.forEach(clearInterval);
    document.removeEventListener('contextmenu', block); document.removeEventListener('keydown', keyBlock);
    document.removeEventListener('keydown', onKey); removeEventListener('resize', onResize);
    document.removeEventListener('fullscreenchange', rerender);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    document.body.classList.remove('viewer-mode');
    pdf?.destroy();
  };

  try {
    if (!pdfjs) {
      pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
    }
    const blob = await q(sb.storage.from(BUCKET).download(pres.storage_path));
    const data = new Uint8Array(await blob.arrayBuffer());
    pdf = await pdfjs.getDocument({ data, isEvalSupported: false, cMapPacked: true,
      standardFontDataUrl: new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).href,
      cMapUrl: new URL('../vendor/pdfjs/cmaps/', import.meta.url).href }).promise;
    if (!alive) return pdf.destroy();
    $('pageCount').textContent = pdf.numPages; $('pageInput').max = pdf.numPages;
    $('vloading').remove(); drawWatermark();
    let start = 1; try { start = parseInt(sessionStorage.getItem(`page:${pres.id}`), 10) || 1; } catch (_) {}
    render(start);
  } catch (err) {
    console.error(err);
    const l = $('vloading'); if (l) l.textContent = 'לא ניתן לטעון את המצגת. ייתכן שהגישה הסתיימה או שהתחברת ממכשיר אחר.';
  }
}

// ---------------------------------------------------------------- admin data
const statusLabel = { pending: 'ממתין', approved: 'מאושר', rejected: 'נדחה', blocked: 'חסום' };
async function getSettings() {
  const rows = await q(sb.from('settings').select('key, value'));
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  state.dur = parseDur(s.default_duration);
  return s;
}
const allPresentations = () => q(sb.from('presentations').select('*').order('sort_order').order('created_at', { ascending: false }));
async function upsertGrants(userId, presIds, expires) {
  if (!presIds.length) return 0;
  await q(sb.from('grants').upsert(presIds.map((pid) => ({ user_id: userId, presentation_id: pid, expires_at: expires })), { onConflict: 'user_id,presentation_id' }));
  return presIds.length;
}
const presCheckboxes = (list, checked = true) => list.length
  ? list.map((p) => `<label class="check"><input type="checkbox" name="pres" value="${p.id}" ${checked ? 'checked' : ''}> ${esc(p.title)}</label>`).join('')
  : '<p class="muted small">אין מצגות עדיין. ניתן לאשר עכשיו ולשייך מצגות מאוחר יותר.</p>';

// ---------- dashboard
on(/^\/admin$/, async () => {
  loading();
  const now = new Date().toISOString(), soon = new Date(Date.now() + 3 * DAY).toISOString();
  const [profiles, pres, expiring, recent, settings] = await Promise.all([
    q(sb.from('profiles').select('*').neq('role', 'admin').order('created_at')),
    allPresentations(),
    q(sb.from('grants').select('expires_at, profiles(id, full_name, status), presentations(title)').gt('expires_at', now).lt('expires_at', soon).order('expires_at').limit(10)),
    q(sb.from('views').select('viewed_at, profiles(id, full_name), presentations(title)').order('viewed_at', { ascending: false }).limit(8)),
    getSettings(),
  ]);
  const count = (s) => profiles.filter((p) => p.status === s).length;
  const pending = profiles.filter((p) => p.status === 'pending');
  const resets = profiles.filter((p) => p.reset_requested_at);
  const regOpen = settings.registration_open === '1';
  shell(`<h1>לוח בקרה</h1>
  <div class="stats">
    <a class="stat ${count('pending') ? 'stat-hot' : ''}" href="#/admin/users?status=pending"><b>${count('pending')}</b><span>ממתינים לאישור</span></a>
    <a class="stat" href="#/admin/users?status=approved"><b>${count('approved')}</b><span>משתמשים מאושרים</span></a>
    <a class="stat" href="#/admin/presentations"><b>${pres.length}</b><span>מצגות</span></a>
    <a class="stat" href="#/admin/users?status=blocked"><b>${count('blocked')}</b><span>חסומים</span></a>
  </div>
  <section class="card">
    <div class="card-head"><h2>קישור הרשמה</h2><span class="badge ${regOpen ? 'badge-ok' : 'badge-expired'}">${regOpen ? 'פתוח להרשמה' : 'ההרשמה סגורה'}</span></div>
    <p class="muted small">שלח את הקישור הזה למי שאתה רוצה שיירשם. כל נרשם יופיע כאן לאישור שלך.</p>
    <div class="copy-row"><input id="invite" class="mono" value="${esc(inviteUrl(settings.invite_code))}" readonly dir="ltr">
      <button class="btn" data-act="copy" data-target="#invite">העתקה</button></div>
  </section>
  <section class="card">
    <div class="card-head"><h2>זמן צפייה ברירת מחדל</h2><span class="badge badge-ok">${esc(durText(state.dur))}</span></div>
    <p class="muted small">הזמן שמסומן מראש כשמאשרים נרשם או מוסיפים משתמש. תמיד אפשר לשנות אותו בזמן האישור.</p>
    <form data-form="defaultDur" class="row">
      <label class="field">כמות<input type="number" name="amount" min="1" step="1" value="${state.dur.amount}" inputmode="numeric" required style="width:90px"></label>
      <label class="field">יחידה<select name="unit">${Object.entries(UNITS).map(([v, l]) => `<option value="${v}"${v === state.dur.unit ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <button class="btn btn-ghost">שמירה</button></form>
  </section>
  <section class="card">
    <div class="card-head"><h2>ממתינים לאישור ${pending.length ? `<span class="count">${pending.length}</span>` : ''}</h2></div>
    ${!pending.length ? '<p class="muted">אין בקשות הרשמה חדשות.</p>' : pending.map((u) => `
      <div class="pending">
        <div class="pending-info">
          <div class="pending-name"><a href="#/admin/user/${u.id}">${esc(u.full_name)}</a> <span class="muted small" dir="ltr">@${esc(u.username)}</span></div>
          <div class="kv small">
            ${u.phone ? `<span>📞 <a href="tel:${esc(u.phone)}" dir="ltr">${esc(u.phone)}</a></span>` : ''}
            ${u.email ? `<span>✉️ <a href="mailto:${esc(u.email)}" dir="ltr">${esc(u.email)}</a></span>` : ''}
            <span class="muted">נרשם ${fmtDate(u.created_at)}</span></div>
          ${u.user_note ? `<div class="note">"${esc(u.user_note)}"</div>` : ''}
        </div>
        <details class="approve-box"><summary class="btn btn-ok">אישור…</summary>
          <form data-form="approve" data-user="${u.id}" class="stack">
            <fieldset><legend>מצגות לצפייה</legend>${presCheckboxes(pres)}</fieldset>
            ${durationHtml()}
            <button class="btn btn-ok">אישור וגישה לצפייה</button>
          </form></details>
        <button class="btn btn-ghost btn-danger-text" data-act="status" data-user="${u.id}" data-status="rejected" data-confirm="לדחות את הבקשה של ${esc(u.full_name)}?">דחייה</button>
      </div>`).join('')}
  </section>
  ${resets.length ? `<section class="card highlight">
    <div class="card-head"><h2>בקשות לאיפוס סיסמה <span class="count">${resets.length}</span></h2></div>
    ${resets.map((u) => `<div class="pending">
        <div class="pending-info">
          <div class="pending-name"><a href="#/admin/user/${u.id}">${esc(u.full_name)}</a> <span class="muted small" dir="ltr">@${esc(u.username)}</span></div>
          <div class="kv small">
            ${u.phone ? `<span>📞 <a href="tel:${esc(u.phone)}" dir="ltr">${esc(u.phone)}</a></span>` : ''}
            <span class="muted">ביקש ${fmtDate(u.reset_requested_at)}</span></div>
          ${u.reset_note ? `<div class="note">"${esc(u.reset_note)}"</div>` : ''}
        </div>
        <form data-form="userPassword" data-user="${u.id}" class="row">
          <input name="password" minlength="6" required dir="ltr" placeholder="סיסמה חדשה" autocomplete="new-password" aria-label="סיסמה חדשה">
          <button class="btn btn-ok">קביעה</button></form>
        <button class="btn btn-ghost" data-act="dismissReset" data-user="${u.id}">התעלמות</button>
      </div>`).join('')}
    <p class="muted small">אחרי קביעת הסיסמה, מסור אותה למשתמש (למשל בטלפון).</p>
  </section>` : ''}
  <div class="two-col">
    <section class="card"><h2>תוקף שמסתיים ב-3 הימים הקרובים</h2>
      ${!expiring.length ? '<p class="muted">אין.</p>' : `<ul class="list">${expiring.filter((r) => r.profiles).map((r) => `<li><a href="#/admin/user/${r.profiles.id}">${esc(r.profiles.full_name)}</a> · ${esc(r.presentations?.title)} ${badge(ts(r.expires_at))}</li>`).join('')}</ul>`}</section>
    <section class="card"><h2>צפיות אחרונות</h2>
      ${!recent.length ? '<p class="muted">עדיין אין צפיות.</p>' : `<ul class="list">${recent.filter((v) => v.profiles).map((v) => `<li><a href="#/admin/user/${v.profiles.id}">${esc(v.profiles.full_name)}</a> · ${esc(v.presentations?.title)} <span class="muted small">${fmtDate(v.viewed_at)}</span></li>`).join('')}</ul>`}</section>
  </div>`, { title: 'לוח בקרה' });
}, { auth: 'admin' });

forms.defaultDur = async (form, fd) => {
  const d = parseDur(`${fd.get('amount')}:${fd.get('unit')}`);
  await q(sb.from('settings').upsert({ key: 'default_duration', value: `${d.amount}:${d.unit}` }));
  state.dur = d;
  flash('success', `ברירת המחדל עודכנה: ${durText(d)}.`); route();
};
forms.approve = async (form, fd) => {
  const exp = expiryFrom(fd);
  if (exp === undefined) throw new Error('יש לבחור משך זמן לצפייה.');
  const uid = form.dataset.user;
  await q(sb.rpc('admin_set_status', { p_user: uid, p_status: 'approved' }));
  const n = await upsertGrants(uid, fd.getAll('pres').map(Number), exp);
  flash('success', `המשתמש אושר${n ? ` עם גישה ל-${n} מצגות` : ''}.`);
  route();
};
actions.status = async (el) => {
  await q(sb.rpc('admin_set_status', { p_user: el.dataset.user, p_status: el.dataset.status }));
  flash('success', { rejected: 'הבקשה נדחתה.', blocked: 'המשתמש נחסם ונותק.', approved: 'המשתמש הופעל.' }[el.dataset.status]);
  route();
};

// ---------- users list
on(/^\/admin\/users$/, async (m, params) => {
  loading();
  const filter = params.get('status'), term = (params.get('q') || '').trim().toLowerCase();
  const [profiles, grants, stats] = await Promise.all([
    q(sb.from('profiles').select('*').neq('role', 'admin').order('created_at', { ascending: false })),
    q(sb.from('grants').select('user_id, expires_at')),
    q(sb.rpc('admin_view_stats')),
  ]);
  const counts = (s) => profiles.filter((p) => p.status === s).length;
  const order = { pending: 0, approved: 1 };
  let list = profiles.filter((p) => !filter || p.status === filter)
    .filter((p) => !term || [p.full_name, p.username, p.email, p.phone].some((v) => (v || '').toLowerCase().includes(term)))
    .sort((a, b) => (order[a.status] ?? 2) - (order[b.status] ?? 2));
  const rows = list.map((u) => {
    const g = grants.filter((x) => x.user_id === u.id);
    const active = g.filter((x) => level(ts(x.expires_at)) !== 'expired');
    const max = active.some((x) => x.expires_at == null) ? null : Math.max(...active.map((x) => ts(x.expires_at)));
    const last = stats.filter((s) => s.user_id === u.id).map((s) => ts(s.last_view)).sort().pop();
    let remaining = '<span class="muted">—</span>';
    if (u.status === 'approved') remaining = !g.length ? '<span class="muted">לא שויכו מצגות</span>'
      : !active.length ? '<span class="badge badge-expired">המנוי הסתיים</span>'
      : `${badge(max)}<div class="muted small">${max ? 'עד ' + fmtDate(max) + ' · ' : ''}${active.length} מצגות פעילות</div>`;
    const name = esc(u.full_name);
    let subActions = '';
    if (u.status === 'pending') subActions = `<a class="btn btn-sm btn-ok" href="#/admin/user/${u.id}">אישור…</a>
        <button class="btn btn-sm btn-ghost btn-danger-text" data-act="status" data-user="${u.id}" data-status="rejected" data-confirm="לדחות את הבקשה של ${name}?">דחייה</button>`;
    else if (u.status === 'approved' && !g.length) subActions = `<a class="btn btn-sm btn-ok" href="#/admin/user/${u.id}">שיוך מצגות…</a>`;
    else if (u.status === 'approved') subActions = `
        <button class="btn btn-sm btn-ok" data-act="subExtend" data-user="${u.id}" data-days="7" title="הוספת 7 ימים">+שבוע</button>
        <button class="btn btn-sm btn-ok" data-act="subExtend" data-user="${u.id}" data-days="30" title="הוספת 30 יום">+חודש</button>
        ${active.length ? `<button class="btn btn-sm btn-ghost btn-danger-text" data-act="subCancel" data-user="${u.id}" data-confirm="לבטל את המנוי של ${name}? הגישה לכל המצגות תיפסק מיד.">ביטול מנוי</button>` : ''}`;
    else if (['blocked', 'rejected'].includes(u.status)) subActions = `<button class="btn btn-sm btn-ghost" data-act="status" data-user="${u.id}" data-status="approved">הפעלה מחדש</button>`;
    return `<tr>
      <td data-label="שם"><a href="#/admin/user/${u.id}"><b>${esc(u.full_name)}</b></a><div class="muted small" dir="ltr">@${esc(u.username)}</div></td>
      <td data-label="קשר" class="small">${u.phone ? `<div dir="ltr">${esc(u.phone)}</div>` : ''}${u.email ? `<div dir="ltr">${esc(u.email)}</div>` : ''}</td>
      <td data-label="סטטוס"><span class="status status-${u.status}">${statusLabel[u.status]}</span></td>
      <td data-label="מנוי">${remaining}</td>
      <td data-label="צפייה אחרונה" class="small muted">${last ? fmtDate(last) : '—'}</td>
      <td><div class="actions">${subActions}<a class="btn btn-sm btn-ghost" href="#/admin/user/${u.id}">ניהול</a></div></td></tr>`;
  }).join('');
  const tab = (s, label) => `<a href="#/admin/users${s ? `?status=${s}` : ''}" class="${filter === s || (!filter && !s) ? 'on' : ''}">${label}${s ? ` (${counts(s)})` : ''}</a>`;
  shell(`<div class="page-head"><h1>משתמשים</h1><a class="btn" href="#/admin/new-user">+ הוספת משתמש ידנית</a></div>
    <div class="toolbar"><nav class="tabs">${tab(null, 'הכל')}${tab('pending', 'ממתינים')}${tab('approved', 'מאושרים')}${tab('blocked', 'חסומים')}${tab('rejected', 'נדחו')}</nav>
      <form class="search" data-form="search" data-status="${esc(filter || '')}"><input name="q" value="${esc(term)}" placeholder="חיפוש שם, טלפון, אימייל…"></form></div>
    ${!list.length ? '<div class="card empty">לא נמצאו משתמשים.</div>' : `<div class="table-wrap card flush"><table class="table">
      <thead><tr><th>שם</th><th>פרטי קשר</th><th>סטטוס</th><th>זמן שנותר למנוי</th><th>צפייה אחרונה</th><th>פעולות</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`}`, { title: 'משתמשים' });
}, { auth: 'admin' });
// extend every time-limited grant of a user (from now if it already expired)
actions.subExtend = async (el) => {
  const days = Number(el.dataset.days);
  const grants = await q(sb.from('grants').select('id, expires_at').eq('user_id', el.dataset.user));
  let n = 0;
  for (const g of grants) {
    if (g.expires_at == null) continue;
    const exp = new Date(Math.max(Date.now(), ts(g.expires_at)) + days * DAY).toISOString();
    await q(sb.from('grants').update({ expires_at: exp }).eq('id', g.id)); n++;
  }
  flash('success', n ? `המנוי הוארך ב-${days === 7 ? 'שבוע' : days === 30 ? 'חודש' : days + ' ימים'}.` : 'למנוי אין הגבלת זמן, אין מה להאריך.');
  route();
};
// stop access to all presentations right now (the user stays, can be renewed later)
actions.subCancel = async (el) => {
  const now = new Date().toISOString();
  await q(sb.from('grants').update({ expires_at: now }).eq('user_id', el.dataset.user).or(`expires_at.is.null,expires_at.gt.${now}`));
  await q(sb.rpc('admin_logout_user', { p_user: el.dataset.user }));
  flash('success', 'המנוי בוטל והגישה למצגות הופסקה.'); route();
};
forms.search = async (form, fd) => {
  const p = new URLSearchParams(); if (form.dataset.status) p.set('status', form.dataset.status); if (fd.get('q')) p.set('q', fd.get('q'));
  go(`#/admin/users${p.toString() ? '?' + p : ''}`);
};

// ---------- new user (manual)
on(/^\/admin\/new-user$/, async () => {
  const pres = await allPresentations();
  shell(`<p><a href="#/admin/users">→ חזרה למשתמשים</a></p><div class="card medium"><h1>הוספת משתמש ידנית</h1>
    <p class="muted small">המשתמש ייווצר כמאושר. שלח לו את שם המשתמש והסיסמה.</p>
    <form data-form="newUser" class="stack" data-busy="יוצר…">
      <label class="field">שם מלא *<input name="full_name" required></label>
      <div class="row"><label class="field grow">טלפון<input name="phone" dir="ltr"></label><label class="field grow">אימייל<input name="email" type="email" dir="ltr"></label></div>
      <div class="row"><label class="field grow">שם משתמש * (באנגלית)<input name="username" required dir="ltr" pattern="[A-Za-z0-9._\\-]{3,30}"></label>
        <label class="field grow">סיסמה *<input name="password" minlength="6" required dir="ltr" autocomplete="new-password"></label></div>
      <fieldset><legend>מצגות לצפייה</legend>${presCheckboxes(pres)}</fieldset>
      ${durationHtml()}
      <button class="btn">יצירת משתמש</button></form></div>`, { title: 'הוספת משתמש' });
}, { auth: 'admin' });
forms.newUser = async (form, fd) => {
  const exp = expiryFrom(fd);
  const settings = await getSettings();
  const user = await signUpUser(tempClient(), fd, { admin_code: settings.admin_code });
  if (exp !== undefined) await upsertGrants(user.id, fd.getAll('pres').map(Number), exp);
  flash('success', `המשתמש ${fd.get('full_name')} נוצר ואושר.`);
  go(`#/admin/user/${user.id}`);
};

// ---------- single user
on(/^\/admin\/user\/([0-9a-f-]{36})$/, async (m) => {
  loading();
  const uid = m[1];
  const [u, grants, stats, pres] = await Promise.all([
    q(sb.from('profiles').select('*').eq('id', uid).maybeSingle()),
    q(sb.from('grants').select('*, presentations(title, sort_order)').eq('user_id', uid)),
    q(sb.rpc('admin_view_stats')),
    allPresentations(),
  ]);
  if (!u) { flash('error', 'המשתמש לא נמצא.'); return go('#/admin/users'); }
  grants.sort((a, b) => (a.presentations?.sort_order ?? 0) - (b.presentations?.sort_order ?? 0));
  const granted = new Set(grants.map((g) => g.presentation_id));
  const available = pres.filter((p) => !granted.has(p.id));
  const st = (pid) => stats.find((s) => s.user_id === uid && s.presentation_id === pid);
  const grantRows = grants.map((g) => {
    const exp = ts(g.expires_at), lvl = level(exp), s = st(g.presentation_id);
    return `<div class="grant"><div class="grant-main"><b>${esc(g.presentations?.title)}</b>
        <div>${badge(exp)} <span class="muted small">${exp ? 'עד ' + fmtDate(exp) : ''}</span></div>
        <div class="muted small">${s ? s.view_count : 0} צפיות${s ? ' · אחרונה ' + fmtDate(s.last_view) : ''}</div></div>
      <div class="grant-actions">
        <button class="btn btn-sm btn-ghost" data-act="extend" data-grant="${g.id}" data-exp="${exp ?? ''}" data-days="7">+7 ימים</button>
        <button class="btn btn-sm btn-ghost" data-act="extend" data-grant="${g.id}" data-exp="${exp ?? ''}" data-days="30">+חודש</button>
        <details class="inline-details"><summary class="btn btn-sm btn-ghost">קביעה…</summary>
          <form data-form="setGrant" data-grant="${g.id}" class="stack pop">${durationHtml('זמן צפייה חדש (מעכשיו)')}<button class="btn btn-sm">שמירה</button></form></details>
        ${lvl !== 'expired' ? `<button class="btn btn-sm btn-ghost btn-danger-text" data-act="expireGrant" data-grant="${g.id}" data-confirm="להפסיק את הגישה מיידית?">הפסקה</button>` : ''}
        <button class="btn btn-sm btn-ghost btn-danger-text" data-act="deleteGrant" data-grant="${g.id}" data-confirm="להסיר את המצגת מהמשתמש?" title="הסרה">✕</button>
      </div></div>`;
  }).join('');

  shell(`<p><a href="#/admin/users">→ חזרה למשתמשים</a></p>
  <div class="page-head"><div><h1>${esc(u.full_name)} <span class="status status-${u.status}">${statusLabel[u.status]}</span></h1>
      <div class="muted" dir="ltr" style="text-align:right">@${esc(u.username)}</div></div>
    <div class="actions">
      ${u.status === 'approved' ? `<button class="btn btn-ghost btn-danger-text" data-act="status" data-user="${u.id}" data-status="blocked" data-confirm="לחסום את ${esc(u.full_name)}? הוא ינותק מיד.">חסימה</button>` : ''}
      ${['blocked', 'rejected'].includes(u.status) ? `<button class="btn btn-ghost" data-act="status" data-user="${u.id}" data-status="approved">הפעלה מחדש</button>` : ''}
      <button class="btn btn-danger" data-act="deleteUser" data-user="${u.id}" data-confirm="למחוק לצמיתות את ${esc(u.full_name)}?">מחיקה</button>
    </div></div>

  ${u.status === 'pending' ? `<section class="card highlight"><h2>אישור בקשת הרשמה</h2>
    <form data-form="approve" data-user="${u.id}" class="stack"><fieldset><legend>מצגות לצפייה</legend>${presCheckboxes(pres)}</fieldset>
      ${durationHtml()}<div class="row"><button class="btn btn-ok">אישור</button>
      <button type="button" class="btn btn-ghost btn-danger-text" data-act="status" data-user="${u.id}" data-status="rejected" data-confirm="לדחות את הבקשה?">דחיית הבקשה</button></div></form></section>` : ''}

  <div class="two-col">
    <section class="card"><h2>פרטים</h2>
      <dl class="dl"><dt>טלפון</dt><dd dir="ltr">${esc(u.phone || '—')}</dd><dt>אימייל</dt><dd dir="ltr">${esc(u.email || '—')}</dd>
        <dt>נרשם</dt><dd>${fmtDate(u.created_at)}</dd><dt>אושר</dt><dd>${fmtDate(u.approved_at)}</dd>
        <dt>התחברות אחרונה</dt><dd>${fmtDate(u.last_login_at)}</dd>${u.user_note ? `<dt>הערת הנרשם</dt><dd>${esc(u.user_note)}</dd>` : ''}</dl>
      <details class="mt"><summary class="link">עריכת פרטים</summary>
        <form data-form="editUser" data-user="${u.id}" class="stack mt">
          <label class="field">שם מלא<input name="full_name" value="${esc(u.full_name)}" required></label>
          <label class="field">שם משתמש (לא ניתן לשינוי)<input value="${esc(u.username)}" class="readonly" readonly dir="ltr"></label>
          <div class="row"><label class="field grow">טלפון<input name="phone" value="${esc(u.phone || '')}" dir="ltr"></label>
            <label class="field grow">אימייל<input name="email" value="${esc(u.email || '')}" dir="ltr"></label></div>
          <label class="field">הערה פנימית (רק אתה רואה)<textarea name="admin_note" rows="2">${esc(u.admin_note || '')}</textarea></label>
          <button class="btn">שמירה</button></form></details>
      ${u.admin_note ? `<div class="note mt">📝 ${esc(u.admin_note)}</div>` : ''}
    </section>
    <section class="card"><h2>אבטחה</h2>
      ${u.reset_requested_at ? `<div class="alert alert-error">המשתמש ביקש סיסמה חדשה (${fmtDate(u.reset_requested_at)})${u.reset_note ? `: "${esc(u.reset_note)}"` : ''}</div>` : ''}
      <form data-form="userPassword" data-user="${u.id}" class="stack">
        <label class="field">סיסמה חדשה<input name="password" minlength="6" required dir="ltr" autocomplete="new-password"></label>
        <button class="btn btn-ghost">איפוס סיסמה</button></form>
      <button class="btn btn-ghost mt" data-act="logoutUser" data-user="${u.id}">ניתוק מכל המכשירים</button>
    </section>
  </div>

  ${u.status !== 'pending' ? `<section class="card"><h2>מצגות וזמן צפייה</h2>
    ${grants.length ? `<div class="grants">${grantRows}</div>` : '<p class="muted">לא שויכו מצגות למשתמש זה.</p>'}
    ${grants.length > 1 ? `<details class="mt"><summary class="link">עדכון זמן לכל המצגות בבת אחת</summary>
      <form data-form="allGrants" data-user="${u.id}" class="stack mt">
        <div class="row"><label class="check"><input type="radio" name="mode" value="extend" checked> הארכה מהתוקף הנוכחי</label>
          <label class="check"><input type="radio" name="mode" value="set"> קביעה מחדש מעכשיו</label></div>
        ${durationHtml()}<button class="btn">עדכון</button></form></details>` : ''}
    ${available.length ? `<hr><h3>הוספת מצגות</h3><form data-form="addGrants" data-user="${u.id}" class="stack">
      <fieldset><legend>בחר מצגות</legend>${presCheckboxes(available, false)}</fieldset>${durationHtml()}
      <button class="btn">הוספת גישה</button></form>` : ''}
  </section>` : ''}`, { title: u.full_name });
}, { auth: 'admin' });

actions.extend = async (el) => {
  const cur = el.dataset.exp ? Number(el.dataset.exp) : null;
  if (cur === null) { flash('success', 'למצגת זו אין הגבלת זמן.'); return route(); }
  const exp = new Date(Math.max(Date.now(), cur) + Number(el.dataset.days) * DAY).toISOString();
  await q(sb.from('grants').update({ expires_at: exp }).eq('id', el.dataset.grant));
  flash('success', 'זמן הצפייה הוארך.'); route();
};
actions.expireGrant = async (el) => {
  await q(sb.from('grants').update({ expires_at: new Date().toISOString() }).eq('id', el.dataset.grant));
  flash('success', 'הגישה הופסקה מיידית.'); route();
};
actions.deleteGrant = async (el) => {
  await q(sb.from('grants').delete().eq('id', el.dataset.grant));
  flash('success', 'הגישה למצגת הוסרה.'); route();
};
actions.deleteUser = async (el) => {
  await q(sb.rpc('admin_delete_user', { p_user: el.dataset.user }));
  flash('success', 'המשתמש נמחק.'); go('#/admin/users');
};
actions.logoutUser = async (el) => {
  await q(sb.rpc('admin_logout_user', { p_user: el.dataset.user }));
  flash('success', 'המשתמש נותק מכל המכשירים.'); route();
};
forms.setGrant = async (form, fd) => {
  const exp = expiryFrom(fd);
  if (exp === undefined) throw new Error('יש להזין משך זמן.');
  await q(sb.from('grants').update({ expires_at: exp }).eq('id', form.dataset.grant));
  flash('success', 'זמן הצפייה עודכן.'); route();
};
forms.allGrants = async (form, fd) => {
  const grants = await q(sb.from('grants').select('id, expires_at').eq('user_id', form.dataset.user));
  const extend = fd.get('mode') === 'extend';
  let n = 0;
  for (const g of grants) {
    if (extend && g.expires_at == null) continue;
    const exp = expiryFrom(fd, extend ? Math.max(Date.now(), ts(g.expires_at)) : Date.now());
    if (exp === undefined) throw new Error('יש להזין משך זמן.');
    await q(sb.from('grants').update({ expires_at: exp }).eq('id', g.id)); n++;
  }
  flash('success', n ? 'זמן הצפייה עודכן לכל המצגות.' : 'לא בוצע שינוי.'); route();
};
forms.addGrants = async (form, fd) => {
  const exp = expiryFrom(fd);
  if (exp === undefined) throw new Error('יש לבחור משך זמן.');
  const n = await upsertGrants(form.dataset.user, fd.getAll('pres').map(Number), exp);
  flash(n ? 'success' : 'error', n ? `ניתנה גישה ל-${n} מצגות.` : 'יש לבחור לפחות מצגת אחת.'); route();
};
forms.editUser = async (form, fd) => {
  await q(sb.from('profiles').update({ full_name: fd.get('full_name').trim(), phone: fd.get('phone').trim() || null, email: fd.get('email').trim() || null, admin_note: fd.get('admin_note').trim() || null }).eq('id', form.dataset.user));
  flash('success', 'הפרטים עודכנו.'); route();
};
actions.dismissReset = async (el) => {
  await q(sb.from('profiles').update({ reset_requested_at: null, reset_note: null }).eq('id', el.dataset.user));
  flash('success', 'הבקשה הוסרה.'); route();
};
forms.userPassword = async (form, fd) => {
  await q(sb.rpc('admin_set_password', { p_user: form.dataset.user, p_password: fd.get('password') }));
  flash('success', 'הסיסמה עודכנה והמשתמש נותק.'); route();
};

// ---------- presentations
on(/^\/admin\/presentations$/, async () => {
  loading();
  const [pres, grants, stats] = await Promise.all([allPresentations(), q(sb.from('grants').select('presentation_id, expires_at')), q(sb.rpc('admin_view_stats'))]);
  const items = pres.map((p, i) => {
    const active = grants.filter((g) => g.presentation_id === p.id && level(ts(g.expires_at)) !== 'expired').length;
    const views = stats.filter((s) => s.presentation_id === p.id).reduce((a, s) => a + Number(s.view_count), 0);
    return `<div class="card pitem">
      <div class="pitem-order">
        <button class="icon-btn" data-act="move" data-index="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} title="למעלה">▲</button>
        <button class="icon-btn" data-act="move" data-index="${i}" data-dir="1" ${i === pres.length - 1 ? 'disabled' : ''} title="למטה">▼</button></div>
      <div class="pitem-main"><h3>${esc(p.title)}</h3>${p.description ? `<p class="muted">${esc(p.description)}</p>` : ''}
        <div class="muted small">${esc(p.original_name || '')} · ${fmtSize(p.size)} · הועלה ${fmtDate(p.created_at)}</div>
        <div class="small"><b>${active}</b> צופים עם גישה פעילה · <b>${views}</b> צפיות</div>
        <details class="mt"><summary class="link">עריכה</summary>
          <form data-form="editPres" data-id="${p.id}" class="stack mt">
            <label class="field">כותרת<input name="title" value="${esc(p.title)}" required></label>
            <label class="field">תיאור<input name="description" value="${esc(p.description || '')}"></label>
            <button class="btn btn-sm">שמירה</button></form></details></div>
      <div class="pitem-actions"><a class="btn btn-sm btn-ghost" href="#/admin/preview/${p.id}">תצוגה מקדימה</a>
        <button class="btn btn-sm btn-ghost btn-danger-text" data-act="deletePres" data-id="${p.id}" data-path="${esc(p.storage_path)}" data-confirm="למחוק את המצגת &quot;${esc(p.title)}&quot;? כל הגישות אליה יוסרו.">מחיקה</button></div>
    </div>`;
  }).join('');
  state.presOrder = pres.map((p) => p.id);
  shell(`<h1>מצגות</h1>
  <section class="card"><h2>העלאת מצגת חדשה</h2>
    <p class="muted small">יש להעלות קובץ PDF (עד 50MB). מ-PowerPoint: קובץ ← שמירה בשם ← PDF. מ-Google Slides: קובץ ← הורדה ← PDF.</p>
    <form data-form="upload" class="stack" data-busy="מעלה… נא להמתין">
      <label class="dropzone" data-dropzone><input type="file" name="file" accept="application/pdf,.pdf" required><span data-dropzone-label>גרור לכאן קובץ PDF או לחץ לבחירה</span></label>
      <div class="row"><label class="field grow">כותרת<input name="title" placeholder="אם ריק – שם הקובץ"></label><label class="field grow">תיאור קצר<input name="description"></label></div>
      <details><summary class="link">לתת גישה לכל המשתמשים המאושרים</summary>
        <div class="stack mt"><label class="check"><input type="checkbox" name="grant_all" value="1"> כן, לתת גישה לכל המשתמשים המאושרים</label>${durationHtml()}</div></details>
      <button class="btn">העלאה</button></form></section>
  ${pres.length ? `<div class="plist">${items}</div>` : '<div class="card empty">עדיין לא הועלו מצגות.</div>'}`, { title: 'מצגות' });
}, { auth: 'admin' });

forms.upload = async (form, fd) => {
  const file = fd.get('file');
  if (!file || !file.size) throw new Error('יש לבחור קובץ PDF.');
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (String.fromCharCode(...head) !== '%PDF-') throw new Error('הקובץ אינו PDF תקין.');
  if (file.size > 50 * 1048576) throw new Error('הקובץ גדול מדי (עד 50MB).');
  const path = `${crypto.randomUUID()}.pdf`;
  await q(sb.storage.from(BUCKET).upload(path, file, { contentType: 'application/pdf' }));
  const pres = await allPresentations();
  const maxOrder = pres.reduce((a, p) => Math.max(a, p.sort_order), 0);
  const title = (fd.get('title') || '').trim() || file.name.replace(/\.pdf$/i, '');
  const row = await q(sb.from('presentations').insert({ title, description: (fd.get('description') || '').trim() || null, storage_path: path, original_name: file.name, size: file.size, sort_order: maxOrder + 1 }).select().single());
  if (fd.get('grant_all')) {
    const exp = expiryFrom(fd);
    const users = await q(sb.from('profiles').select('id').eq('status', 'approved').neq('role', 'admin'));
    if (exp !== undefined && users.length) {
      await q(sb.from('grants').upsert(users.map((u) => ({ user_id: u.id, presentation_id: row.id, expires_at: exp })), { onConflict: 'user_id,presentation_id', ignoreDuplicates: true }));
    }
  }
  flash('success', `המצגת "${title}" הועלתה.`); route();
};
forms.editPres = async (form, fd) => {
  await q(sb.from('presentations').update({ title: fd.get('title').trim(), description: fd.get('description').trim() || null }).eq('id', form.dataset.id));
  flash('success', 'המצגת עודכנה.'); route();
};
actions.move = async (el) => {
  const list = [...state.presOrder], i = Number(el.dataset.index), j = i + Number(el.dataset.dir);
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  await Promise.all(list.map((id, k) => q(sb.from('presentations').update({ sort_order: k + 1 }).eq('id', id))));
  route();
};
actions.deletePres = async (el) => {
  await q(sb.from('presentations').delete().eq('id', el.dataset.id));
  await sb.storage.from(BUCKET).remove([el.dataset.path]);
  flash('success', 'המצגת נמחקה.'); route();
};
on(/^\/admin\/preview\/(\d+)$/, async (m) => {
  const p = await q(sb.from('presentations').select('*').eq('id', m[1]).maybeSingle());
  if (!p) return go('#/admin/presentations');
  openViewer(p, { expires: null, watermark: 'תצוגה מקדימה · מנהל', back: '#/admin/presentations' });
}, { auth: 'admin' });

// ---------- settings
on(/^\/admin\/settings$/, async () => {
  const s = await getSettings();
  shell(`<h1>הגדרות</h1>
  <section class="card"><h2>קישור הרשמה</h2>
    <div class="copy-row"><input id="invite" class="mono" value="${esc(inviteUrl(s.invite_code))}" readonly dir="ltr"><button class="btn" data-act="copy" data-target="#invite">העתקה</button></div>
    <button class="btn btn-ghost mt" data-act="regenInvite" data-confirm="ליצור קישור חדש? הקישור הנוכחי יפסיק לעבוד.">יצירת קישור חדש (ביטול הקישור הנוכחי)</button></section>
  <section class="card"><h2>כללי</h2>
    <form data-form="settings" class="stack">
      <label class="field">שם האתר<input name="site_title" value="${esc(s.site_title)}"></label>
      <label class="check"><input type="checkbox" name="registration_open" value="1" ${s.registration_open === '1' ? 'checked' : ''}> ההרשמה דרך הקישור פתוחה</label>
      <label class="check"><input type="checkbox" name="single_session" value="1" ${s.single_session === '1' ? 'checked' : ''}> מכשיר אחד בלבד לכל משתמש (התחברות חדשה מנתקת את הקודמת – מונע שיתוף סיסמאות)</label>
      <button class="btn">שמירה</button></form></section>
  <section class="card"><h2>קוד שחזור למנהל</h2>
    <p class="muted small">אם תשכח את סיסמת המנהל: במסך ההתחברות ← "שכחתי סיסמה" ← "שחזור עם קוד שחזור". שמור את הקוד במקום בטוח מחוץ לאתר (למשל במנהל סיסמאות), ואל תשתף אותו.</p>
    <div class="copy-row"><input id="rcode" class="mono" value="${esc(s.recovery_code || '')}" readonly dir="ltr">
      <button class="btn" data-act="copy" data-target="#rcode">העתקה</button></div>
    <button class="btn btn-ghost mt" data-act="regenRecovery" data-confirm="ליצור קוד שחזור חדש? הקוד הנוכחי יפסיק לעבוד.">יצירת קוד חדש</button></section>
  <section class="card"><h2>שינוי סיסמת מנהל</h2>
    <form data-form="adminPassword" class="stack"><div class="row">
      <label class="field grow">סיסמה חדשה<input type="password" name="password" minlength="8" required autocomplete="new-password"></label>
      <label class="field grow">אימות<input type="password" name="password2" minlength="8" required autocomplete="new-password"></label></div>
      <button class="btn btn-ghost">עדכון סיסמה</button></form></section>`, { title: 'הגדרות' });
}, { auth: 'admin' });
forms.settings = async (form, fd) => {
  const title = (fd.get('site_title') || '').trim().slice(0, 80) || 'מצגות';
  await q(sb.from('settings').upsert([
    { key: 'site_title', value: title },
    { key: 'registration_open', value: fd.get('registration_open') ? '1' : '0' },
    { key: 'single_session', value: fd.get('single_session') ? '1' : '0' },
  ]));
  state.siteTitle = title;
  flash('success', 'ההגדרות נשמרו.'); route();
};
actions.regenInvite = async () => {
  await q(sb.rpc('admin_regenerate_invite'));
  flash('success', 'נוצר קישור הרשמה חדש. הקישור הקודם הפסיק לעבוד.'); route();
};
actions.regenRecovery = async () => {
  await q(sb.rpc('admin_regenerate_recovery'));
  flash('success', 'נוצר קוד שחזור חדש. הקוד הקודם הפסיק לעבוד.'); route();
};
forms.adminPassword = async (form, fd) => {
  if (fd.get('password') !== fd.get('password2')) throw new Error('הסיסמאות אינן תואמות.');
  const { error } = await sb.auth.updateUser({ password: fd.get('password') });
  if (error) throw error;
  flash('success', 'סיסמת המנהל עודכנה.'); route();
};

// ---------------------------------------------------------------- boot
async function loadProfile() {
  const { data: { session } } = await sb.auth.getSession();
  state.session = session;
  state.profile = null;
  if (!session) return;
  const p = await q(sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle());
  if (p && p.status === 'approved') state.profile = p;
  else await sb.auth.signOut();
  if (state.profile?.role === 'admin') { try { await getSettings(); } catch (e) { console.error(e); } }
}

async function boot() {
  if (!configured) {
    app.innerHTML = `<div class="center-page"><main class="wrap main"><div class="card narrow"><h1>האתר עדיין לא מחובר</h1>
      <p>יש להזין את פרטי Supabase בקובץ <code class="inline">docs/config.js</code>. ההוראות ב-README.</p></div></main></div>`;
    return;
  }
  try {
    const info = await q(sb.rpc('public_info', {}));
    state.siteTitle = info.site_title || 'מצגות';
  } catch (e) { console.error(e); }
  await loadProfile();
  sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && state.profile) {
      state.profile = null; flash('error', 'נותקת מהמערכת.'); go('#/login');
    }
  });
  // single-device enforcement for viewers
  setInterval(async () => {
    if (!state.profile || isAdmin()) return;
    const { data } = await sb.rpc('session_check');
    if (data === false) {
      state.profile = null; await sb.auth.signOut({ scope: 'local' });
      flash('error', 'החשבון התחבר ממכשיר אחר, ולכן נותקת.'); go('#/login');
    }
  }, 60000);
  addEventListener('hashchange', route);
  route();
}
boot();
