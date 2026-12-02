'use strict';
const express = require('express'), axios = require('axios'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const C = require('./config');
const app = express();
app.use(express.json({ limit: '2mb' }));

const F = process.env.VERCEL ? '/tmp/data.json' : path.join(__dirname, 'data.json');
let db = { users: [], site: {} };
try { db = JSON.parse(fs.readFileSync(F)); } catch (_) {}
db.secret = process.env.SECRET || db.secret || crypto.randomBytes(24).toString('hex');
const save = () => { try { fs.writeFileSync(F, JSON.stringify(db)); } catch (e) { console.error('save gagal:', e.message); } };
const hash = (p, s = crypto.randomBytes(8).toString('hex')) => s + ':' + crypto.scryptSync(p, s, 32).toString('hex');
const check = (p, h) => hash(p, h.split(':')[0]) === h;
const mac = m => crypto.createHmac('sha256', db.secret).update(m).digest('hex');
const sign = id => id + '.' + mac(id);
const verify = t => { const [id, m] = (t || '').split('.'); return id && m === mac(id) ? id : null; };
const ck = r => Object.fromEntries((r.headers.cookie || '').split(/;\s*/).map(x => x.split('=')));
if (!db.users.some(u => u.role === 'owner')) {
  db.users.push({ id: 'u' + Date.now(), username: C.owner.username, pass: hash(C.owner.password), role: 'owner', history: [] });
  save();
}
app.use((q, s, n) => { q.user = db.users.find(u => u.id === verify(ck(q).t)); n(); });

const pub = u => ({ id: u.id, username: u.username, role: u.role, avatar: u.avatar || '', history: u.history || [] });
const start = (s, u) => { s.setHeader('Set-Cookie', `t=${sign(u.id)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`); s.json(pub(u)); };
const auth = (q, s, n) => q.user ? n() : s.status(401).json({ error: 'Belum login' });
const staff = (q, s, n) => q.user && q.user.role !== 'user' ? n() : s.status(403).json({ error: 'Khusus admin' });
const site = () => ({ ...C.site, ...db.site });
const err = (s, m, c = 400) => s.status(c).json({ error: m });
const okName = u => /^[a-z0-9_]{3,20}$/.test(u);

app.get('/api/config', (q, s) => s.json({ ...site(), googleClientId: C.googleClientId }));
app.get('/api/me', auth, (q, s) => s.json(pub(q.user)));
app.post('/api/logout', (q, s) => { s.setHeader('Set-Cookie', 't=; Path=/; Max-Age=0'); s.json({ ok: 1 }); });

app.post('/api/register', (q, s) => {
  const u = String(q.body.username || '').toLowerCase().trim(), p = String(q.body.password || '');
  if (!okName(u)) return err(s, 'Username 3-20 karakter (a-z, 0-9, _)');
  if (p.length < 6) return err(s, 'Password minimal 6 karakter');
  if (db.users.some(x => x.username === u)) return err(s, 'Username sudah dipakai');
  const n = { id: 'u' + Date.now(), username: u, pass: hash(p), role: 'user', history: [] };
  db.users.push(n); save(); start(s, n);
});
app.post('/api/login', (q, s) => {
  const u = db.users.find(x => x.username === String(q.body.username || '').toLowerCase().trim());
  if (!u || !u.pass || !check(String(q.body.password || ''), u.pass)) return err(s, 'Username/password salah', 401);
  start(s, u);
});
app.post('/api/google', async (q, s) => {
  try {
    const r = await axios.get('https://oauth2.googleapis.com/tokeninfo', { params: { id_token: q.body.credential }, timeout: 10000 });
    const g = r.data;
    if (!C.googleClientId || g.aud !== C.googleClientId) return err(s, 'Token Google tidak valid', 401);
    let u = db.users.find(x => x.email === g.email);
    if (!u) {
      let b = (g.email.split('@')[0] || 'user').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 16) || 'user', n = b, i = 1;
      while (db.users.some(x => x.username === n)) n = b + i++;
      u = { id: 'u' + Date.now(), username: n, email: g.email, role: 'user', history: [], avatar: '' };
      db.users.push(u); save();
    }
    start(s, u);
  } catch (e) { err(s, 'Login Google gagal', 401); }
});

app.post('/api/profile', auth, (q, s) => {
  const { username, password, avatar } = q.body, u = q.user;
  if (username) {
    const n = String(username).toLowerCase().trim();
    if (!okName(n)) return err(s, 'Username tidak valid');
    if (db.users.some(x => x.username === n && x.id !== u.id)) return err(s, 'Username sudah dipakai');
    u.username = n;
  }
  if (password) { if (String(password).length < 6) return err(s, 'Password minimal 6 karakter'); u.pass = hash(String(password)); }
  if (typeof avatar === 'string' && avatar.length < 600000) u.avatar = avatar;
  save(); s.json(pub(u));
});

app.post('/api/history', auth, (q, s) => {
  const i = q.body.item || {};
  if (!i.videoId) return err(s, 'item kosong');
  const it = { videoId: i.videoId, title: i.title, thumbnail: i.thumbnail, channelName: i.channelName, duration: i.duration, at: Date.now() };
  q.user.history = [it, ...(q.user.history || []).filter(x => x.videoId !== it.videoId)].slice(0, 50);
  save(); s.json(q.user.history);
});
app.delete('/api/history', auth, (q, s) => {
  q.user.history = (q.user.history || []).filter(x => x.videoId !== q.query.id);
  save(); s.json(q.user.history);
});

app.post('/api/admin/site', auth, staff, (q, s) => {
  const { logo, strip, banners } = q.body;
  if (typeof logo === 'string') db.site.logo = logo;
  if (Array.isArray(strip)) db.site.strip = strip.map(String).filter(Boolean);
  if (Array.isArray(banners)) db.site.banners = banners.slice(0, 5).map(b => ({ title: String(b.title || ''), text: String(b.text || ''), img: String(b.img || '') }));
  save(); s.json(site());
});
app.post('/api/admin/user', auth, staff, (q, s) => {
  const u = String(q.body.username || '').toLowerCase().trim(), p = String(q.body.password || ''), r = q.body.role;
  if (!okName(u) || p.length < 6) return err(s, 'Username/password tidak valid');
  if (!['user', 'admin', 'owner'].includes(r)) return err(s, 'Role tidak valid');
  if (r === 'owner' && q.user.role !== 'owner') return err(s, 'Hanya owner yang bisa membuat owner', 403);
  if (db.users.some(x => x.username === u)) return err(s, 'Username sudah dipakai');
  db.users.push({ id: 'u' + Date.now(), username: u, pass: hash(p), role: r, history: [] });
  save(); s.json({ ok: 1 });
});

app.get('/api/suggest', auth, async (q, s) => {
  try {
    const r = await axios.get('https://suggestqueries.google.com/complete/search', { params: { client: 'firefox', ds: 'yt', q: q.query.q || '' }, timeout: 8000 });
    let d = r.data; if (typeof d === 'string') d = JSON.parse(d);
    s.json(d[1] || []);
  } catch (_) { s.json([]); }
});

// ===== pencarian YouTube (dari scraper) =====
const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36', 'Accept-Language': 'id-ID,id;q=0.9,en;q=0.7', Cookie: 'CONSENT=YES+1; SOCS=CAI' };
const tx = o => !o ? '' : typeof o === 'string' ? o.trim() : o.simpleText ? o.simpleText.trim() : Array.isArray(o.runs) ? o.runs.map(r => r?.text || '').join('').trim() : '';
const collect = (n, a, seen) => {
  if (!n || typeof n !== 'object' || seen.has(n)) return; seen.add(n);
  if (Array.isArray(n)) return n.forEach(x => collect(x, a, seen));
  if (n.videoRenderer) a.push(n.videoRenderer);
  Object.keys(n).forEach(k => collect(n[k], a, seen));
};
const cache = new Map();
app.get('/api/search', auth, async (q, s) => {
  const k = String(q.query.q || '').trim();
  if (!k) return err(s, 'q wajib diisi');
  const c = cache.get(k.toLowerCase());
  if (c && Date.now() - c.t < 300000) return s.json({ items: c.d });
  try {
    const r = await axios.get('https://www.youtube.com/results', { params: { search_query: k }, headers: H, timeout: 20000, validateStatus: () => true });
    if (r.status !== 200 || typeof r.data !== 'string') return err(s, 'Gagal mengambil YouTube (HTTP ' + r.status + ')', 502);
    const m = r.data.match(/var\s+ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) || r.data.match(/ytInitialData\s*=\s*(\{[\s\S]*?\});/);
    const a = []; if (m) { try { collect(JSON.parse(m[1]), a, new Set()); } catch (_) {} }
    const mp = new Map();
    for (const v of a) if (v.videoId && !mp.has(v.videoId)) mp.set(v.videoId, { videoId: v.videoId, title: tx(v.title), duration: tx(v.lengthText), views: tx(v.viewCountText) || tx(v.shortViewCountText), channelName: tx(v.ownerText) || tx(v.longBylineText), thumbnail: `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg` });
    const d = [...mp.values()]; cache.set(k.toLowerCase(), { t: Date.now(), d });
    s.json({ items: d });
  } catch (e) { err(s, e.message || 'Terjadi kesalahan', 500); }
});

app.use(express.static(path.join(__dirname, 'public')));
if (!process.env.VERCEL) app.listen(process.env.PORT || 3000, () => console.log('Jalan di http://localhost:' + (process.env.PORT || 3000)));
module.exports = app;
