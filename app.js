'use strict';
/* ===================== util ===================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
function el(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  kids.flat().forEach(c => c != null && e.append(c));
  return e;
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
let uid = 0; const nid = () => ++uid;

function toast(msg, kind) {
  const t = el('div', { class: 'toast ' + (kind || ''), text: msg });
  $('#toasts').append(t);
  setTimeout(() => t.remove(), kind === 'err' ? 6000 : 3200);
}
function busy(on, text) { $('#busy').classList.toggle('on', !!on); if (text) $('#busy-t').textContent = text; }
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));

async function saveFile(filename, data) {
  let dl = null;
  try { if (window.claude && claude.use) dl = await claude.use('downloads'); } catch (e) { dl = null; }
  if (dl) {
    try { await dl.save({ filename, data }); toast('Tersimpan: ' + filename, 'ok'); }
    catch (e) {
      if (e && e.code === 'declined') toast('Penyimpanan dibatalkan');
      else toast('Gagal menyimpan: ' + ((e && (e.message || e.code)) || 'tidak diketahui'), 'err');
    }
    return;
  }
  toast('Jika unduhan tidak muncul, buka aplikasi ini di tab browser biasa.');
  const blob = data instanceof Blob ? data : new Blob([data]);
  const a = el('a', { href: URL.createObjectURL(blob), download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 15000);
}
const readBuf = f => f.arrayBuffer();
const baseName = n => n.replace(/\.[^.]+$/, '');
const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src; s.onload = res;
    s.onerror = () => rej(new Error('Gagal memuat ' + src)); document.head.append(s);
  });
}
function canvasToBlob(c, type, q) { return new Promise(r => c.toBlob(r, type, q)); }
async function bitmapOf(file) {
  try { return await createImageBitmap(file); }
  catch (e) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url; await img.decode();
      return img;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
  }
}
const imgW = i => i.naturalWidth || i.width, imgH = i => i.naturalHeight || i.height;
function dropzone(zone, input, onFiles) {
  input.addEventListener('change', () => { if (input.files.length) onFiles([...input.files]); input.value = ''; });
  ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.remove('over'); }));
  zone.addEventListener('drop', e => { const f = [...e.dataTransfer.files]; if (f.length) onFiles(f); });
}
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

/* tabs */
function showTab(name) {
  if (!['sign', 'bg', 'merge'].includes(name)) name = 'sign';
  $$('nav.tabs button').forEach(x => x.setAttribute('aria-selected', x.dataset.tab === name));
  $$('.panel').forEach(p => p.classList.toggle('on', p.id === 'panel-' + name));
  updateFab();
}
$$('nav.tabs button').forEach(b => b.addEventListener('click', () => {
  showTab(b.dataset.tab);
  try { history.replaceState(null, '', '#' + b.dataset.tab); } catch (e) { }
  scrollTo({ top: 0 });
}));
addEventListener('hashchange', () => showTab(location.hash.slice(1)));
const isMobile = () => matchMedia('(max-width:860px)').matches;
function activeTab() { return ($('nav.tabs [aria-selected=true]') || {}).dataset?.tab; }
function updateFab() {
  const t = activeTab(), f = $('#fab');
  const cfg = t === 'sign' && sign.pdf ? ['Unduh PDF', '#sign-export'] : t === 'bg' && bg.src ? ['Unduh foto', '#bg-export'] : t === 'merge' && mg.files.length ? ['Gabungkan PDF', '#mg-run'] : null;
  f.classList.toggle('show', !!cfg); if (cfg) { f.textContent = cfg[0]; f.dataset.t = cfg[1]; }
}
$('#fab').addEventListener('click', e => { const b = $(e.currentTarget.dataset.t); if (b && !b.disabled) b.click(); });
function goTo(node) { if (node && isMobile()) setTimeout(() => node.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80); }

/* ===================== TANDA TANGAN ===================== */
const sign = { bytes: null, name: '', pdf: null, pages: [], sigs: [], items: [], sel: null };

function cropTransparent(c, pad = 8) {
  const ctx = c.getContext('2d'), w = c.width, h = c.height;
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (d[(y * w + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  return o;
}
function addSig(canvas) {
  const out = cropTransparent(canvas);
  if (!out) { toast('Tanda tangan masih kosong', 'err'); return false; }
  sign.sigs.push({ id: nid(), url: out.toDataURL('image/png'), ratio: out.width / out.height });
  renderSigList(); toast('Tanda tangan disimpan. Tekan "Tempel" untuk memakainya.', 'ok');
  return true;
}
function renderSigList() {
  const box = $('#sig-list'); box.textContent = '';
  $('#sig-empty').style.display = sign.sigs.length ? 'none' : '';
  sign.sigs.forEach(s => box.append(el('div', { class: 'sigcard' },
    el('img', { src: s.url, alt: 'Tanda tangan' }),
    el('div', { class: 'acts' },
      el('button', { class: 'btn primary', text: 'Tempel', onclick: () => placeSig(s) }),
      el('button', { class: 'btn danger', text: '✕', title: 'Hapus', onclick: () => { sign.sigs = sign.sigs.filter(x => x !== s); renderSigList(); } })))));
}

/* mode tabs */
$$('#sig-mode button').forEach(b => b.addEventListener('click', () => {
  $$('#sig-mode button').forEach(x => x.setAttribute('aria-pressed', x === b));
  ['draw', 'upload', 'type'].forEach(m => $('#sm-' + m).style.display = m === b.dataset.m ? '' : 'none');
  if (b.dataset.m === 'type') drawTyped();
}));

/* pad */
(function () {
  const c = $('#pad'), ctx = c.getContext('2d');
  let color = '#111111', drawing = false, last = null;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const pos = e => { const r = c.getBoundingClientRect(); return { x: (e.clientX - r.left) * c.width / r.width, y: (e.clientY - r.top) * c.height / r.height }; };
  const lw = () => +$('#pen-w').value * 1.6;
  c.addEventListener('pointerdown', e => {
    c.setPointerCapture(e.pointerId); drawing = true; last = pos(e);
    ctx.strokeStyle = color; ctx.lineWidth = lw(); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(last.x + .01, last.y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(last.x, last.y);
  });
  c.addEventListener('pointermove', e => {
    if (!drawing) return;
    const p = pos(e), mid = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 };
    ctx.strokeStyle = color; ctx.lineWidth = lw();
    ctx.quadraticCurveTo(last.x, last.y, mid.x, mid.y); ctx.stroke(); ctx.beginPath(); ctx.moveTo(mid.x, mid.y); last = p;
  });
  const end = () => { drawing = false; };
  c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
  $('#pad-clear').addEventListener('click', () => ctx.clearRect(0, 0, c.width, c.height));
  $('#pad-save').addEventListener('click', () => { if (addSig(c)) ctx.clearRect(0, 0, c.width, c.height); });
  $$('#pen-colors .sw').forEach(b => b.addEventListener('click', () => {
    color = b.dataset.c; $$('#pen-colors .sw').forEach(x => x.setAttribute('aria-pressed', x === b));
  }));
})();

/* upload signature */
const up = { img: null };
function drawUpload() {
  if (!up.img) return;
  const c = $('#up-prev'), ctx = c.getContext('2d');
  const sc = Math.min(1, 900 / imgW(up.img)); c.width = Math.round(imgW(up.img) * sc); c.height = Math.round(imgH(up.img) * sc);
  ctx.drawImage(up.img, 0, 0, c.width, c.height);
  const id = ctx.getImageData(0, 0, c.width, c.height), d = id.data, t = +$('#up-th').value;
  for (let i = 0; i < d.length; i += 4) {
    const l = Math.min(d[i], d[i + 1], d[i + 2]);
    const a = l >= t + 25 ? 0 : l <= t - 25 ? 255 : Math.round(255 * (t + 25 - l) / 50);
    d[i + 3] = Math.min(d[i + 3], a);
  }
  ctx.putImageData(id, 0, 0);
}
$('#sig-img').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try { up.img = await bitmapOf(f); } catch (err) { toast('Gambar tidak bisa dibaca', 'err'); return; }
  $('#up-prev').style.display = 'block'; $('#up-ctl').style.display = ''; $('#up-save').disabled = false; drawUpload(); e.target.value = '';
});
$('#up-th').addEventListener('input', drawUpload);
$('#up-save').addEventListener('click', () => addSig($('#up-prev')));

/* typed signature */
async function drawTyped() {
  const c = $('#ty-prev'), ctx = c.getContext('2d'), font = $('#ty-font').value;
  try { await document.fonts.load(`80px "${font}"`); } catch (e) { }
  ctx.clearRect(0, 0, c.width, c.height);
  const text = $('#ty-text').value || 'Nama Anda';
  let size = 130; ctx.font = `${size}px "${font}", cursive`;
  while (ctx.measureText(text).width > c.width - 40 && size > 30) { size -= 6; ctx.font = `${size}px "${font}", cursive`; }
  ctx.fillStyle = $('#ty-color').value; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, c.width / 2, c.height / 2);
}
['input', 'change'].forEach(ev => { $('#ty-text').addEventListener(ev, drawTyped); $('#ty-font').addEventListener(ev, drawTyped); $('#ty-color').addEventListener(ev, drawTyped); });
$('#ty-save').addEventListener('click', async () => {
  if (!$('#ty-text').value.trim()) { toast('Ketik nama dulu', 'err'); return; }
  await drawTyped();
  const src = $('#ty-prev'), t = document.createElement('canvas'); t.width = src.width; t.height = src.height; t.getContext('2d').drawImage(src, 0, 0);
  addSig(t);
});

/* load document */
dropzone($('#sign-drop'), $('#sign-file'), async files => {
  const f = files[0]; busy(true, 'Membuka dokumen...'); await nextFrame();
  try {
    let bytes;
    if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) bytes = new Uint8Array(await readBuf(f));
    else if (f.type.startsWith('image/')) bytes = await imageToPdfBytes(f);
    else throw new Error('Format tidak didukung. Gunakan PDF atau gambar.');
    await openSignDoc(bytes, f.name);
  } catch (e) { toast(e.message || 'Gagal membuka dokumen', 'err'); }
  busy(false);
});
async function imageToPdfBytes(file) {
  const bmp = await bitmapOf(file), c = document.createElement('canvas');
  c.width = imgW(bmp); c.height = imgH(bmp); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0);
  const jpg = new Uint8Array(await (await canvasToBlob(c, 'image/jpeg', .92)).arrayBuffer());
  const doc = await PDFLib.PDFDocument.create(), im = await doc.embedJpg(jpg);
  const sc = Math.min(1, 595 / im.width), p = doc.addPage([im.width * sc, im.height * sc]);
  p.drawImage(im, { x: 0, y: 0, width: im.width * sc, height: im.height * sc });
  return await doc.save();
}
let pageObserver = null;
async function openSignDoc(bytes, name) {
  let pdf;
  try { pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise; }
  catch (e) { throw new Error(e && e.name === 'PasswordException' ? 'PDF ini dikunci dengan kata sandi.' : 'PDF tidak bisa dibuka (rusak atau tidak valid).'); }
  sign.bytes = bytes; sign.name = name; sign.pdf = pdf; sign.items = []; sign.sel = null; sign.pages = [];
  const box = $('#sign-pages'); box.textContent = ''; $('#sign-empty').style.display = 'none';
  if (pageObserver) pageObserver.disconnect();
  pageObserver = new IntersectionObserver(es => es.forEach(en => {
    if (en.isIntersecting) { pageObserver.unobserve(en.target); renderPage(+en.target.dataset.i); }
  }), { rootMargin: '700px 0px' });
  const maxW = Math.min(880, Math.max(300, $('#sign-viewer').clientWidth || 800));
  for (let i = 0; i < pdf.numPages; i++) {
    const pg = await pdf.getPage(i + 1), vp = pg.getViewport({ scale: 1 });
    const wrap = el('div', { class: 'page' }, el('span', { class: 'num', text: 'Halaman ' + (i + 1) }));
    wrap.dataset.i = i; wrap.style.maxWidth = maxW + 'px'; wrap.style.aspectRatio = vp.width + ' / ' + vp.height;
    wrap.addEventListener('pointerdown', e => { if (e.target === wrap || e.target.tagName === 'CANVAS') selectItem(null); });
    box.append(wrap);
    sign.pages.push({ pg, vp, wrap, rendered: false, maxW });
    pageObserver.observe(wrap);
  }
  $('#sign-info').textContent = `${name} · ${pdf.numPages} halaman`;
  $('#sign-export').disabled = false;
  toast('Dokumen siap. Buat tanda tangan lalu tekan "Tempel".', 'ok'); updateFab(); goTo($('#panel-sign aside .card:nth-child(2)'));
}
async function renderPage(i) {
  const P = sign.pages[i]; if (!P || P.rendered) return; P.rendered = true;
  const dpr = Math.min(window.devicePixelRatio || 1, 2), sc = (P.maxW / P.vp.width) * dpr;
  const vp = P.pg.getViewport({ scale: sc }), c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  await P.pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  P.wrap.prepend(c);
}

/* items */
function currentPage() {
  let best = 0, bd = 1e9; const mid = innerHeight / 2;
  sign.pages.forEach((p, i) => { const r = p.wrap.getBoundingClientRect(), d = Math.abs((r.top + r.bottom) / 2 - mid); if (d < bd) { bd = d; best = i; } });
  return best;
}
function visCenterY(i) {
  const r = sign.pages[i].wrap.getBoundingClientRect();
  return clamp((innerHeight / 2 - r.top) / r.height, .08, .9);
}
function requireDoc() { if (!sign.pdf) { toast('Pilih dokumen PDF dulu', 'err'); return false; } return true; }
function placeSig(s) {
  if (!requireDoc()) return;
  const pi = currentPage(), w = .26, h = w * sign.pages[pi].vp.width / sign.pages[pi].vp.height / s.ratio;
  addItem({ type: 'sig', page: pi, sigId: s.id, x: .5 - w / 2, y: clamp(visCenterY(pi) - h / 2, 0, .95 - h), w });
}
function addText(text) {
  if (!requireDoc() || !text.trim()) return;
  const pi = currentPage();
  addItem({ type: 'text', page: pi, text: text.trim(), x: .12, y: clamp(visCenterY(pi), 0, .95), size: .028 });
}
$('#txt-add').addEventListener('click', () => { addText($('#txt-in').value); $('#txt-in').value = ''; });
$('#txt-in').addEventListener('keydown', e => { if (e.key === 'Enter') $('#txt-add').click(); });
$('#txt-date').addEventListener('click', () => addText(new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })));

function addItem(it) { it.id = nid(); sign.items.push(it); mountItem(it); selectItem(it.id); const e = $(`.item[data-id="${it.id}"]`); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'center' }); return it; }
function styleItem(e, it) {
  e.style.left = it.x * 100 + '%'; e.style.top = it.y * 100 + '%';
  if (it.type === 'sig') { e.style.width = it.w * 100 + '%'; const s = sign.sigs.find(x => x.id === it.sigId) || it.snap; e.style.aspectRatio = String(s.ratio); }
  else e.style.fontSize = it.size * 100 + 'cqw';
}
function mountItem(it) {
  const P = sign.pages[it.page], e = el('div', { class: 'item ' + it.type }); e.dataset.id = it.id;
  if (it.type === 'sig') {
    const s = sign.sigs.find(x => x.id === it.sigId); it.snap = it.snap || { ratio: s.ratio, url: s.url };
    e.append(el('img', { src: it.snap.url, alt: '' }));
  } else e.textContent = it.text;
  e.append(el('span', { class: 'h' }));
  const tb = el('div', { class: 'tb' },
    el('button', { text: 'Salin', title: 'Gandakan di halaman ini', onclick: ev => { ev.stopPropagation(); dupItem(it, it.page, .03); } }),
    el('button', { text: 'Semua halaman', onclick: ev => { ev.stopPropagation(); allPages(it); } }),
    el('button', { class: 'x', text: 'Hapus', onclick: ev => { ev.stopPropagation(); delItem(it.id); } }));
  tb.addEventListener('pointerdown', ev => ev.stopPropagation());
  e.append(tb); styleItem(e, it); P.wrap.append(e);
  e.addEventListener('pointerdown', ev => startDrag(ev, it, e));
}
function dupItem(it, page, off) {
  const n = { ...it, page, x: clamp(it.x + off, 0, .95), y: clamp(it.y + off, 0, .95) };
  addItem(n);
}
function allPages(it) {
  sign.pages.forEach((_, i) => { if (i !== it.page) { const n = { ...it, page: i }; n.id = nid(); sign.items.push(n); mountItem(n); } });
  toast('Ditempel di semua halaman', 'ok');
}
function delItem(id) {
  sign.items = sign.items.filter(x => x.id !== id);
  const e = $(`.item[data-id="${id}"]`); if (e) e.remove(); if (sign.sel === id) sign.sel = null;
}
function selectItem(id) { sign.sel = id; $$('.item').forEach(e => e.classList.toggle('sel', +e.dataset.id === id)); }
document.addEventListener('keydown', e => {
  if ((e.key === 'Delete' || e.key === 'Backspace') && sign.sel && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); delItem(sign.sel); }
});
function startDrag(ev, it, e) {
  ev.preventDefault(); selectItem(it.id);
  const pr = sign.pages[it.page].wrap.getBoundingClientRect(), mode = ev.target.classList.contains('h') ? 'resize' : 'move';
  const sx = ev.clientX, sy = ev.clientY, ox = it.x, oy = it.y, ow = it.w, os = it.size;
  const ew = e.offsetWidth, eh = e.offsetHeight;
  e.setPointerCapture(ev.pointerId);
  const mv = m => {
    const dx = (m.clientX - sx) / pr.width, dy = (m.clientY - sy) / pr.height;
    if (mode === 'move') { it.x = clamp(ox + dx, -.02, 1 - ew / pr.width + .02); it.y = clamp(oy + dy, -.02, 1 - eh / pr.height + .02); }
    else if (it.type === 'sig') it.w = clamp(ow + dx, .05, 1.1 - it.x);
    else it.size = clamp(os * (ew + dx * pr.width) / ew, .01, .15);
    styleItem(e, it);
  };
  const up = () => { e.removeEventListener('pointermove', mv); e.removeEventListener('pointerup', up); e.removeEventListener('pointercancel', up); };
  e.addEventListener('pointermove', mv); e.addEventListener('pointerup', up); e.addEventListener('pointercancel', up);
}

$('#sign-export').addEventListener('click', async () => {
  if (!sign.items.length) { toast('Tempel minimal satu tanda tangan atau teks dulu', 'err'); return; }
  busy(true, 'Menyusun PDF...'); await nextFrame();
  try {
    const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib;
    const doc = await PDFDocument.load(sign.bytes, { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.Helvetica), pages = doc.getPages(), cache = new Map();
    for (const it of sign.items) {
      const page = pages[it.page], box = page.getCropBox ? page.getCropBox() : page.getMediaBox();
      const rot = ((page.getRotation().angle % 360) + 360) % 360, W = box.width, H = box.height;
      const Wd = rot % 180 ? H : W, Hd = rot % 180 ? W : H;
      const toPage = (u, v) => rot === 90 ? [box.x + v, box.y + u] : rot === 180 ? [box.x + W - u, box.y + v] : rot === 270 ? [box.x + W - v, box.y + H - u] : [box.x + u, box.y + H - v];
      const u0 = it.x * Wd, v0 = it.y * Hd;
      if (it.type === 'sig') {
        let img = cache.get(it.sigId);
        if (!img) { const b = Uint8Array.from(atob(it.snap.url.split(',')[1]), c => c.charCodeAt(0)); img = await doc.embedPng(b); cache.set(it.sigId, img); }
        const wd = it.w * Wd, hd = wd / it.snap.ratio, [x, y] = toPage(u0, v0 + hd);
        page.drawImage(img, { x, y, width: wd, height: hd, rotate: degrees(rot) });
      } else {
        const fs = it.size * Wd, [x, y] = toPage(u0, v0 + fs * .85);
        const txt = it.text.replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '?');
        page.drawText(txt, { x, y, size: fs, font, color: rgb(0, 0, 0), rotate: degrees(rot) });
      }
    }
    const out = await doc.save();
    await saveFile(baseName(sign.name) + '-ttd.pdf', new Blob([out], { type: 'application/pdf' }));
  } catch (e) { console.error(e); toast('Gagal membuat PDF: ' + (e.message || e), 'err'); }
  busy(false);
});

/* ===================== GANTI BACKGROUND ===================== */
const bg = { w: 0, h: 0, work: null, src: null, base: null, manual: null, out: null, undo: [], tool: null, color: '#DB1F26', bgImgData: null, hasAI: false, sched: false };
const stage = $('#stage'), bgc = $('#bg-canvas'), bgx = bgc.getContext('2d', { willReadFrequently: true });

dropzone($('#bg-drop'), $('#bg-file'), async files => {
  const f = files[0]; if (!f.type.startsWith('image/')) { toast('Pilih file gambar', 'err'); return; }
  busy(true, 'Membuka foto...'); await nextFrame();
  try {
    const bmp = await bitmapOf(f), sc = Math.min(1, 1800 / Math.max(imgW(bmp), imgH(bmp)));
    const w = Math.round(imgW(bmp) * sc), h = Math.round(imgH(bmp) * sc);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0, w, h);
    Object.assign(bg, { w, h, work: c, src: x.getImageData(0, 0, w, h), base: new Uint8Array(w * h).fill(255), manual: new Uint8Array(w * h), out: new ImageData(w, h), undo: [], hasAI: false, bgImgData: null });
    bgc.width = w; bgc.height = h; bg.name = f.name;
    $('#bg-empty').style.display = 'none'; $('#bg-view').style.display = '';
    ['#bg-tools', '#bg-out'].forEach(s => { $(s).style.opacity = 1; $(s).style.pointerEvents = ''; });
    $('#bg-size').textContent = `${w} × ${h} px`;
    $('#bg-ai-note').textContent = ''; setBgColor(bg.color);
    schedule(); updateCrop(); updateFab(); goTo($('#bg-view'));
  } catch (e) { toast('Foto tidak bisa dibuka', 'err'); }
  busy(false);
});

/* segmentation (MediaPipe, file model disajikan dari halaman ini) */
let segmenter = null, segResolve = null;
async function getSegmenter() {
  if (segmenter) return segmenter;
  if (!window.MP_ASSETS) await loadScript('mp/assets.js');
  if (!window.__mpShim) {
    window.__mpShim = true; const orig = window.fetch.bind(window);
    window.fetch = (u, o) => {
      const s = String((u && u.url) || u);
      for (const k in MP_ASSETS) if (s.endsWith(k)) return Promise.resolve(new Response(Uint8Array.from(atob(MP_ASSETS[k]), c => c.charCodeAt(0))));
      return orig(u, o);
    };
  }
  if (!window.SelfieSegmentation) await loadScript('mp/selfie_segmentation.js');
  const s = new SelfieSegmentation({ locateFile: f => 'mp/' + f });
  s.setOptions({ modelSelection: 0 });
  s.onResults(r => { if (segResolve) segResolve(r); });
  await s.initialize(); segmenter = s; return s;
}
$('#bg-ai').addEventListener('click', async () => {
  if (!bg.src) return;
  busy(true, 'Menjalankan AI (pertama kali agak lama)...'); await nextFrame();
  try {
    const s = await getSegmenter();
    const p = new Promise((res, rej) => { segResolve = res; setTimeout(() => rej(new Error('Waktu habis')), 45000); });
    await s.send({ image: bg.work });
    const r = await p;
    const t = document.createElement('canvas'); t.width = bg.w; t.height = bg.h;
    const tx = t.getContext('2d', { willReadFrequently: true }); tx.drawImage(r.segmentationMask, 0, 0, bg.w, bg.h);
    const d = tx.getImageData(0, 0, bg.w, bg.h).data; let mn = 255, mx = 0;
    for (let i = 3; i < d.length; i += 4 * 97) { if (d[i] < mn) mn = d[i]; if (d[i] > mx) mx = d[i]; }
    const useA = mx - mn > 10, off = useA ? 3 : 0;
    for (let i = 0, n = bg.w * bg.h; i < n; i++) bg.base[i] = d[i * 4 + off];
    bg.manual.fill(0); bg.undo = []; bg.hasAI = true; schedule();
    $('#bg-ai-note').textContent = 'Selesai. Jika ada bagian yang salah, rapikan dengan kuas atau atur ambang tepi.';
  } catch (e) {
    console.error(e);
    $('#bg-ai-note').textContent = 'AI tidak bisa dimuat di sini. Gunakan "Klik warna latar" (cocok untuk latar polos) atau kuas.';
    toast('AI gagal dimuat: ' + (e.message || e), 'err');
  }
  busy(false);
});

/* compose */
function schedule() { if (bg.sched) return; bg.sched = true; requestAnimationFrame(() => { bg.sched = false; draw(); }); }
function compose() {
  const { w, h, src, base, manual, out } = bg, s = src.data, o = out.data, n = w * h;
  const th = +$('#bg-th').value / 100, sf = +$('#bg-soft').value / 100, lo = th - sf, span = Math.max(1e-4, 2 * sf);
  const tr = bg.color === 'transparent', img = bg.color === 'image' ? bg.bgImgData : null;
  let cr = 0, cg = 0, cb = 0;
  if (!tr && !img) { const v = parseInt(bg.color.slice(1), 16); cr = v >> 16; cg = (v >> 8) & 255; cb = v & 255; }
  for (let i = 0; i < n; i++) {
    let m; const mk = manual[i];
    if (mk === 1) m = 1; else if (mk === 2) m = 0;
    else { m = sf === 0 ? (base[i] / 255 >= th ? 1 : 0) : clamp((base[i] / 255 - lo) / span, 0, 1); m = m * m * (3 - 2 * m); }
    const j = i * 4;
    if (tr) { o[j] = s[j]; o[j + 1] = s[j + 1]; o[j + 2] = s[j + 2]; o[j + 3] = Math.round(m * 255); }
    else {
      const br = img ? img[j] : cr, bgg = img ? img[j + 1] : cg, bb = img ? img[j + 2] : cb;
      o[j] = s[j] * m + br * (1 - m); o[j + 1] = s[j + 1] * m + bgg * (1 - m); o[j + 2] = s[j + 2] * m + bb * (1 - m); o[j + 3] = 255;
    }
  }
}
function draw() {
  if (!bg.src) return;
  if ($('#bg-orig').checked) bgx.putImageData(bg.src, 0, 0); else { compose(); bgx.putImageData(bg.out, 0, 0); }
}
['bg-th', 'bg-soft'].forEach(id => $('#' + id).addEventListener('input', schedule));
$('#bg-orig').addEventListener('change', schedule);

/* background choice */
function setBgColor(c) {
  bg.color = c; schedule();
  $$('#bg-sw .sw').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === c));
}
$$('#bg-sw .sw').forEach(b => b.addEventListener('click', () => setBgColor(b.dataset.c)));
$('#bg-custom').addEventListener('input', e => setBgColor(e.target.value));
$('#bg-img').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f || !bg.src) return;
  try {
    const im = await bitmapOf(f), c = document.createElement('canvas'); c.width = bg.w; c.height = bg.h;
    const x = c.getContext('2d'), sc = Math.max(bg.w / imgW(im), bg.h / imgH(im)), dw = imgW(im) * sc, dh = imgH(im) * sc;
    x.drawImage(im, (bg.w - dw) / 2, (bg.h - dh) / 2, dw, dh);
    bg.bgImgData = x.getImageData(0, 0, bg.w, bg.h).data; setBgColor('image');
  } catch (err) { toast('Gambar latar tidak bisa dibaca', 'err'); }
  e.target.value = '';
});

/* tools */
function setTool(t) {
  bg.tool = bg.tool === t ? null : t;
  $$('#bg-toolbtns [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === bg.tool));
  stage.classList.toggle('tool', !!bg.tool);
  if (!bg.tool) $('#ring').style.display = 'none';
}
$$('#bg-toolbtns [data-t]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.t)));
function pushUndo() { bg.undo.push(bg.manual.slice()); if (bg.undo.length > 10) bg.undo.shift(); }
$('#bg-undo').addEventListener('click', () => { if (bg.undo.length) { bg.manual = bg.undo.pop(); schedule(); } });
const ipos = e => { const r = bgc.getBoundingClientRect(); return { x: (e.clientX - r.left) * bg.w / r.width, y: (e.clientY - r.top) * bg.h / r.height, k: r.width / bg.w, rx: e.clientX - r.left, ry: e.clientY - r.top }; };
const brushR = () => +$('#bg-brush').value * Math.max(bg.w, bg.h) / 700;
function paintAt(cx, cy, val) {
  const r = brushR(), { w, h, manual } = bg, r2 = r * r;
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r)), y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r2) manual[y * w + x] = val;
}
function wand(sx, sy) {
  const { w, h, src, manual } = bg, d = src.data, tol = +$('#bg-tol').value, tol2 = tol * tol * 3 / 3;
  sx = clamp(Math.floor(sx), 0, w - 1); sy = clamp(Math.floor(sy), 0, h - 1);
  const k = (sy * w + sx) * 4, r0 = d[k], g0 = d[k + 1], b0 = d[k + 2], seen = new Uint8Array(w * h), st = [sy * w + sx];
  seen[st[0]] = 1;
  while (st.length) {
    const p = st.pop(); manual[p] = 2;
    const x = p % w, y = (p / w) | 0;
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
      if (q < 0 || seen[q]) continue; seen[q] = 1;
      const j = q * 4, dr = d[j] - r0, dg = d[j + 1] - g0, db = d[j + 2] - b0;
      if ((dr * dr + dg * dg + db * db) / 3 <= tol2) st.push(q);
    }
  }
}
let painting = null;
stage.addEventListener('pointerdown', e => {
  if (!bg.tool || !bg.src) return;
  e.preventDefault(); const p = ipos(e);
  if (bg.tool === 'wand') { pushUndo(); wand(p.x, p.y); schedule(); return; }
  stage.setPointerCapture(e.pointerId); pushUndo();
  painting = { val: bg.tool === 'restore' ? 1 : 2, x: p.x, y: p.y }; paintAt(p.x, p.y, painting.val); schedule();
});
stage.addEventListener('pointermove', e => {
  if (!bg.tool || bg.tool === 'wand' || !bg.src) { return; }
  const p = ipos(e), ring = $('#ring'), d = brushR() * 2 * p.k;
  ring.style.display = 'block'; ring.style.width = ring.style.height = d + 'px'; ring.style.left = p.rx + 'px'; ring.style.top = p.ry + 'px';
  if (painting) {
    const dx = p.x - painting.x, dy = p.y - painting.y, steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / Math.max(1, brushR() / 3)));
    for (let i = 1; i <= steps; i++) paintAt(painting.x + dx * i / steps, painting.y + dy * i / steps, painting.val);
    painting.x = p.x; painting.y = p.y; schedule();
  }
});
const endPaint = () => { painting = null; };
stage.addEventListener('pointerup', endPaint); stage.addEventListener('pointercancel', endPaint);
stage.addEventListener('pointerleave', () => { $('#ring').style.display = 'none'; });

/* crop */
function cropRect() {
  const r = +$('#bg-ratio').value, { w, h } = bg;
  if (!r) return { x: 0, y: 0, w, h };
  let cw, ch, x = 0, y = 0;
  if (w / h > r) { ch = h; cw = h * r; x = (w - cw) / 2; } else { cw = w; ch = w / r; y = (h - ch) * (+$('#bg-vpos').value / 100); }
  return { x, y, w: cw, h: ch };
}
function updateCrop() {
  const box = $('#cropbox'), has = !!+$('#bg-ratio').value; $('#bg-vpos-wrap').style.display = has ? '' : 'none';
  if (!has || !bg.src) { box.style.display = 'none'; return; }
  const c = cropRect(); box.style.display = 'block';
  box.style.left = c.x / bg.w * 100 + '%'; box.style.top = c.y / bg.h * 100 + '%'; box.style.width = c.w / bg.w * 100 + '%'; box.style.height = c.h / bg.h * 100 + '%';
}
$('#bg-ratio').addEventListener('change', updateCrop); $('#bg-vpos').addEventListener('input', updateCrop);

$('#bg-export').addEventListener('click', async () => {
  if (!bg.src) return;
  compose();
  const full = document.createElement('canvas'); full.width = bg.w; full.height = bg.h; full.getContext('2d').putImageData(bg.out, 0, 0);
  const c = cropRect(), o = document.createElement('canvas'); o.width = Math.round(c.w); o.height = Math.round(c.h);
  const ox = o.getContext('2d'), jpg = $('#bg-fmt').value === 'jpg';
  if (jpg) { ox.fillStyle = '#fff'; ox.fillRect(0, 0, o.width, o.height); }
  ox.drawImage(full, c.x, c.y, c.w, c.h, 0, 0, o.width, o.height);
  const blob = await canvasToBlob(o, jpg ? 'image/jpeg' : 'image/png', .95);
  await saveFile(baseName(bg.name || 'foto') + '-bg.' + (jpg ? 'jpg' : 'png'), blob);
});

/* ===================== GABUNG ===================== */
const mg = { files: [] };
const OK_IMG = /^image\/(jpeg|png|webp|gif|bmp)/;
dropzone($('#mg-drop'), $('#mg-file'), async files => {
  busy(true, 'Membaca file...'); await nextFrame();
  for (const f of files) {
    try {
      const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name), isTxt = f.type === 'text/plain' || /\.txt$/i.test(f.name);
      const item = { id: nid(), file: f, name: f.name, size: f.size, range: '', kind: isPdf ? 'pdf' : isTxt ? 'txt' : OK_IMG.test(f.type) ? 'img' : null };
      if (!item.kind) { toast(`"${f.name}" belum didukung. Ubah ke PDF dulu.`, 'err'); continue; }
      if (isPdf) {
        item.bytes = new Uint8Array(await readBuf(f));
        const pdf = await pdfjsLib.getDocument({ data: item.bytes.slice() }).promise; item.pages = pdf.numPages;
        const pg = await pdf.getPage(1), vp = pg.getViewport({ scale: 1 }), sc = 110 / vp.width, v2 = pg.getViewport({ scale: sc });
        const c = document.createElement('canvas'); c.width = v2.width; c.height = v2.height;
        await pg.render({ canvasContext: c.getContext('2d'), viewport: v2 }).promise; item.thumb = c; pdf.destroy();
      } else if (item.kind === 'img') {
        item.pages = 1; item.url = URL.createObjectURL(f);
      } else { item.pages = null; }
      mg.files.push(item);
    } catch (e) { toast(`"${f.name}" tidak bisa dibaca${e && e.name === 'PasswordException' ? ' (terkunci kata sandi)' : ''}`, 'err'); }
  }
  busy(false); renderMg();
});
function moveMg(i, j) { if (j < 0 || j >= mg.files.length) return; const [x] = mg.files.splice(i, 1); mg.files.splice(j, 0, x); renderMg(); }
function renderMg() {
  const box = $('#mg-list'); box.textContent = ''; $('#mg-empty').style.display = mg.files.length ? 'none' : '';
  let drag = -1;
  mg.files.forEach((f, i) => {
    const th = el('div', { class: 'th' });
    if (f.thumb) th.append(f.thumb); else if (f.url) th.append(el('img', { src: f.url, alt: '' })); else th.textContent = 'TXT';
    const meta = el('div', { class: 'meta' }, el('span', { class: 'tag', text: f.kind.toUpperCase() }), el('span', { text: fmtSize(f.size) }), f.pages ? el('span', { text: f.pages + ' hlm' }) : null);
    if (f.kind === 'pdf' && f.pages > 1) {
      const inp = el('input', { type: 'text', placeholder: 'Halaman: semua', value: f.range, 'aria-label': 'Rentang halaman' });
      inp.addEventListener('input', () => { f.range = inp.value; updateMgSum(); }); meta.append(inp);
    }
    const card = el('div', { class: 'fcard', draggable: 'true' }, th,
      el('div', { style: 'min-width:0' }, el('div', { class: 'nm', text: f.name, title: f.name }), meta),
      el('div', { class: 'acts' },
        el('button', { class: 'btn sm', text: '↑', title: 'Naik', onclick: () => moveMg(i, i - 1) }),
        el('button', { class: 'btn sm', text: '↓', title: 'Turun', onclick: () => moveMg(i, i + 1) }),
        el('button', { class: 'btn sm danger', text: '✕', title: 'Buang', onclick: () => { if (f.url) URL.revokeObjectURL(f.url); mg.files.splice(i, 1); renderMg(); } })));
    card.addEventListener('dragstart', e => { drag = i; card.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    card.addEventListener('dragover', e => { e.preventDefault(); card.classList.add('over'); });
    card.addEventListener('dragleave', () => card.classList.remove('over'));
    card.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); card.classList.remove('over'); if (drag > -1 && drag !== i) moveMg(drag, i); });
    box.append(card);
  });
  updateMgSum(); updateFab();
}
function parseRange(str, n) {
  str = (str || '').trim(); if (!str) return [...Array(n).keys()];
  const out = [];
  for (const part of str.split(',')) {
    const t = part.trim(); if (!t) continue;
    const m = t.match(/^(\d*)\s*-\s*(\d*)$/);
    if (m) { const a = m[1] ? +m[1] : 1, b = m[2] ? +m[2] : n; if (a < 1 || b > n || a > b) throw new Error(`Rentang "${t}" di luar 1-${n}`); for (let p = a; p <= b; p++) out.push(p - 1); }
    else if (/^\d+$/.test(t)) { const p = +t; if (p < 1 || p > n) throw new Error(`Halaman ${p} di luar 1-${n}`); out.push(p - 1); }
    else throw new Error(`Rentang "${t}" tidak valid. Contoh: 1-3, 5, 8-`);
  }
  return out;
}
function updateMgSum() {
  const n = mg.files.length; $('#mg-run').disabled = n < 1;
  $('#mg-sum').textContent = n ? `${n} file akan digabung sesuai urutan.` : '';
}
$('#mg-run').addEventListener('click', async () => {
  busy(true, 'Menggabungkan...'); await nextFrame();
  try {
    const { PDFDocument, StandardFonts, rgb } = PDFLib, out = await PDFDocument.create(), A4 = [595.28, 841.89], mode = $('#mg-imgmode').value;
    let font = null;
    for (const f of mg.files) {
      if (f.kind === 'pdf') {
        const idx = parseRange(f.range, f.pages);
        let src; try { src = await PDFDocument.load(f.bytes, { ignoreEncryption: true }); } catch (e) { throw new Error(`"${f.name}" tidak bisa digabung (rusak/terenkripsi)`); }
        (await out.copyPages(src, idx)).forEach(p => out.addPage(p));
      } else if (f.kind === 'img') {
        const bmp = await bitmapOf(f.file), w = imgW(bmp), h = imgH(bmp), png = /png|webp|gif|bmp/.test(f.file.type);
        const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
        if (!png) { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); } x.drawImage(bmp, 0, 0);
        const bytes = new Uint8Array(await (await canvasToBlob(c, png ? 'image/png' : 'image/jpeg', .92)).arrayBuffer());
        const im = png ? await out.embedPng(bytes) : await out.embedJpg(bytes);
        if (mode === 'orig') { const sc = Math.min(1, 1200 / Math.max(w, h)) * .75 * (w > 1500 || h > 1500 ? 1 : 1); const pw = w * sc, ph = h * sc, p = out.addPage([pw, ph]); p.drawImage(im, { x: 0, y: 0, width: pw, height: ph }); }
        else {
          const land = w > h, [pw, ph] = land ? [A4[1], A4[0]] : A4, m = 28, s = Math.min((pw - 2 * m) / w, (ph - 2 * m) / h), dw = w * s, dh = h * s;
          const p = out.addPage([pw, ph]); p.drawImage(im, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
        }
      } else {
        font = font || await out.embedFont(StandardFonts.Helvetica);
        const txt = (await f.file.text()).replace(/\r/g, '').replace(/\t/g, '    ').replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, '?');
        const fs = 11, lh = 15, m = 56, maxW = A4[0] - 2 * m, lines = [];
        for (const para of txt.split('\n')) {
          if (!para) { lines.push(''); continue; }
          let cur = '';
          for (const word of para.split(' ')) {
            const t = cur ? cur + ' ' + word : word;
            if (font.widthOfTextAtSize(t, fs) <= maxW) cur = t;
            else { if (cur) lines.push(cur); let w2 = word; while (font.widthOfTextAtSize(w2, fs) > maxW) { let k = w2.length; while (k > 1 && font.widthOfTextAtSize(w2.slice(0, k), fs) > maxW) k--; lines.push(w2.slice(0, k)); w2 = w2.slice(k); } cur = w2; }
          }
          lines.push(cur);
        }
        const per = Math.floor((A4[1] - 2 * m) / lh); let p;
        lines.forEach((ln, i) => { if (i % per === 0) p = out.addPage(A4); if (ln) p.drawText(ln, { x: m, y: A4[1] - m - (i % per) * lh - fs, size: fs, font, color: rgb(0, 0, 0) }); });
        if (!lines.length) out.addPage(A4);
      }
    }
    const bytes = await out.save();
    const nm = ($('#mg-name').value.trim() || 'dokumen-gabungan').replace(/[^\p{L}\p{N} ._-]/gu, '');
    await saveFile(nm + '.pdf', new Blob([bytes], { type: 'application/pdf' }));
  } catch (e) { console.error(e); toast(e.message || 'Gagal menggabungkan', 'err'); }
  busy(false);
});

renderSigList(); renderMg(); showTab(location.hash.slice(1));
