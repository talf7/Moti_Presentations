import * as pdfjsLib from '/static/pdfjs/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = '/static/pdfjs/pdf.worker.min.mjs';

const root = document.getElementById('viewer');
const stage = document.getElementById('stage');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const loading = document.getElementById('loading');
const pageInput = document.getElementById('pageInput');
const pageCount = document.getElementById('pageCount');
const prevBtn = document.getElementById('prev');
const nextBtn = document.getElementById('next');

let pdf = null, page = 1, renderTask = null, pending = null;

// block casual copying
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && ['s', 'p', 'c'].includes(e.key.toLowerCase())) e.preventDefault();
});

// tiled watermark with the viewer's name
function drawWatermark() {
  const wm = document.getElementById('watermark');
  wm.innerHTML = '';
  const text = root.dataset.watermark || '';
  const { width, height } = stage.getBoundingClientRect();
  for (let y = -40; y < height + 80; y += 140) {
    for (let x = -80; x < width + 200; x += 320) {
      const s = document.createElement('span');
      s.textContent = text;
      s.style.left = `${x + ((y / 140) % 2) * 160}px`;
      s.style.top = `${y}px`;
      wm.appendChild(s);
    }
  }
}

async function render(n) {
  if (!pdf) return;
  if (renderTask) { pending = n; return; }
  page = Math.min(Math.max(1, n), pdf.numPages);
  const p = await pdf.getPage(page);
  const box = stage.getBoundingClientRect();
  const pad = window.innerWidth < 600 ? 8 : 24;
  const base = p.getViewport({ scale: 1 });
  const scale = Math.min((box.width - pad * 2) / base.width, (box.height - pad * 2) / base.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const vp = p.getViewport({ scale: scale * dpr });
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  canvas.style.width = `${Math.floor(vp.width / dpr)}px`;
  canvas.style.height = `${Math.floor(vp.height / dpr)}px`;
  renderTask = p.render({ canvasContext: ctx, viewport: vp });
  try { await renderTask.promise; } catch (_) { /* cancelled */ }
  renderTask = null;
  pageInput.value = page;
  prevBtn.disabled = page <= 1;
  nextBtn.disabled = page >= pdf.numPages;
  try { sessionStorage.setItem(`page:${root.dataset.file}`, page); } catch (_) {}
  if (pending != null) { const q = pending; pending = null; render(q); }
}

const go = (delta) => render(page + delta);
prevBtn.onclick = () => go(-1);
nextBtn.onclick = () => go(1);
document.getElementById('prevZone').onclick = () => go(-1);
document.getElementById('nextZone').onclick = () => go(1);
pageInput.onchange = () => render(parseInt(pageInput.value, 10) || 1);

// Hebrew (RTL) direction: left = forward
document.addEventListener('keydown', (e) => {
  if (e.target === pageInput) return;
  if (['ArrowLeft', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); go(1); }
  else if (['ArrowRight', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); go(-1); }
  else if (e.key === 'Home') render(1);
  else if (e.key === 'End' && pdf) render(pdf.numPages);
  else if (e.key.toLowerCase() === 'f') toggleFs();
});

// swipe
let sx = null, sy = null;
stage.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
stage.addEventListener('touchend', (e) => {
  if (sx == null) return;
  const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx > 0 ? 1 : -1); // RTL: swipe right = next
  sx = sy = null;
});

// fullscreen (with fallback for iPhone)
function toggleFs() {
  if (document.fullscreenElement) return document.exitFullscreen();
  if (root.classList.contains('fs-fallback')) { root.classList.remove('fs-fallback'); return setTimeout(() => render(page), 50); }
  if (root.requestFullscreen) root.requestFullscreen().catch(() => { root.classList.add('fs-fallback'); render(page); });
  else { root.classList.add('fs-fallback'); setTimeout(() => render(page), 50); }
}
document.getElementById('fs').onclick = toggleFs;
stage.addEventListener('dblclick', toggleFs);

let rt;
window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { drawWatermark(); render(page); }, 120); });
document.addEventListener('fullscreenchange', () => setTimeout(() => { drawWatermark(); render(page); }, 80));

// stop viewing when access expires
const expires = Number(root.dataset.expires || 0);
if (expires) {
  const check = () => { if (Date.now() >= expires) { alert('תקופת הצפייה במצגת זו הסתיימה.'); location.href = '/my'; } };
  setInterval(check, 15000);
}

(async () => {
  try {
    const res = await fetch(root.dataset.file, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(res.status);
    const data = new Uint8Array(await res.arrayBuffer());
    pdf = await pdfjsLib.getDocument({ data, isEvalSupported: false, standardFontDataUrl: '/static/pdfjs-fonts/', cMapUrl: '/static/pdfjs-cmaps/', cMapPacked: true }).promise;
    pageCount.textContent = pdf.numPages;
    pageInput.max = pdf.numPages;
    loading.remove();
    drawWatermark();
    let start = 1;
    try { start = parseInt(sessionStorage.getItem(`page:${root.dataset.file}`), 10) || 1; } catch (_) {}
    render(start);
  } catch (err) {
    loading.textContent = 'לא ניתן לטעון את המצגת. נסה לרענן את הדף.';
    console.error(err);
  }
})();
