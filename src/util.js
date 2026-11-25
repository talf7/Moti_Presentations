const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

function plural(n, one, many, two) {
  if (n === 1) return one;
  if (n === 2 && two) return two;
  return `${n} ${many}`;
}

// Human-readable Hebrew remaining time
function formatRemaining(expiresAt, now = Date.now()) {
  if (expiresAt == null) return 'ללא הגבלת זמן';
  let ms = expiresAt - now;
  if (ms <= 0) return 'פג תוקף';
  const days = Math.floor(ms / DAY);
  ms -= days * DAY;
  const hours = Math.floor(ms / HOUR);
  ms -= hours * HOUR;
  const minutes = Math.floor(ms / 60000);
  const parts = [];
  if (days) parts.push(plural(days, 'יום אחד', 'ימים', 'יומיים'));
  if (hours && days < 7) parts.push(plural(hours, 'שעה אחת', 'שעות', 'שעתיים'));
  if (!days && minutes) parts.push(plural(minutes, 'דקה אחת', 'דקות', 'שתי דקות'));
  if (!parts.length) return 'פחות מדקה';
  return parts.join(' ו-');
}

function remainingLevel(expiresAt, now = Date.now()) {
  if (expiresAt == null) return 'ok';
  const ms = expiresAt - now;
  if (ms <= 0) return 'expired';
  if (ms < 2 * DAY) return 'warn';
  return 'ok';
}

const dtf = new Intl.DateTimeFormat('he-IL', {
  timeZone: process.env.TZ_DISPLAY || 'Asia/Jerusalem',
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
function formatDate(ts) {
  if (ts == null) return '—';
  return dtf.format(new Date(ts));
}

function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Compute an expiry timestamp from a form body.
 *   unlimited=1          -> null
 *   until=YYYY-MM-DD     -> end of that day (Israel time approx: 23:59 local server)
 *   amount + unit        -> now + amount*unit
 * `base` lets extensions start from the current expiry.
 */
function expiryFromForm(body, base = Date.now()) {
  if (body.unlimited === '1' || body.unlimited === 'on') return null;
  if (body.until) {
    const d = new Date(`${body.until}T23:59:00`);
    if (!isNaN(d)) return d.getTime();
  }
  const amount = Math.max(0, parseFloat(body.amount || '0'));
  const unit = { hours: HOUR, days: DAY, weeks: 7 * DAY, months: 30 * DAY }[body.unit] || DAY;
  if (!amount) return undefined;
  return base + amount * unit;
}

module.exports = { formatRemaining, remainingLevel, formatDate, formatSize, expiryFromForm, HOUR, DAY };
