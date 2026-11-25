(function () {
  // confirm dialogs
  document.addEventListener('submit', (e) => {
    const msg = e.target.getAttribute('data-confirm');
    if (msg && !confirm(msg)) e.preventDefault();
    const btn = e.target.querySelector('[data-upload-btn]');
    if (btn && !e.defaultPrevented) { btn.disabled = true; btn.textContent = 'מעלה… נא להמתין'; }
  });

  // copy buttons
  document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    const input = document.querySelector(b.getAttribute('data-copy'));
    try { await navigator.clipboard.writeText(input.value); } catch { input.select(); document.execCommand('copy'); }
    const old = b.textContent; b.textContent = 'הועתק ✓'; setTimeout(() => (b.textContent = old), 1600);
  }));

  // duration pickers
  document.querySelectorAll('[data-duration]').forEach((fs) => {
    const amount = fs.querySelector('[name=amount]'), unit = fs.querySelector('[name=unit]');
    const until = fs.querySelector('[name=until]'), unlimited = fs.querySelector('[name=unlimited]');
    const chips = fs.querySelectorAll('.chip');
    const clearChips = () => chips.forEach((c) => c.classList.remove('on'));
    chips.forEach((c) => c.addEventListener('click', () => {
      amount.value = c.dataset.amount; unit.value = c.dataset.unit; until.value = ''; unlimited.checked = false;
      clearChips(); c.classList.add('on'); sync();
    }));
    const sync = () => {
      const off = unlimited.checked;
      [amount, unit, until].forEach((el) => (el.disabled = off));
      amount.disabled = unit.disabled = off || !!until.value;
    };
    [amount, unit].forEach((el) => el.addEventListener('input', clearChips));
    until.addEventListener('input', () => { clearChips(); sync(); });
    unlimited.addEventListener('change', sync);
    sync();
  });

  // dropzone label
  document.querySelectorAll('[data-dropzone]').forEach((dz) => {
    const input = dz.querySelector('input'), label = dz.querySelector('[data-dropzone-label]');
    input.addEventListener('change', () => { if (input.files[0]) label.textContent = '📄 ' + input.files[0].name; });
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.add('over')));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, () => dz.classList.remove('over')));
  });

  // live remaining-time badges
  const fmt = (ms) => {
    if (ms <= 0) return 'פג תוקף';
    const d = Math.floor(ms / 864e5), h = Math.floor((ms % 864e5) / 36e5), m = Math.floor((ms % 36e5) / 6e4);
    const p = (n, one, two, many) => (n === 1 ? one : n === 2 && two ? two : `${n} ${many}`);
    const parts = [];
    if (d) parts.push(p(d, 'יום אחד', 'יומיים', 'ימים'));
    if (h && d < 7) parts.push(p(h, 'שעה אחת', 'שעתיים', 'שעות'));
    if (!d && m) parts.push(p(m, 'דקה אחת', 'שתי דקות', 'דקות'));
    return parts.length ? parts.join(' ו-') : 'פחות מדקה';
  };
  const badges = document.querySelectorAll('[data-expires]');
  const tick = () => badges.forEach((b) => {
    const ms = Number(b.dataset.expires) - Date.now();
    const prefix = b.textContent.trim().startsWith('נותרו') ? 'נותרו ' : '';
    b.textContent = ms > 0 ? prefix + fmt(ms) : 'פג תוקף';
    b.classList.toggle('badge-ok', ms > 2 * 864e5);
    b.classList.toggle('badge-warn', ms > 0 && ms <= 2 * 864e5);
    b.classList.toggle('badge-expired', ms <= 0);
  });
  if (badges.length) setInterval(tick, 30000);
})();
