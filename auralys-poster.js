'use strict';
/*
 * auralys-poster.js — poster lagu gaya Auralys dalam SATU file.
 * 4 kartu pemutar musik 3D di sekeliling fotomu, karakter menimpa kartu, cover otomatis dari Deezer/iTunes.
 *
 * Pasang:   npm i @napi-rs/canvas            (wajib, Node 18+)
 *           npm i @gradio/client             (opsional, buat efek karakter menimpa kartu lewat BRIA RMBG)
 * Font:     taruh Poppins-Bold.ttf, Poppins-Medium.ttf, Poppins-Regular.ttf di folder ./fonts (opsional,
 *           tanpa itu dipakai font sistem).
 *
 * Lewat terminal:
 *   node auralys-poster.js foto.jpg "blank space taylor swift" "raimu laode iqro" "about you the 1975" "good life g-eazy kehlani"
 *   opsi: --nocut (tanpa efek karakter menimpa kartu)  --out hasil.png
 *
 * Lewat kode:
 *   const { makePoster } = require('./auralys-poster');
 *   const png = await makePoster({ photo: fs.readFileSync('foto.jpg'), songs: ['blank space taylor swift', ...] });
 *
 * Catatan: BRIA RMBG berlisensi non-komersial. Tidak ada API key / token yang tertanam di file ini.
 * Env opsional: POSTER_COVER_ORDER (deezer,itunes), POSTER_ITUNES_COUNTRIES (ID,US), BRIA_SPACE, BRIA_TIMEOUT, HF_TOKEN (diawali hf_).
 */
const fs = require('fs');
const path = require('path');
const { createCanvas, loadImage, GlobalFonts, ImageData } = require('@napi-rs/canvas');

/* ================================================================== */
/* 1. CARI LAGU + COVER (Deezer / iTunes)                              */
/* ================================================================== */
const NET_TIMEOUT = 15000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const HIT = 0.6;   // skor "cocok"
const MIN = 0.45;  // di bawah ini dianggap salah lagu
const ORDER = String(process.env.POSTER_COVER_ORDER || 'deezer,itunes').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const COUNTRIES = String(process.env.POSTER_ITUNES_COUNTRIES || 'ID,US').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** "a\nb | c; d" -> ['a','b','c','d'] (maks 4). Satu baris saja -> pisah dengan koma. */
function parseSongs(text) {
  const t = String(text || '').trim();
  const parts = /[\n|;]/.test(t) ? t.split(/[\n|;]+/) : t.split(/[,，]+/);
  const all = parts.map((s) => s.replace(/^\s*\d{1,2}\s*[.)]\s*/, '').trim()).filter(Boolean);
  return { songs: all.slice(0, 4), extra: Math.max(0, all.length - 4) };
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const tokens = (s) => norm(s).split(' ').filter(Boolean);
function lev1(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
function same(a, b) {
  if (a === b) return true;
  if (a.length >= 3 && b.length >= 3 && (a.startsWith(b) || b.startsWith(a))) return true;
  return a.length >= 4 && b.length >= 4 && lev1(a, b);
}
const BAD = /karaoke|instrumental|tribute|made famous|lullaby|piano version|8d|slowed|sped up|nightcore/i;
/** berapa kata input yang muncul di judul+artis hasil (urutan bebas, salah ketik kecil dimaafkan) */
function score(query, title, artist, album = '') {
  const q = tokens(query), pool = tokens(`${title} ${artist}`);
  if (!q.length) return 0;
  const used = new Set(); let hit = 0;
  for (const t of q) {
    const k = pool.findIndex((p, i) => !used.has(i) && same(t, p));
    if (k >= 0) { used.add(k); hit++; }
  }
  let s = hit / q.length;
  if (BAD.test(`${title} ${album}`) && !BAD.test(query)) s -= 0.2;
  return Math.max(0, s);
}

async function getJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(NET_TIMEOUT), headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const isImg = (b) => b.length > 1000 && ((b[0] === 0xff && b[1] === 0xd8) || b.readUInt32BE(0) === 0x89504e47);
async function getImage(urls) {
  for (const u of urls.filter(Boolean)) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(NET_TIMEOUT), headers: { 'User-Agent': UA } });
      if (!r.ok) continue;
      const b = Buffer.from(await r.arrayBuffer());
      if (isImg(b)) return b;
    } catch { /* coba URL berikutnya */ }
  }
  return null;
}

// iTunes dibatasi ~20 permintaan/menit: antre dengan jeda minimal
let itunesTail = Promise.resolve();
function itunesSlot() {
  const run = itunesTail.then(() => sleep(3200));
  itunesTail = run.catch(() => {});
  return run;
}
async function fromDeezer(q) {
  const j = await getJson(`https://api.deezer.com/search?${new URLSearchParams({ q, limit: '6' })}`);
  if (j.error) throw new Error('Deezer: ' + (j.error.message || j.error.type));
  return (j.data || []).map((x) => ({
    title: x.title, artist: x.artist && x.artist.name, album: x.album && x.album.title, duration: x.duration || 0,
    covers: [x.album && x.album.cover_xl, x.album && x.album.cover_big, x.album && x.album.cover_medium], src: 'Deezer',
  }));
}
async function fromItunes(q, country) {
  await itunesSlot();
  const j = await getJson(`https://itunes.apple.com/search?${new URLSearchParams({ term: q, entity: 'song', limit: '6', country })}`);
  return (j.results || []).map((x) => ({
    title: x.trackName, artist: x.artistName, album: x.collectionName, duration: x.trackTimeMillis ? Math.round(x.trackTimeMillis / 1000) : 0,
    covers: x.artworkUrl100 ? [x.artworkUrl100.replace(/\d+x\d+bb/, '1200x1200bb'), x.artworkUrl100.replace(/\d+x\d+bb/, '600x600bb')] : [], src: 'iTunes ' + country,
  }));
}
const best = (q, items) => items.map((it, i) => ({ ...it, score: score(q, it.title, it.artist, it.album) - i * 0.001 })).sort((a, b) => b.score - a.score)[0] || null;

/** @returns {Promise<{title,artist,duration,cover:Buffer|null,source,found,score}>} — gagal semua -> cover null (kartu pakai gradasi) */
async function resolveSong(query) {
  let fallback = null;
  const attempts = [];
  for (const s of ORDER) {
    if (s === 'deezer') attempts.push(() => fromDeezer(query));
    else if (s === 'itunes') for (const c of COUNTRIES) attempts.push(() => fromItunes(query, c));
  }
  for (const run of attempts) {
    let items;
    try { items = await run(); } catch (e) { console.error('[poster] cari lagu gagal:', e.message); continue; }
    const b = best(query, items);
    if (!b || b.score < MIN) continue;
    const cover = await getImage(b.covers);
    if (b.score >= HIT && cover) return { title: b.title, artist: b.artist || '', duration: b.duration, cover, source: b.src, found: true, score: +b.score.toFixed(2) };
    if (!fallback || b.score > fallback.score) fallback = { ...b, cover };
  }
  if (fallback) return { title: fallback.title, artist: fallback.artist || '', duration: fallback.duration, cover: fallback.cover, source: fallback.src, found: true, score: +fallback.score.toFixed(2) };
  return { title: query, artist: '', duration: 0, cover: null, source: '-', found: false, score: 0 };
}

/* ================================================================== */
/* 2. HAPUS BACKGROUND (BRIA RMBG 2.0, cadangan 1.4)                   */
/* ================================================================== */
const BRIA_FORCED = (process.env.BRIA_SPACE || '').trim();
const BRIA_SPACES = BRIA_FORCED ? [BRIA_FORCED] : ['briaai/BRIA-RMBG-2.0', 'briaai/BRIA-RMBG-1.4'];
const briaApi = (s) => (process.env.BRIA_API || (/2\.0/.test(s) ? '/image' : '/run')).trim();
const BRIA_TIMEOUT = Number(process.env.BRIA_TIMEOUT) || 90000;
const MAX_IN = 10 * 1024 * 1024, MAX_OUT = 20 * 1024 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
const BRIA_HOSTS = ['hf.space', 'huggingface.co', 'hf.co'];
const okHost = (h) => BRIA_HOSTS.some((x) => h === x || h.endsWith('.' + x));
let briaUsed = '';
const briaLabel = () => (briaUsed ? 'BRIA RMBG ' + (briaUsed.match(/(\d+\.\d+)\s*$/) || [, '?'])[1] : 'BRIA RMBG');

function withTimeout(promise, ms, what) {
  let t;
  return Promise.race([promise, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`${what} kelamaan merespons (>${Math.round(ms / 1000)} dtk)`)), ms); })]).finally(() => clearTimeout(t));
}
async function briaDownload(url) {
  let cur = url;
  for (let hop = 0; hop <= 3; hop++) {
    let u;
    try { u = new URL(cur); } catch { throw new Error('alamat hasil BRIA tidak valid'); }
    if (u.protocol !== 'https:' || !okHost(u.hostname.toLowerCase())) throw new Error(`alamat hasil BRIA ditolak (${u.hostname})`);
    const res = await fetch(u.href, { redirect: 'manual', signal: AbortSignal.timeout(45000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) { cur = new URL(res.headers.get('location'), u.href).href; continue; }
    if (!res.ok) throw new Error(`unduh hasil BRIA gagal (HTTP ${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_OUT) throw new Error('hasil BRIA terlalu besar');
    return buf;
  }
  throw new Error('terlalu banyak redirect dari server BRIA');
}
/** @returns {Promise<Buffer>} PNG transparan */
async function removeBackground(img, mime = 'image/jpeg') {
  if (!Buffer.isBuffer(img) || !img.length) throw new Error('Input harus berupa gambar.');
  if (img.length > MAX_IN) throw new Error('Gambar terlalu besar (maks 10 MB).');
  let mod;
  try { mod = await import('@gradio/client'); } catch { throw new Error('modul "@gradio/client" belum terpasang (npm i @gradio/client)'); }
  const Client = mod.Client || (mod.default && mod.default.Client);
  if (!Client) throw new Error('modul "@gradio/client" tidak punya Client (versi tidak cocok)');
  const opts = {};
  const tok = String(process.env.HF_TOKEN || '').trim();
  if (/^hf_/.test(tok)) opts.hf_token = tok;
  let fileData, lastErr;
  for (const space of BRIA_SPACES) {
    try {
      fileData = await withTimeout((async () => {
        const client = await Client.connect(space, opts);
        const result = await client.predict(briaApi(space), { image: new Blob([new Uint8Array(img)], { type: mime }) });
        const data = Array.isArray(result && result.data) ? result.data : [];
        return data[1] && data[1].url ? data[1] : data.find((d) => d && d.url && /\.png(\?|$)/i.test(d.url));
      })(), BRIA_TIMEOUT, 'BRIA');
      if (fileData && fileData.url) { briaUsed = space; break; }
      lastErr = new Error('BRIA tidak mengembalikan gambar transparan');
    } catch (e) { lastErr = e; console.error(`[bria] ${space} gagal: ${String((e && e.message) || e).slice(0, 120)}`); }
  }
  if (!(fileData && fileData.url)) throw new Error(String((lastErr && lastErr.message) || lastErr).slice(0, 200));
  const out = await briaDownload(fileData.url);
  if (!out.subarray(0, 4).equals(PNG_MAGIC)) throw new Error('hasil BRIA bukan gambar PNG');
  return out;
}

/* ================================================================== */
/* 3. RENDER POSTER                                                    */
/* ================================================================== */
const FONT_DIRS = [path.join(__dirname, 'fonts'), '/usr/share/fonts/truetype/liberation', '/usr/share/fonts/truetype/dejavu'];
function regFont(alias, names) {
  for (const n of names) for (const d of FONT_DIRS) {
    const f = path.join(d, n);
    if (fs.existsSync(f)) { try { GlobalFonts.registerFromPath(f, alias); return true; } catch { /* coba berikutnya */ } }
  }
  return false;
}
regFont('AurBold', ['Poppins-Bold.ttf', 'LiberationSans-Bold.ttf', 'DejaVuSans-Bold.ttf']);
regFont('AurMed', ['Poppins-Medium.ttf', 'LiberationSans-Regular.ttf', 'DejaVuSans.ttf']);
regFont('AurReg', ['Poppins-Regular.ttf', 'LiberationSans-Regular.ttf', 'DejaVuSans.ttf']);

/* Pose 4 kartu (kanvas 1080x1920): bidang 3D diputar (yaw/pitch/roll, derajat) lalu diproyeksikan ber-perspektif.
 * front: true -> kartu digambar DI DEPAN karakter. Posisi ini acuan untuk foto uji; kalau ada karakter, posisi
 * digeser/diskalakan otomatis mengikuti letak & tinggi karakter (autoFit). */
const POSES = [
  { cx: 274, cy: 494,  yaw: -18, pitch: -4, roll: 4,  scale: 0.82 },  // kiri atas
  { cx: 842, cy: 434,  yaw: 18,  pitch: -4, roll: -3, scale: 0.84 },  // kanan atas (lebih tinggi)
  { cx: 258, cy: 1216, yaw: -18, pitch: 5,  roll: 3,  scale: 0.82 },  // kiri bawah
  { cx: 850, cy: 1241, yaw: 18,  pitch: 5,  roll: -4, scale: 0.84 }   // kanan bawah (lebih turun)
];
const REF = { cx: 595, top: 260, h: 1390 }; // acuan letak karakter di foto uji
const FOCAL = 1700;
const THICK = 16;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hashStr = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function fitText(g, text, maxW) {
  text = String(text || '');
  if (g.measureText(text).width <= maxW) return text;
  while (text.length > 1 && g.measureText(text + '…').width > maxW) text = text.slice(0, -1);
  return text.trimEnd() + '…';
}
function coverFit(g, img, x, y, w, h) {
  const s = Math.max(w / img.width, h / img.height);
  const sw = w / s, sh = h / s;
  g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}
async function toImage(src) {
  if (!src) return null;
  try { return await loadImage(src); } catch { return null; }
}

function placeholderCover(title, artist) {
  const rnd = mulberry32(hashStr(title + artist));
  const h1 = Math.floor(rnd() * 360), h2 = (h1 + 40 + Math.floor(rnd() * 120)) % 360;
  const c = createCanvas(600, 600), g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 600, 600);
  gr.addColorStop(0, `hsl(${h1},70%,48%)`); gr.addColorStop(1, `hsl(${h2},75%,22%)`);
  g.fillStyle = gr; g.fillRect(0, 0, 600, 600);
  for (let i = 0; i < 5; i++) {
    g.beginPath();
    g.arc(rnd() * 600, rnd() * 600, 70 + rnd() * 190, 0, Math.PI * 2);
    g.fillStyle = `hsla(${(h1 + rnd() * 90) % 360},80%,65%,${0.10 + rnd() * 0.14})`;
    g.fill();
  }
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.font = '700 64px AurBold'; g.textBaseline = 'alphabetic';
  const words = String(title).split(' ');
  let line = ''; const lines = [];
  for (const w of words) { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > 500 && line) { lines.push(line); line = w; } else line = t; }
  lines.push(line);
  const start = 540 - (lines.length - 1) * 70;
  lines.slice(-3).forEach((l, i) => g.fillText(l, 50, start + i * 70));
  return c;
}

function heart(g, cx, cy, s, a = 0.85) {
  const t = s / 2;
  g.beginPath();
  g.moveTo(cx, cy + t * 0.95);
  g.bezierCurveTo(cx - t * 2.1, cy - t * 0.1, cx - t * 1.0, cy - t * 1.55, cx, cy - t * 0.45);
  g.bezierCurveTo(cx + t * 1.0, cy - t * 1.55, cx + t * 2.1, cy - t * 0.1, cx, cy + t * 0.95);
  g.closePath();
  g.lineWidth = 2.6; g.lineJoin = 'round'; g.strokeStyle = `rgba(255,255,255,${a})`; g.stroke();
}
function tri(g, x, y, w, h, dir) {
  g.beginPath();
  if (dir > 0) { g.moveTo(x, y); g.lineTo(x + w, y + h / 2); g.lineTo(x, y + h); }
  else { g.moveTo(x + w, y); g.lineTo(x, y + h / 2); g.lineTo(x + w, y + h); }
  g.closePath(); g.lineJoin = 'round'; g.lineWidth = 4; g.fill(); g.stroke();
}
function speaker(g, x, y, a = 0.75) {
  g.fillStyle = `rgba(255,255,255,${a})`; g.strokeStyle = `rgba(255,255,255,${a})`;
  g.beginPath(); g.moveTo(x, y - 5); g.lineTo(x + 6, y - 5); g.lineTo(x + 13, y - 11); g.lineTo(x + 13, y + 11); g.lineTo(x + 6, y + 5); g.lineTo(x, y + 5); g.closePath(); g.fill();
  g.lineWidth = 2.4; g.lineCap = 'round';
  g.beginPath(); g.arc(x + 14, y, 7, -0.9, 0.9); g.stroke();
  g.beginPath(); g.arc(x + 14, y, 13, -0.9, 0.9); g.stroke();
}

/* ---- 1 kartu (datar) ---- */
const CW = 420, CH = 700, MARG = 4, CR = 46;
function renderCard(song, cover, rnd, S = 2) {
  const c = createCanvas((CW + MARG * 2) * S, (CH + MARG * 2) * S), g = c.getContext('2d');
  g.scale(S, S); g.translate(MARG, MARG);

  const body = g.createLinearGradient(0, 0, 0, CH);
  body.addColorStop(0, 'rgba(66,68,77,0.98)'); body.addColorStop(1, 'rgba(26,27,32,0.98)');
  rr(g, 1.5, 1.5, CW - 3, CH - 3, CR); g.fillStyle = body; g.fill();

  g.save(); g.shadowColor = 'rgba(0,0,0,0.5)'; g.shadowBlur = 18; g.shadowOffsetY = 6;
  rr(g, 30, 30, 360, 360, 30); g.fillStyle = '#111'; g.fill(); g.restore();
  g.save(); rr(g, 30, 30, 360, 360, 30); g.clip(); coverFit(g, cover, 30, 30, 360, 360);
  const cg = g.createLinearGradient(30, 30, 390, 390);
  cg.addColorStop(0, 'rgba(255,255,255,0.12)'); cg.addColorStop(0.4, 'rgba(255,255,255,0)');
  g.fillStyle = cg; g.fillRect(30, 30, 360, 360); g.restore();

  g.fillStyle = '#fff'; g.font = '41px AurBold'; g.textBaseline = 'alphabetic';
  g.fillText(fitText(g, song.title, 308), 30, 462);
  g.fillStyle = 'rgba(255,255,255,0.68)'; g.font = '27px AurReg';
  g.fillText(fitText(g, song.artist, 308), 30, 500);
  heart(g, 372, 456, 26);

  const dur = song.duration || Math.floor(150 + rnd() * 110);
  const p = song.progress != null ? song.progress : 0.22 + rnd() * 0.5;
  const px0 = 30, px1 = 390, py = 556;
  g.lineCap = 'round'; g.lineWidth = 5;
  g.strokeStyle = 'rgba(255,255,255,0.25)'; g.beginPath(); g.moveTo(px0, py); g.lineTo(px1, py); g.stroke();
  const fx = px0 + (px1 - px0) * p;
  g.strokeStyle = 'rgba(255,255,255,0.92)'; g.beginPath(); g.moveTo(px0, py); g.lineTo(fx, py); g.stroke();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(fx, py, 8, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.6)'; g.font = '18px AurReg';
  g.fillText(fmt(dur * p), 30, 592);
  g.textAlign = 'right'; g.fillText('-' + fmt(dur * (1 - p)), 390, 592); g.textAlign = 'left';

  g.fillStyle = '#fff'; g.strokeStyle = '#fff';
  tri(g, 112, 612, 26, 30, -1); tri(g, 134, 612, 26, 30, -1);
  g.lineWidth = 0; rr(g, 192, 610, 12, 34, 4); g.fill(); rr(g, 216, 610, 12, 34, 4); g.fill();
  tri(g, 262, 612, 26, 30, 1); tri(g, 284, 612, 26, 30, 1);

  const vy = 674, vol = 0.3 + rnd() * 0.5;
  speaker(g, 30, vy, 0.6);
  g.lineWidth = 4; g.lineCap = 'round';
  g.strokeStyle = 'rgba(255,255,255,0.25)'; g.beginPath(); g.moveTo(74, vy); g.lineTo(346, vy); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.8)'; g.beginPath(); g.moveTo(74, vy); g.lineTo(74 + 272 * vol, vy); g.stroke();
  speaker(g, 362, vy, 0.6);

  g.save(); rr(g, 1.5, 1.5, CW - 3, CH - 3, CR); g.clip();
  const gl = g.createLinearGradient(0, 0, CW, CH * 0.55);
  gl.addColorStop(0, 'rgba(255,255,255,0.16)'); gl.addColorStop(0.45, 'rgba(255,255,255,0.03)'); gl.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gl; g.fillRect(0, 0, CW, CH);
  g.fillStyle = 'rgba(255,255,255,0.05)';
  g.beginPath(); g.moveTo(CW * 0.55, 0); g.lineTo(CW * 0.8, 0); g.lineTo(CW * 0.25, CH); g.lineTo(0, CH); g.closePath(); g.fill();
  g.restore();
  const edge = g.createLinearGradient(0, 0, CW, CH);
  edge.addColorStop(0, 'rgba(255,255,255,0.45)'); edge.addColorStop(0.5, 'rgba(255,255,255,0.08)'); edge.addColorStop(1, 'rgba(255,255,255,0.25)');
  rr(g, 1.5, 1.5, CW - 3, CH - 3, CR); g.lineWidth = 2.5; g.strokeStyle = edge; g.stroke();
  return c;
}

/* ---- proyeksi 3D ---- */
const rad = (d) => d * Math.PI / 180;
function makePose(pose, W, H) {
  const cr = Math.cos(rad(pose.roll)), sr = Math.sin(rad(pose.roll));
  const cp = Math.cos(rad(pose.pitch)), sp = Math.sin(rad(pose.pitch));
  const cy = Math.cos(rad(pose.yaw)), sy = Math.sin(rad(pose.yaw));
  const rot = (x, y, z) => {
    let t = x * cr - y * sr; y = x * sr + y * cr; x = t;
    t = y * cp - z * sp; z = y * sp + z * cp; y = t;
    t = x * cy + z * sy; z = -x * sy + z * cy; x = t;
    return [x, y, z];
  };
  const world = (u, v, w) => {
    const r = rot(u * pose.scale, v * pose.scale, w * pose.scale);
    return [r[0] + (pose.cx - W / 2), r[1] + (pose.cy - H / 2), r[2] + FOCAL];
  };
  const screen = (P) => [W / 2 + FOCAL * P[0] / P[2], H / 2 + FOCAL * P[1] / P[2]];
  return { rot, world, screen, pt: (u, v, w = 0) => screen(world(u, v, w)) };
}
function solveHomography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const n = 8;
  for (let i = 0; i < n; i++) {
    let m = i; for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
    [A[i], A[m]] = [A[m], A[i]]; [b[i], b[m]] = [b[m], b[i]];
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  const h = new Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * h[c]; h[i] = s / A[i][i]; }
  return h;
}
/** gambar `card` ke 4 titik tujuan dengan perspektif asli (invers homografi + 2x2 supersample) */
function warpPerspective(ctx, card, dest) {
  const sw = card.width, sh = card.height;
  const sd = card.getContext('2d').getImageData(0, 0, sw, sh).data;
  const xs = dest.map((p) => p[0]), ys = dest.map((p) => p[1]);
  const x0 = Math.floor(Math.min(...xs)) - 2, y0 = Math.floor(Math.min(...ys)) - 2;
  const bw = Math.ceil(Math.max(...xs)) - x0 + 3, bh = Math.ceil(Math.max(...ys)) - y0 + 3;
  const h = solveHomography(dest, [[0, 0], [sw, 0], [sw, sh], [0, sh]]);
  const out = new Uint8ClampedArray(bw * bh * 4);
  const subs = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      let R = 0, G = 0, B = 0, A = 0;
      for (const [ox, oy] of subs) {
        const X = x0 + x + ox, Y = y0 + y + oy;
        const w = h[6] * X + h[7] * Y + 1;
        const u = (h[0] * X + h[1] * Y + h[2]) / w - 0.5, v = (h[3] * X + h[4] * Y + h[5]) / w - 0.5;
        if (u < 0 || v < 0 || u >= sw - 1 || v >= sh - 1) continue;
        const iu = u | 0, iv = v | 0, fu = u - iu, fv = v - iv;
        const i00 = (iv * sw + iu) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
        const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
        const a00 = sd[i00 + 3] * w00, a10 = sd[i10 + 3] * w10, a01 = sd[i01 + 3] * w01, a11 = sd[i11 + 3] * w11;
        R += sd[i00] * a00 + sd[i10] * a10 + sd[i01] * a01 + sd[i11] * a11;
        G += sd[i00 + 1] * a00 + sd[i10 + 1] * a10 + sd[i01 + 1] * a01 + sd[i11 + 1] * a11;
        B += sd[i00 + 2] * a00 + sd[i10 + 2] * a10 + sd[i01 + 2] * a01 + sd[i11 + 2] * a11;
        A += a00 + a10 + a01 + a11;
      }
      if (A > 0) {
        const o = (y * bw + x) * 4;
        out[o] = R / A; out[o + 1] = G / A; out[o + 2] = B / A; out[o + 3] = A / 4;
      }
    }
  }
  const tmp = createCanvas(bw, bh);
  tmp.getContext('2d').putImageData(new ImageData(out, bw, bh), 0, 0);
  ctx.drawImage(tmp, x0, y0);
}
function outline() {
  const hw = CW / 2 - 1.5, hh = CH / 2 - 1.5, pts = [];
  const corners = [[-hw + CR, -hh + CR, Math.PI], [hw - CR, -hh + CR, Math.PI * 1.5], [hw - CR, hh - CR, 0], [-hw + CR, hh - CR, Math.PI * 0.5]];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= 10; i++) {
      const a = a0 + (Math.PI / 2) * (i / 10);
      pts.push({ u: cx + CR * Math.cos(a), v: cy + CR * Math.sin(a), nx: Math.cos(a), ny: Math.sin(a) });
    }
  }
  return pts;
}
const OUTLINE = outline();

/** bayangan saja (bentuk digeser jauh keluar kanvas, hanya bayangannya yang tampak) */
function quadShadow(g, q, color, blur, offY = 0) {
  const OFF = 6000;
  g.save();
  g.beginPath(); g.moveTo(q[0][0] - OFF, q[0][1]); for (let i = 1; i < q.length; i++) g.lineTo(q[i][0] - OFF, q[i][1]); g.closePath();
  g.shadowColor = color; g.shadowBlur = blur; g.shadowOffsetX = OFF; g.shadowOffsetY = offY; g.fillStyle = '#000'; g.fill();
  g.restore();
}

/** 1 kartu 3D: bayangan -> sisi tebal -> muka kartu -> rim; mengembalikan posisi pojok kanan atas */
function drawCard3D(ctx, card, pose, W, H) {
  const P = makePose(pose, W, H);
  const hw = CW / 2 + MARG, hh = CH / 2 + MARG;
  const dest = [P.pt(-hw, -hh), P.pt(hw, -hh), P.pt(hw, hh), P.pt(-hw, hh)];

  const q = [P.pt(-CW / 2, -CH / 2), P.pt(CW / 2, -CH / 2), P.pt(CW / 2, CH / 2), P.pt(-CW / 2, CH / 2)];
  quadShadow(ctx, q, 'rgba(0,0,0,0.6)', 60, 22);

  const L = [-0.5, -0.7, -0.5]; const ln = Math.hypot(...L);
  const faces = [];
  for (let i = 0; i < OUTLINE.length; i++) {
    const a = OUTLINE[i], b = OUTLINE[(i + 1) % OUTLINE.length];
    const wa = P.world(a.u, a.v, 0);
    const n = P.rot(a.nx, a.ny, 0);
    const cam = [-wa[0], -wa[1], -wa[2]]; const cl = Math.hypot(...cam);
    const vis = (n[0] * cam[0] + n[1] * cam[1] + n[2] * cam[2]) / cl;
    if (vis <= 0) continue;
    const lit = Math.max(0, -(n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) / ln);
    faces.push({ poly: [P.pt(a.u, a.v, 0), P.pt(b.u, b.v, 0), P.pt(b.u, b.v, THICK), P.pt(a.u, a.v, THICK)], lit });
  }
  ctx.save(); ctx.lineJoin = 'round';
  for (const f of faces) {
    const k = Math.pow(f.lit, 0.8);
    const r = Math.round(30 + 170 * k), gg = Math.round(32 + 178 * k), bb = Math.round(38 + 190 * k);
    ctx.fillStyle = ctx.strokeStyle = `rgb(${r},${gg},${bb})`; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(...f.poly[0]); for (let i = 1; i < 4; i++) ctx.lineTo(...f.poly[i]); ctx.closePath(); ctx.fill(); ctx.stroke();
  }
  ctx.restore();

  warpPerspective(ctx, card, dest);

  ctx.save();
  const t0 = P.pt(-CW / 2, -CH / 2), t1 = P.pt(CW / 2, CH / 2);
  const rg = ctx.createLinearGradient(t0[0], t0[1], t1[0], t1[1]);
  rg.addColorStop(0, 'rgba(255,255,255,0.55)'); rg.addColorStop(0.5, 'rgba(255,255,255,0.10)'); rg.addColorStop(1, 'rgba(255,255,255,0.3)');
  ctx.strokeStyle = rg; ctx.lineWidth = 2; ctx.lineJoin = 'round';
  ctx.beginPath(); OUTLINE.forEach((o, i) => { const p = P.pt(o.u, o.v, 0); i ? ctx.lineTo(...p) : ctx.moveTo(...p); }); ctx.closePath(); ctx.stroke();
  ctx.restore();

  return { corner: P.pt(CW / 2 - 6, -CH / 2 + 6, 0), scale: pose.scale };
}

/* ---- kilau bintang 4 sudut di pojok kanan atas kartu ---- */
function spike(g, len, thick, rot, a) {
  g.save(); g.rotate(rot);
  const gr = g.createLinearGradient(-len, 0, len, 0);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.beginPath(); g.moveTo(-len, 0); g.quadraticCurveTo(0, -thick, len, 0); g.quadraticCurveTo(0, thick, -len, 0); g.closePath(); g.fill();
  g.restore();
}
function sparkle(g, x, y, r, a = 1) {
  g.save(); g.translate(x, y);
  g.globalCompositeOperation = 'lighter';
  const halo = g.createRadialGradient(0, 0, 0, 0, 0, r * 0.95);
  halo.addColorStop(0, `rgba(255,255,255,${0.7 * a})`); halo.addColorStop(0.3, `rgba(220,235,255,${0.22 * a})`); halo.addColorStop(1, 'rgba(220,235,255,0)');
  g.fillStyle = halo; g.beginPath(); g.arc(0, 0, r * 0.95, 0, Math.PI * 2); g.fill();
  spike(g, r * 1.5, r * 0.05, 0, 0.85 * a);
  spike(g, r * 1.8, r * 0.05, Math.PI / 2, 0.85 * a);
  g.globalCompositeOperation = 'source-over';
  const rx = r * 0.78, ry = r * 1.05, k = r * 0.05;
  g.fillStyle = '#fff'; g.shadowColor = 'rgba(255,255,255,0.95)'; g.shadowBlur = r * 0.35;
  g.beginPath();
  g.moveTo(0, -ry); g.quadraticCurveTo(k, -k, rx, 0);
  g.quadraticCurveTo(k, k, 0, ry); g.quadraticCurveTo(-k, k, -rx, 0);
  g.quadraticCurveTo(-k, -k, 0, -ry); g.closePath(); g.fill();
  g.restore();
}

/* ---- rapikan potongan karakter ---- */
function labelComps(mask, W, H) {
  const N = W * H, lab = new Int32Array(N), stack = new Int32Array(N), info = [null];
  let n = 0;
  for (let i = 0; i < N; i++) {
    if (!mask[i] || lab[i]) continue;
    n++; let sp = 0, size = 0, border = false;
    stack[sp++] = i; lab[i] = n;
    while (sp) {
      const p = stack[--sp]; size++;
      const x = p % W, y = (p - x) / W;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) border = true;
      let q;
      if (x > 0 && mask[q = p - 1] && !lab[q]) { lab[q] = n; stack[sp++] = q; }
      if (x < W - 1 && mask[q = p + 1] && !lab[q]) { lab[q] = n; stack[sp++] = q; }
      if (y > 0 && mask[q = p - W] && !lab[q]) { lab[q] = n; stack[sp++] = q; }
      if (y < H - 1 && mask[q = p + W] && !lab[q]) { lab[q] = n; stack[sp++] = q; }
    }
    info.push({ size, border });
  }
  return { lab, info };
}
/** buang serpihan, tutup lubang kecil, tegasin setengah transparan, kikis halo, haluskan tepi.
 *  Warna diambil dari foto asli kalau sebangun (tanpa halo bekas pemotong). */
function cleanCutout(chImg, bgImg, W, H, o = {}) {
  const N = W * H;
  const c = createCanvas(W, H), g = c.getContext('2d');
  coverFit(g, chImg, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data;
  const a = new Uint8ClampedArray(N);
  for (let i = 0; i < N; i++) a[i] = d[i * 4 + 3];

  const mask = new Uint8Array(N);
  for (let i = 0; i < N; i++) mask[i] = a[i] > 40 ? 1 : 0;
  let L = labelComps(mask, W, H), big = 0;
  for (let k = 1; k < L.info.length; k++) big = Math.max(big, L.info[k].size);
  const minSize = Math.max(500, big * 0.004);
  for (let i = 0; i < N; i++) if (L.lab[i] && L.info[L.lab[i]].size < minSize) a[i] = 0;

  for (let i = 0; i < N; i++) mask[i] = a[i] <= 40 ? 1 : 0;
  L = labelComps(mask, W, H);
  const holeMax = o.holeMax || 700;
  for (let i = 0; i < N; i++) if (L.lab[i] && !L.info[L.lab[i]].border && L.info[L.lab[i]].size <= holeMax) a[i] = 255;

  for (let i = 0; i < N; i++) { const v = a[i]; a[i] = v <= 30 ? 0 : v >= 225 ? 255 : Math.round((v - 30) * 255 / 195); }

  let cur = a;
  const er = o.erode == null ? 1 : o.erode;
  for (let r = 0; r < er; r++) {
    const nx = new Uint8ClampedArray(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = y * W + x; let v = cur[p];
      if (x > 0 && cur[p - 1] < v) v = cur[p - 1];
      if (x < W - 1 && cur[p + 1] < v) v = cur[p + 1];
      if (y > 0 && cur[p - W] < v) v = cur[p - W];
      if (y < H - 1 && cur[p + W] < v) v = cur[p + W];
      nx[p] = v;
    }
    cur = nx;
  }
  const fin = new Uint8ClampedArray(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, v = cur[p];
    const l = x > 0 ? cur[p - 1] : v, rt = x < W - 1 ? cur[p + 1] : v;
    const u = y > 0 ? cur[p - W] : v, dn = y < H - 1 ? cur[p + W] : v;
    fin[p] = (4 * v + l + rt + u + dn) >> 3;
  }

  let rgb = d;
  const ar = chImg.width / chImg.height;
  if (bgImg && Math.abs(bgImg.width / bgImg.height - ar) / ar < 0.02) {
    const bc = createCanvas(W, H), bg2 = bc.getContext('2d');
    coverFit(bg2, bgImg, 0, 0, W, H);
    rgb = bg2.getImageData(0, 0, W, H).data;
  }
  const out = new Uint8ClampedArray(N * 4);
  const rows = new Uint32Array(H), cols = new Uint32Array(W);
  let tot = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = y * W + x, q = p * 4;
    out[q] = rgb[q]; out[q + 1] = rgb[q + 1]; out[q + 2] = rgb[q + 2]; out[q + 3] = fin[p];
    if (fin[p] > 128) { rows[y]++; cols[x]++; tot++; }
  }
  let top = 0; while (top < H && rows[top] < 6) top++;
  let bot = H - 1; while (bot > top && rows[bot] < 6) bot--;
  let acc = 0, mx = W / 2;
  for (let x = 0; x < W; x++) { acc += cols[x]; if (acc >= tot / 2) { mx = x; break; } }
  const layer = createCanvas(W, H);
  layer.getContext('2d').putImageData(new ImageData(out, W, H), 0, 0);
  return { layer, top, bot, cx: mx, ok: tot > N * 0.01 && bot > top };
}
/** geser + skala posisi kartu mengikuti letak & tinggi karakter di foto */
function fitPoses(base, st) {
  const k = Math.min(1.3, Math.max(0.75, (st.bot - st.top) / REF.h));
  return base.map((p) => Object.assign({}, p, {
    cx: Math.round(st.cx + (p.cx - REF.cx) * k),
    cy: Math.round(st.top + (p.cy - REF.top) * k),
    scale: +(p.scale * k).toFixed(3)
  }));
}

/**
 * @param {object}  p
 * @param {string|Buffer} p.background  foto latar (path / Buffer)
 * @param {string|Buffer} [p.character] PNG potongan karakter (transparan, sebangun dengan foto) -> menimpa kartu
 * @param {{title,artist,cover?,duration?,progress?}[]} p.songs  4 lagu (kurang dari 4 diulang)
 * @param {object} [p.options] { width, height, darken, sparkles, charShadow, autoFit, erode, seed, format:'png'|'jpg', poses }
 * @returns {Promise<Buffer>}
 */
async function generateAuralysPoster({ background, character, songs, options = {} }) {
  const o = Object.assign({
    width: 1080, height: 1920, darken: 0.1, sparkles: true,
    charShadow: true, autoFit: true, erode: 1, seed: Date.now() % 100000, format: 'png', poses: POSES
  }, options);
  const rnd = mulberry32(o.seed);
  const { width: W, height: H } = o;

  const canvas = createCanvas(W, H), ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';

  const bg = await toImage(background);
  if (bg) coverFit(ctx, bg, 0, 0, W, H); else { ctx.fillStyle = '#0b0f1a'; ctx.fillRect(0, 0, W, H); }
  if (o.darken > 0) { ctx.fillStyle = `rgba(0,0,0,${o.darken})`; ctx.fillRect(0, 0, W, H); }

  const list = [];
  for (let i = 0; i < 4; i++) list.push(songs[i % songs.length]);
  const cards = [];
  for (let i = 0; i < 4; i++) {
    const s = list[i];
    const cover = (await toImage(s.cover)) || placeholderCover(s.title, s.artist);
    cards.push(renderCard(s, cover, rnd));
  }
  const corners = [];

  const chSrc = await toImage(character);
  let charLayer = null;
  if (chSrc) {
    try {
      const cl = cleanCutout(chSrc, bg, W, H, { erode: o.erode });
      if (cl.ok) { charLayer = cl.layer; if (o.autoFit) o.poses = fitPoses(o.poses, cl); }
    } catch (e) { console.error('[poster] rapikan potongan gagal:', e.message); }
    if (!charLayer) { charLayer = createCanvas(W, H); coverFit(charLayer.getContext('2d'), chSrc, 0, 0, W, H); }
  }

  // kilau digambar SEBELUM karakter supaya tertimpa karakter
  const sparkSizes = [34, 42, 30, 38];
  const drawSparkles = (front) => {
    if (!o.sparkles) return;
    for (let i = 0; i < 4; i++) {
      if (!!o.poses[i].front === front && corners[i]) sparkle(ctx, corners[i].corner[0], corners[i].corner[1], sparkSizes[i] * corners[i].scale / 0.93, 1);
    }
  };

  for (let i = 0; i < 4; i++) if (!o.poses[i].front) corners[i] = drawCard3D(ctx, cards[i], o.poses[i], W, H);
  drawSparkles(false);
  if (charLayer) {
    ctx.save();
    if (o.charShadow) { ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 26; ctx.shadowOffsetY = 6; }
    ctx.drawImage(charLayer, 0, 0, W, H);
    ctx.restore();
  }
  for (let i = 0; i < 4; i++) if (o.poses[i].front) corners[i] = drawCard3D(ctx, cards[i], o.poses[i], W, H);
  drawSparkles(true);

  return o.format === 'jpg' ? canvas.toBuffer('image/jpeg', 92) : canvas.toBuffer('image/png');
}

/* ================================================================== */
/* 4. PINTU UTAMA                                                      */
/* ================================================================== */
/**
 * Semua langkah sekaligus: cari lagu+cover, hapus background (opsional), render.
 * @param {object} p
 * @param {Buffer|string} p.photo   foto (Buffer / path)
 * @param {string[]} p.songs        tulis bebas: "judul artis", "artis judul", atau "judul" saja (maks 4)
 * @param {boolean} [p.cut=true]    false = tanpa efek karakter menimpa kartu
 * @param {'png'|'jpg'} [p.format='png']
 * @returns {Promise<Buffer>}
 */
async function makePoster({ photo, songs, cut = true, format = 'png' }) {
  const photoBuf = Buffer.isBuffer(photo) ? photo : fs.readFileSync(photo);
  const queries = (Array.isArray(songs) ? songs : parseSongs(songs).songs).slice(0, 4);
  if (!queries.length) throw new Error('Minimal satu lagu.');

  const songsP = Promise.all(queries.map((q) => resolveSong(q)));
  let cutBuf;
  const cutP = !cut ? Promise.resolve() : (async () => {
    try {
      const isPng = photoBuf.subarray(0, 4).equals(PNG_MAGIC);
      cutBuf = await removeBackground(photoBuf, isPng ? 'image/png' : 'image/jpeg');
      const [a, b] = await Promise.all([loadImage(photoBuf), loadImage(cutBuf)]);
      if (Math.abs(a.width / a.height - b.width / b.height) / (a.width / a.height) >= 0.02) throw new Error('ukuran hasil potongan beda dengan foto');
      console.log('[poster] karakter menimpa kartu:', briaLabel());
    } catch (e) { cutBuf = undefined; console.error('[poster] tanpa efek karakter menimpa kartu:', e.message); }
  })();
  const [resolved] = await Promise.all([songsP, cutP]);
  resolved.forEach((r, i) => console.log(`[poster] ${i + 1}. ${r.found ? `${r.title} — ${r.artist} (${r.source})` : `${r.title} (tidak ketemu, cover cadangan)`}`));

  return generateAuralysPoster({
    background: photoBuf,
    character: cutBuf,
    songs: resolved.map((r) => ({ title: r.title, artist: r.artist, cover: r.cover || undefined, duration: r.duration || undefined })),
    options: { format },
  });
}

module.exports = { makePoster, generateAuralysPoster, resolveSong, parseSongs, removeBackground, POSES };

/* ---- terminal: node auralys-poster.js foto.jpg "lagu 1" "lagu 2" ... [--nocut] [--out hasil.png] ---- */
if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2);
    const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return null; args.splice(i, 1); return true; };
    const nocut = take('--nocut');
    let out = 'poster.png';
    const oi = args.indexOf('--out'); if (oi >= 0) { out = args[oi + 1] || out; args.splice(oi, 2); }
    const [photo, ...songs] = args;
    if (!photo || !songs.length) { console.log('Pakai: node auralys-poster.js foto.jpg "judul artis" "judul artis" ... [--nocut] [--out hasil.png]'); process.exit(1); }
    const buf = await makePoster({ photo, songs, cut: !nocut, format: /\.jpe?g$/i.test(out) ? 'jpg' : 'png' });
    fs.writeFileSync(out, buf);
    console.log('Selesai ->', out);
  })().catch((e) => { console.error('Gagal:', e.message); process.exit(1); });
}
