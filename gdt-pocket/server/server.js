'use strict';
// GDT Pocket — server HTTP senza dipendenze obbligatorie.
// App giocatori su "/", CMS su "/admin/", API su "/api/", file caricati su "/uploads/".
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const store = require('./db');
const engine = require('./engine');
const modules = require('./modules');
const Matches = require('./matches');
const ai = require('./ai');

const PORT = parseInt(process.env.PORT, 10) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MAX_UPLOAD = 60 * 1024 * 1024;
const MAX_JSON = 25 * 1024 * 1024;

const db = store.load();
const matches = Matches.create(db, { uid: store.id, colors: engine.COLORS });

// ---------- Credenziali CMS ----------

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `${salt}:${h}`;
}
function checkPassword(pw, stored) {
  if (!stored) return false;
  const [salt, h] = stored.split(':');
  const test = crypto.scryptSync(String(pw), salt, 64);
  const ref = Buffer.from(h, 'hex');
  return ref.length === test.length && crypto.timingSafeEqual(ref, test);
}
// «Pesca a faccia in su» era un'opzione del gioco: ora è di ogni mazzo.
for (const g of db.games) {
  if (!('faceUpDraw' in g)) continue;
  if (g.faceUpDraw) for (const d of db.decks) if (d.gameId === g.id && !('faceUp' in d)) d.faceUp = true;
  delete g.faceUpDraw;
  store.save();
}
if (!db.settings.adminPasswordHash) {
  const pw = process.env.GDT_ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  db.settings.adminPasswordHash = hashPassword(pw);
  store.saveNow();
  console.log('\n================ ACCESSO AL CMS ================');
  console.log(`  Utente:   ${db.settings.adminUser}`);
  console.log(`  Password: ${pw}`);
  console.log('  Annotala: non verrà più mostrata (puoi cambiarla dal CMS).');
  console.log('================================================\n');
}

// Recupero dell'accesso: con GDT_RESET_ADMIN=1 la password del CMS torna quella
// di GDT_ADMIN_PASSWORD (e l'utente torna «admin»). Poi va tolta la variabile.
if (process.env.GDT_RESET_ADMIN === '1' && process.env.GDT_ADMIN_PASSWORD) {
  db.settings.adminUser = 'admin';
  db.settings.adminPasswordHash = hashPassword(process.env.GDT_ADMIN_PASSWORD);
  store.saveNow();
  console.log('Accesso al CMS reimpostato: utente «admin», password da GDT_ADMIN_PASSWORD. Togli ora la variabile GDT_RESET_ADMIN.');
}
console.log(`Cartella dati: ${store.DATA_DIR}`);

const sessions = new Map(); // token -> scadenza
const SESSION_MS = 1000 * 60 * 60 * 24 * 14;
const loginAttempts = new Map();

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function isAdmin(req) {
  const t = cookies(req).gdt_admin;
  const exp = t && sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(t); return false; }
  return true;
}

// ---------- Utilità HTTP ----------

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.ico': 'image/x-icon', '.avif': 'image/avif',
};
const UPLOAD_TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/avif': '.avif', 'image/svg+xml': '.svg', 'application/pdf': '.pdf' };

function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(status, Object.assign({
    'Content-Type': isBuf || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  }, headers));
  res.end(data);
}
const ok = (res, body) => send(res, 200, body);
const bad = (res, msg, status = 400) => send(res, status, { error: msg });

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('File troppo grande'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req, MAX_JSON);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch { throw Object.assign(new Error('JSON non valido'), { status: 400 }); }
}

function serveFile(req, res, file, cache) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Non trovato');
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const headers = { 'Content-Type': type, 'Cache-Control': cache || 'no-cache', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
    if (type === 'image/svg+xml') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
    const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    if (range) {
      const start = range[1] ? parseInt(range[1], 10) : 0;
      const end = range[2] ? Math.min(parseInt(range[2], 10), st.size - 1) : st.size - 1;
      if (start >= st.size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, Object.assign(headers, { 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 }));
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, Object.assign(headers, { 'Content-Length': st.size }));
    fs.createReadStream(file).pipe(res);
  });
}

function safeJoin(base, rel) {
  const p = path.normalize(path.join(base, rel));
  return p.startsWith(base + path.sep) || p === base ? p : null;
}

function lanUrls() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(`http://${i.address}:${PORT}`);
  }
  return out;
}

// ---------- Accesso ai dati ----------

const findGame = (id) => db.games.find((g) => g.id === id);
const gameDecks = (gid) => db.decks.filter((d) => d.gameId === gid);
const gameDice = (gid) => db.dice.filter((d) => d.gameId === gid);
const gameManuals = (gid) => db.manuals.filter((m) => m.gameId === gid);
const ctxFor = (gid) => ({ decks: gameDecks(gid), dice: gameDice(gid) });

function publicManual(m) {
  return { id: m.id, gameId: m.gameId, title: m.title, kind: m.kind === 'text' ? 'text' : 'file', files: m.files, pageCount: (m.pages || []).length, indexed: (m.pages || []).some((p) => p.text && p.text.length > 20), createdAt: m.createdAt };
}

function gameSummary(g) {
  return {
    id: g.id, name: g.name, description: g.description, cover: g.cover, minPlayers: g.minPlayers, maxPlayers: g.maxPlayers,
    duration: g.duration, age: g.age, year: g.year, publisher: g.publisher, color: g.color, order: g.order || 0, createdAt: g.createdAt,
    counts: { decks: gameDecks(g.id).length, dice: gameDice(g.id).length, manuals: gameManuals(g.id).length },
  };
}

function gameFull(g) {
  return Object.assign(gameSummary(g), {
    roomRules: engine.defaultRules(g, gameDecks(g.id), gameDice(g.id)),
    materials: g.materials || [],
    materialsNote: g.materialsNote || '',
    showMaterials: g.showMaterials !== false,
    sharedGrid: engine.gridConfig(g),
    decks: gameDecks(g.id),
    dice: gameDice(g.id),
    manuals: gameManuals(g.id).map(publicManual),
  });
}

function findTable(id) {
  return db.tables.find((t) => t.id === id);
}

function viewerFor(t, token) {
  if (t.type === 'local') return { id: 'local', name: 'Tavolo', isHost: true, teamId: null };
  const p = token && t.participants.find((x) => x.token === token);
  return p || null;
}

// ---------- Aggiornamenti in tempo reale (Server-Sent Events) ----------

const streams = new Map(); // tableId -> Set<{res, token}>
const pending = new Map();

function broadcast(t, lastEntry) {
  if (pending.has(t.id)) return;
  pending.set(t.id, setTimeout(() => {
    pending.delete(t.id);
    const set = streams.get(t.id);
    if (!set) return;
    for (const s of set) {
      const viewer = viewerFor(t, s.token);
      if (!viewer) continue;
      try { s.res.write(`event: state\ndata: ${JSON.stringify(engine.view(t, viewer))}\n\n`); } catch { /* chiusa */ }
    }
  }, 40));
}

setInterval(() => {
  for (const set of streams.values()) for (const s of set) { try { s.res.write(': ping\n\n'); } catch { /* chiusa */ } }
}, 25000).unref();

// Pulizia: stanze inattive da più di 30 giorni e file caricati non più usati.
function cleanup() {
  // Le stanze durano 30 giorni di inattività; le partite salvate su un dispositivo 180.
  const now = Date.now();
  const before = db.tables.length;
  db.tables = db.tables.filter((t) => new Date(t.updatedAt).getTime() > now - (t.type === 'local' ? 180 : 30) * 24 * 3600 * 1000);
  const mBefore = db.matches.length;
  matches.prune(db.tables);
  if (db.tables.length !== before || db.matches.length !== mBefore) store.save();
}
setInterval(cleanup, 6 * 3600 * 1000).unref();

function collectUploads() {
  const used = new Set();
  const add = (u) => { if (u && u.startsWith('/uploads/')) used.add(u.slice(9)); };
  for (const g of db.games) add(g.cover);
  for (const d of db.decks) { add(d.back); d.cards.forEach((c) => { add(c.image); add(c.backImage); }); }
  for (const d of db.dice) d.faces.forEach((f) => add(f.image));
  for (const m of db.manuals) m.files.forEach((f) => add(f.url));
  return used;
}
function gcUploads() {
  const used = collectUploads();
  const old = Date.now() - 6 * 3600 * 1000;
  for (const f of fs.readdirSync(store.UPLOADS_DIR)) {
    if (used.has(f)) continue;
    const p = path.join(store.UPLOADS_DIR, f);
    try { if (fs.statSync(p).mtimeMs < old) fs.unlinkSync(p); } catch { /* ignora */ }
  }
}
setInterval(gcUploads, 6 * 3600 * 1000).unref();

// ---------- Validazione contenuti CMS ----------

const str = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);
const url = (v) => {
  const s = str(v, 500);
  return s.startsWith('/uploads/') || /^https?:\/\//.test(s) ? s : '';
};
const num = (v) => (v === '' || v == null || isNaN(Number(v)) ? null : Number(v));

function cleanGame(b, g = {}) {
  const out = Object.assign({}, g);
  for (const k of ['name', 'publisher', 'duration', 'age']) if (k in b) out[k] = str(b[k], k === 'name' ? 80 : 80);
  if ('description' in b) out.description = str(b.description, 2000);
  if ('cover' in b) out.cover = url(b.cover);
  // Componenti necessari per giocare (materiale fisico non digitalizzato)
  if ('materials' in b) {
    out.materials = (Array.isArray(b.materials) ? b.materials : []).slice(0, 200).map((m) => ({
      qty: str(m && m.qty, 30), text: str(m && m.text, 200), note: str(m && m.note, 300), pnp: !!(m && m.pnp),
    })).filter((m) => m.text);
  }
  if ('materialsNote' in b) out.materialsNote = str(b.materialsNote, 600);
  if ('showMaterials' in b) out.showMaterials = b.showMaterials !== false;
  // Griglia condivisa: modalità attivabile per singolo gioco
  if ('sharedGrid' in b && b.sharedGrid && typeof b.sharedGrid === 'object') {
    const x = b.sharedGrid;
    out.sharedGrid = engine.gridConfig({ sharedGrid: { enabled: !!x.enabled, deckId: str(x.deckId, 40), rounds: x.rounds, seconds: x.seconds } });
  }
  if ('color' in b) out.color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '';
  for (const k of ['minPlayers', 'maxPlayers', 'year', 'order']) if (k in b) out[k] = num(b[k]);
  if ('roomRules' in b && b.roomRules && typeof b.roomRules === 'object') {
    const r = b.roomRules;
    const rules = {};
    for (const k of ['playersCanRoll', 'playersCanEditScore', 'playersCanManageTeams', 'showManuals', 'turns', 'chat', 'showScores']) if (k in r) rules[k] = !!r[k];
    rules.decks = {};
    for (const [k, v] of Object.entries(r.decks || {})) {
      rules.decks[k] = { enabled: v.enabled !== false, scope: ['shared', 'team', 'host'].includes(v.scope) ? v.scope : 'shared', visibility: v.visibility === 'owner' ? 'owner' : 'public' };
    }
    rules.dice = {};
    for (const [k, v] of Object.entries(r.dice || {})) rules.dice[k] = { enabled: v.enabled !== false };
    out.roomRules = rules;
  }
  return out;
}

function cleanCards(list, prev = []) {
  return (Array.isArray(list) ? list : []).slice(0, 2000).map((c, i) => ({
    id: c.id && prev.some((p) => p.id === c.id) ? c.id : store.id('c_'),
    name: str(c.name, 100) || `Carta ${i + 1}`,
    image: url(c.image),
    backImage: url(c.backImage),
    copies: Math.max(1, Math.min(50, parseInt(c.copies, 10) || 1)),
    text: !url(c.image) && !!str(c.name, 100),
  })).filter((c) => c.image || c.text).map(({ text, ...c }) => { if (!c.backImage) delete c.backImage; return c; });
}

// Le copie multiple diventano carte distinte nel mazzo giocabile.
function expandDeck(d) {
  const cards = [];
  for (const c of d.cards) {
    for (let i = 0; i < (c.copies || 1); i++) cards.push({ id: i ? `${c.id}~${i}` : c.id, name: c.name, image: c.image, backImage: c.backImage || '', base: c.id });
  }
  return Object.assign({}, d, { cards });
}

function cleanFaces(list, prev = []) {
  return (Array.isArray(list) ? list : []).slice(0, 100).map((f, i) => ({
    id: f.id && prev.some((p) => p.id === f.id) ? f.id : store.id('f_'),
    label: str(f.label, 60) || `${i + 1}`,
    image: url(f.image),
  })).filter((f) => f.image || f.label);
}

function cleanManual(b, m = {}) {
  const out = Object.assign({}, m);
  if ('title' in b) out.title = str(b.title, 150) || 'Manuale';
  if ('kind' in b) out.kind = b.kind === 'text' ? 'text' : 'file';
  if ('source' in b) out.source = str(b.source, 200);
  if ('files' in b) {
    out.files = (Array.isArray(b.files) ? b.files : []).slice(0, 500).map((f) => ({
      url: url(f.url), name: str(f.name, 200), type: f.type === 'pdf' ? 'pdf' : 'image', pages: Math.max(1, parseInt(f.pages, 10) || 1),
    })).filter((f) => f.url);
  }
  if ('pages' in b) {
    out.pages = (Array.isArray(b.pages) ? b.pages : []).slice(0, 3000).map((p, i) => ({
      n: parseInt(p.n, 10) || i + 1, file: Math.max(0, parseInt(p.file, 10) || 0), filePage: Math.max(1, parseInt(p.filePage, 10) || 1), text: String(p.text || '').slice(0, 30000),
    }));
  }
  return out;
}

// ---------- Router ----------

const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, admin: !!opts.admin });
};

// --- Pubbliche ---
route('GET', '/api/meta', async (req, res) => {
  ok(res, { appTitle: db.settings.appTitle || 'GDT Pocket', ai: await ai.aiStatus(), lanUrls: lanUrls(), publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || null });
});

route('GET', '/api/games', (req, res) => {
  ok(res, db.games.slice().sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name)).map(gameSummary));
});

route('GET', '/api/games/:id', (req, res, p) => {
  const g = findGame(p.id);
  if (!g) return bad(res, 'Gioco non trovato', 404);
  const full = gameFull(g);
  full.decks = full.decks.map(expandDeck);
  ok(res, full);
});

route('GET', '/api/manuals/:id/pages', (req, res, p) => {
  const m = db.manuals.find((x) => x.id === p.id);
  if (!m) return bad(res, 'Manuale non trovato', 404);
  // Per i manuali di testo le pagine sono il contenuto stesso da leggere.
  const withText = m.kind === 'text';
  ok(res, { id: m.id, kind: withText ? 'text' : 'file', pages: (m.pages || []).map((x) => (withText ? { n: x.n, file: x.file, filePage: x.filePage, text: x.text } : { n: x.n, file: x.file, filePage: x.filePage })) });
});

route('POST', '/api/games/:id/local', async (req, res, p) => {
  const g = findGame(p.id);
  if (!g) return bad(res, 'Gioco non trovato', 404);
  const b = await readJson(req);
  let t = b.tableId && findTable(b.tableId);
  if (!t || t.type !== 'local' || t.gameId !== g.id || b.fresh) {
    const ctx = ctxFor(g.id);
    t = engine.createTable({ game: g, decks: ctx.decks.map(expandDeck), dice: ctx.dice, type: 'local' });
    db.tables.push(t);
    store.save();
  }
  ok(res, { tableId: t.id });
});

route('POST', '/api/games/:id/rooms', async (req, res, p) => {
  const g = findGame(p.id);
  if (!g) return bad(res, 'Gioco non trovato', 404);
  const b = await readJson(req);
  const ctx = ctxFor(g.id);
  const codes = new Set(db.tables.filter((t) => t.code).map((t) => t.code));
  const t = engine.createTable({ game: g, decks: ctx.decks.map(expandDeck), dice: ctx.dice, type: 'room', hostName: str(b.hostName, 40) || 'Master', existingCodes: codes });
  db.tables.push(t);
  store.save();
  ok(res, { tableId: t.id, code: t.code, token: t.participants[0].token });
});

route('GET', '/api/rooms/:code', (req, res, p) => {
  const t = db.tables.find((x) => x.code === p.code.toUpperCase() && x.type === 'room');
  if (!t) return bad(res, 'Stanza non trovata: controlla il codice', 404);
  const g = findGame(t.gameId);
  ok(res, { tableId: t.id, code: t.code, closed: t.closed, game: g ? { id: g.id, name: g.name, cover: g.cover } : null, teams: t.teams.map((x) => ({ id: x.id, name: x.name, color: x.color })), canCreateTeams: true });
});

route('POST', '/api/rooms/:code/join', async (req, res, p) => {
  const t = db.tables.find((x) => x.code === p.code.toUpperCase() && x.type === 'room');
  if (!t) return bad(res, 'Stanza non trovata', 404);
  const b = await readJson(req);
  const ctx = ctxFor(t.gameId);
  // Chi entra può scegliersi dalla lista dei giocatori dell'app
  if (b.profileId) { const prof = matches.findProfile(b.profileId); if (prof) b.name = prof.name; else delete b.profileId; }
  const part = engine.join(t, b, { decks: ctx.decks.map(expandDeck), dice: ctx.dice });
  matches.snapshot(t, findGame(t.gameId));
  store.save();
  broadcast(t);
  ok(res, { tableId: t.id, token: part.token });
});

function tableAndViewer(req, res, p) {
  const t = findTable(p.id);
  if (!t) { bad(res, 'Partita non trovata', 404); return []; }
  const token = new URL(req.url, 'http://x').searchParams.get('token') || req.headers['x-gdt-token'];
  const v = viewerFor(t, token);
  if (!v) { bad(res, 'Accesso alla stanza non valido: entra di nuovo con il codice', 403); return []; }
  return [t, v];
}

route('GET', '/api/tables/:id', (req, res, p) => {
  const [t, v] = tableAndViewer(req, res, p);
  if (!t) return;
  const ctx = ctxFor(t.gameId);
  engine.sync(t, ctx.decks.map(expandDeck), ctx.dice);
  ok(res, engine.view(t, v));
});

route('GET', '/api/tables/:id/events', (req, res, p) => {
  const [t, v] = tableAndViewer(req, res, p);
  if (!t) return;
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`retry: 3000\nevent: state\ndata: ${JSON.stringify(engine.view(t, v))}\n\n`);
  const token = new URL(req.url, 'http://x').searchParams.get('token');
  const entry = { res, token };
  if (!streams.has(t.id)) streams.set(t.id, new Set());
  streams.get(t.id).add(entry);
  req.on('close', () => { const s = streams.get(t.id); if (s) { s.delete(entry); if (!s.size) streams.delete(t.id); } });
});

route('POST', '/api/tables/:id/action', async (req, res, p) => {
  const [t, v] = tableAndViewer(req, res, p);
  if (!t) return;
  const a = await readJson(req);
  const ctx = ctxFor(t.gameId);
  const full = { decks: ctx.decks.map(expandDeck), dice: ctx.dice, game: findGame(t.gameId) };
  engine.sync(t, full.decks, full.dice);
  let actor = v;
  if (t.type === 'local' && a.as) actor = Object.assign({}, v, { name: str(a.as, 40) || v.name });
  if (t.finished) return bad(res, 'Questa partita è terminata');
  resolveProfiles(a);
  const result = engine.act(t, actor, a, full);
  matches.snapshot(t, full.game);
  store.save();
  broadcast(t);
  ok(res, Object.assign({ ok: true }, result, { state: engine.view(t, v) }));
});

// I giocatori aggiunti a una partita sono sempre giocatori dell'app: scelti dalla lista o creati al volo.
function resolveProfiles(a) {
  if (a.type === 'addPlayer') {
    const prof = matches.profileFor(a.profileId ? { profileId: a.profileId } : { name: a.name });
    if (prof) { a.profileId = prof.id; a.name = prof.name; if (!a.color) a.color = prof.color; }
  }
  if (a.type === 'gridStart' && Array.isArray(a.setup)) {
    for (const s of a.setup) {
      if (!s || !Array.isArray(s.players)) continue;
      s.players = s.players.slice(0, 12).map((x) => {
        const prof = matches.profileFor(typeof x === 'string' ? { name: x } : { profileId: x && x.profileId, name: x && x.name });
        return prof ? { profileId: prof.id, name: prof.name } : null;
      }).filter(Boolean);
    }
  }
}

// ---------- Partite: salva, termina, esci senza salvare ----------
function canManage(t, v) {
  return t.type === 'local' || v.isHost;
}
function dropTable(t) {
  if (t.type === 'room') { t.closed = true; broadcast(t); }
  db.tables = db.tables.filter((x) => x.id !== t.id);
}
function tableSummary(t) {
  const g = findGame(t.gameId);
  const r = matches.results(t);
  return {
    tableId: t.id, gameId: t.gameId, gameName: g ? g.name : '', cover: g ? g.cover || '' : '', color: g ? g.color || '' : '',
    type: t.type, code: t.code || null, createdAt: t.createdAt, updatedAt: t.updatedAt, savedAt: t.savedAt || null,
    teams: r.teams, players: r.players.map((p) => ({ name: p.name, team: p.team, score: p.ownScore, profileId: p.profileId })),
    grid: t.grid ? { status: t.grid.status, round: t.grid.round, rounds: t.grid.rounds } : null,
    events: (t.history || []).filter((e) => e.type !== 'system' && e.type !== 'join').length,
  };
}

route('POST', '/api/tables/lookup', async (req, res) => {
  const b = await readJson(req);
  const out = [];
  for (const x of (Array.isArray(b.tables) ? b.tables : []).slice(0, 40)) {
    const t = x && findTable(String(x.id));
    if (!t || t.finished || t.closed) continue;
    const v = viewerFor(t, x.token);
    if (!v) continue;
    out.push(Object.assign(tableSummary(t), { isHost: !!v.isHost }));
  }
  ok(res, out);
});

route('POST', '/api/tables/:id/save', (req, res, p) => {
  const [t] = tableAndViewer(req, res, p);
  if (!t) return;
  t.savedAt = new Date().toISOString();
  matches.snapshot(t, findGame(t.gameId));
  store.save();
  ok(res, { ok: true, savedAt: t.savedAt });
});

route('POST', '/api/tables/:id/finish', (req, res, p) => {
  const [t, v] = tableAndViewer(req, res, p);
  if (!t) return;
  if (!canManage(t, v)) return bad(res, 'Solo il master può terminare la partita', 403);
  const m = matches.finish(t, findGame(t.gameId));
  t.ended = 'finished';
  dropTable(t);
  store.save();
  ok(res, m);
});

route('POST', '/api/tables/:id/discard', (req, res, p) => {
  const [t, v] = tableAndViewer(req, res, p);
  if (!t) return;
  if (!canManage(t, v)) return bad(res, 'Solo il master può cancellare la partita', 403);
  matches.discard(t.id);
  t.ended = 'discarded';
  dropTable(t);
  store.save();
  ok(res, { ok: true });
});

route('GET', '/api/matches/:id', (req, res, p) => {
  const m = db.matches.find((x) => x.id === p.id);
  if (!m) return bad(res, 'Partita non trovata', 404);
  ok(res, m);
});

// ---------- Giocatori dell'app ----------
const byName = (a, b) => a.name.localeCompare(b.name, 'it', { sensitivity: 'base' });
route('GET', '/api/players', (req, res) => ok(res, db.players.map(matches.summary).sort(byName)));
route('POST', '/api/players', async (req, res) => {
  const b = await readJson(req);
  const name = str(b.name, 40);
  if (!name) return bad(res, 'Inserisci il nome del giocatore');
  const dup = matches.byName(name);
  if (dup) return bad(res, `Esiste già un giocatore “${dup.name}”`);
  const prof = matches.addProfile(name, b.color);
  store.save();
  ok(res, matches.summary(prof));
});
route('GET', '/api/players/:id', (req, res, p) => {
  const prof = matches.findProfile(p.id);
  if (!prof) return bad(res, 'Giocatore non trovato', 404);
  ok(res, { player: matches.summary(prof), games: matches.history(prof.id) });
});
route('PUT', '/api/players/:id', async (req, res, p) => {
  const b = await readJson(req);
  let prof;
  try { prof = matches.renameProfile(p.id, { name: b.name, color: b.color }); } catch (e) { return bad(res, e.message); }
  if (!prof) return bad(res, 'Giocatore non trovato', 404);
  store.save();
  ok(res, matches.summary(prof));
});
route('DELETE', '/api/players/:id', (req, res, p) => {
  if (!matches.removeProfile(p.id)) return bad(res, 'Giocatore non trovato', 404);
  store.save();
  ok(res, { ok: true });
});

const askLimiter = new Map();
route('POST', '/api/games/:id/ask', async (req, res, p) => {
  const g = findGame(p.id);
  if (!g) return bad(res, 'Gioco non trovato', 404);
  const ip = req.socket.remoteAddress;
  const now = Date.now();
  const recent = (askLimiter.get(ip) || []).filter((x) => now - x < 60000);
  if (recent.length >= 10) return bad(res, 'Troppe domande in poco tempo: aspetta un minuto', 429);
  recent.push(now);
  askLimiter.set(ip, recent);
  const b = await readJson(req);
  const question = str(b.question, 1000);
  if (question.length < 3) return bad(res, 'Scrivi una domanda');
  const manuals = gameManuals(g.id);
  ok(res, await ai.ask({ game: g, manuals, question }));
});

// --- CMS: accesso ---
route('POST', '/api/admin/login', async (req, res) => {
  const ip = req.socket.remoteAddress;
  const att = (loginAttempts.get(ip) || []).filter((x) => Date.now() - x < 15 * 60000);
  if (att.length >= 10) return bad(res, 'Troppi tentativi: riprova tra 15 minuti', 429);
  const b = await readJson(req);
  if (str(b.user) !== db.settings.adminUser || !checkPassword(b.password || '', db.settings.adminPasswordHash)) {
    att.push(Date.now());
    loginAttempts.set(ip, att);
    return bad(res, 'Utente o password non corretti', 401);
  }
  loginAttempts.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, Date.now() + SESSION_MS);
  send(res, 200, { ok: true }, { 'Set-Cookie': `gdt_admin=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}` });
});
route('POST', '/api/admin/logout', (req, res) => {
  sessions.delete(cookies(req).gdt_admin);
  send(res, 200, { ok: true }, { 'Set-Cookie': 'gdt_admin=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' });
});
route('GET', '/api/admin/me', async (req, res) => ok(res, { user: db.settings.adminUser, ai: await ai.aiStatus() }), { admin: true });
route('PUT', '/api/admin/password', async (req, res) => {
  const b = await readJson(req);
  if (!checkPassword(b.current || '', db.settings.adminPasswordHash)) return bad(res, 'Password attuale non corretta');
  if (String(b.next || '').length < 8) return bad(res, 'La nuova password deve avere almeno 8 caratteri');
  db.settings.adminPasswordHash = hashPassword(String(b.next));
  if (b.user && str(b.user, 40)) db.settings.adminUser = str(b.user, 40);
  store.save();
  ok(res, { ok: true });
}, { admin: true });
route('PUT', '/api/admin/settings', async (req, res) => {
  const b = await readJson(req);
  if ('appTitle' in b) db.settings.appTitle = str(b.appTitle, 60) || 'GDT Pocket';
  store.save();
  ok(res, { ok: true });
}, { admin: true });

// --- CMS: file ---
route('POST', '/api/admin/upload', async (req, res) => {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = UPLOAD_TYPES[type];
  if (!ext) return bad(res, 'Formato non supportato: usa immagini (JPG, PNG, WEBP, GIF, SVG) o PDF');
  const buf = await readBody(req, MAX_UPLOAD);
  if (!buf.length) return bad(res, 'File vuoto');
  const name = `${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(store.UPLOADS_DIR, name), buf);
  ok(res, { url: `/uploads/${name}`, size: buf.length, type });
}, { admin: true });

route('POST', '/api/admin/ocr', async (req, res) => {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(type)) return bad(res, 'Formato non supportato');
  const buf = await readBody(req, 8 * 1024 * 1024);
  const status = await ai.aiStatus();
  if (!status.enabled) return ok(res, { text: null, reason: status.reason });
  ok(res, { text: await ai.ocrImage(buf, type) });
}, { admin: true });

// --- CMS: giochi ---
route('GET', '/api/admin/games', (req, res) => ok(res, db.games.map(gameSummary)), { admin: true });
route('GET', '/api/admin/games/:id', (req, res, p) => {
  const g = findGame(p.id);
  if (!g) return bad(res, 'Gioco non trovato', 404);
  const full = gameFull(g);
  full.rooms = db.tables.filter((t) => t.gameId === g.id && t.type === 'room').map((t) => ({ id: t.id, code: t.code, closed: t.closed, createdAt: t.createdAt, updatedAt: t.updatedAt, participants: t.participants.length, teams: t.teams.length }));
  ok(res, full);
}, { admin: true });
route('POST', '/api/admin/games', async (req, res) => {
  const b = await readJson(req);
  if (!str(b.name)) return bad(res, 'Il nome del gioco è obbligatorio');
  const g = cleanGame(b, { id: store.id('g_'), createdAt: new Date().toISOString(), order: db.games.length });
  db.games.push(g);
  store.save();
  ok(res, gameSummary(g));
}, { admin: true });
route('PUT', '/api/admin/games/:id', async (req, res, p) => {
  const i = db.games.findIndex((g) => g.id === p.id);
  if (i < 0) return bad(res, 'Gioco non trovato', 404);
  const b = await readJson(req);
  if ('name' in b && !str(b.name)) return bad(res, 'Il nome del gioco è obbligatorio');
  const next = cleanGame(b, db.games[i]);
  const clash = modules.conflicts(next, db.decks.filter((d) => d.gameId === next.id));
  if (clash) return bad(res, clash);
  db.games[i] = next;
  store.save();
  ok(res, gameSummary(db.games[i]));
}, { admin: true });
route('DELETE', '/api/admin/games/:id', (req, res, p) => {
  const id = p.id;
  if (!findGame(id)) return bad(res, 'Gioco non trovato', 404);
  db.games = db.games.filter((g) => g.id !== id);
  db.decks = db.decks.filter((d) => d.gameId !== id);
  db.dice = db.dice.filter((d) => d.gameId !== id);
  db.manuals = db.manuals.filter((m) => m.gameId !== id);
  db.tables = db.tables.filter((t) => t.gameId !== id);
  store.save();
  ok(res, { ok: true });
}, { admin: true });
route('POST', '/api/admin/games/:id/duplicate', (req, res, p) => {
  const g = findGame(p.id);
  if (!g) return bad(res, 'Gioco non trovato', 404);
  const ng = Object.assign(JSON.parse(JSON.stringify(g)), { id: store.id('g_'), name: `${g.name} (copia)`, createdAt: new Date().toISOString(), order: db.games.length });
  const map = {};
  for (const d of gameDecks(g.id)) { const nid = store.id('d_'); map[d.id] = nid; db.decks.push(Object.assign(JSON.parse(JSON.stringify(d)), { id: nid, gameId: ng.id })); }
  for (const d of gameDice(g.id)) { const nid = store.id('x_'); map[d.id] = nid; db.dice.push(Object.assign(JSON.parse(JSON.stringify(d)), { id: nid, gameId: ng.id })); }
  for (const m of gameManuals(g.id)) db.manuals.push(Object.assign(JSON.parse(JSON.stringify(m)), { id: store.id('m_'), gameId: ng.id }));
  if (ng.roomRules) {
    const remap = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k]) => map[k]).map(([k, v]) => [map[k], v]));
    ng.roomRules.decks = remap(ng.roomRules.decks);
    ng.roomRules.dice = remap(ng.roomRules.dice);
  }
  db.games.push(ng);
  store.save();
  ok(res, gameSummary(ng));
}, { admin: true });

// --- CMS: mazzi, dadi, manuali ---
function crud(kind, prefix, clean) {
  const list = () => db[kind];
  route('POST', `/api/admin/${kind}`, async (req, res) => {
    const b = await readJson(req);
    if (!findGame(b.gameId)) return bad(res, 'Gioco non trovato', 404);
    const item = clean(b, { id: store.id(prefix), gameId: b.gameId, createdAt: new Date().toISOString() });
    list().push(item);
    store.save();
    ok(res, item);
  }, { admin: true });
  route('PUT', `/api/admin/${kind}/:id`, async (req, res, p) => {
    const i = list().findIndex((x) => x.id === p.id);
    if (i < 0) return bad(res, 'Elemento non trovato', 404);
    const b = await readJson(req);
    list()[i] = clean(b, list()[i]);
    store.save();
    ok(res, list()[i]);
  }, { admin: true });
  route('DELETE', `/api/admin/${kind}/:id`, (req, res, p) => {
    const before = list().length;
    db[kind] = list().filter((x) => x.id !== p.id);
    if (db[kind].length === before) return bad(res, 'Elemento non trovato', 404);
    store.save();
    ok(res, { ok: true });
  }, { admin: true });
}
crud('decks', 'd_', (b, d) => {
  const out = Object.assign({ cards: [] }, d);
  if ('name' in b) out.name = str(b.name, 80) || 'Mazzo';
  if (!out.name) out.name = 'Mazzo';
  if ('description' in b) out.description = str(b.description, 500);
  if ('back' in b) out.back = url(b.back);
  // Pesca a faccia in su: la carta non si gira, si ingrandisce; il retro si vede a comando
  if ('faceUp' in b) out.faceUp = !!b.faceUp;
  if ('cards' in b) out.cards = cleanCards(b.cards, d.cards || []);
  if ('ratio' in b) out.ratio = ['portrait', 'landscape', 'square'].includes(b.ratio) ? b.ratio : 'portrait';
  // Proporzione larghezza/altezza misurata sulle immagini dei fronti (le carte prendono questa forma).
  if ('ar' in b) { const ar = Number(b.ar); out.ar = ar > 0.2 && ar < 5 ? Math.round(ar * 10000) / 10000 : null; }
  return out;
});
crud('dice', 'x_', (b, d) => {
  const out = Object.assign({ faces: [] }, d);
  if ('name' in b) out.name = str(b.name, 80) || 'Dado';
  if (!out.name) out.name = 'Dado';
  if ('color' in b) out.color = /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '';
  if ('faces' in b) out.faces = cleanFaces(b.faces, d.faces || []);
  return out;
});
crud('manuals', 'm_', (b, m) => cleanManual(b, Object.assign({ files: [], pages: [], title: 'Manuale' }, m)));

route('GET', '/api/admin/manuals/:id', (req, res, p) => {
  const m = db.manuals.find((x) => x.id === p.id);
  if (!m) return bad(res, 'Manuale non trovato', 404);
  ok(res, m);
}, { admin: true });

route('DELETE', '/api/admin/tables/:id', (req, res, p) => {
  const t = findTable(p.id);
  if (!t) return bad(res, 'Stanza non trovata', 404);
  t.closed = true;
  broadcast(t);
  db.tables = db.tables.filter((x) => x.id !== p.id);
  store.save();
  ok(res, { ok: true });
}, { admin: true });

route('GET', '/api/admin/export', (req, res) => {
  const data = Object.assign({}, db, { settings: { appTitle: db.settings.appTitle }, tables: [] });
  send(res, 200, JSON.stringify(data, null, 2), { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="gdt-pocket-contenuti.json"' });
}, { admin: true });

// ---------- Server ----------

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const pathname = decodeURIComponent(u.pathname);
  try {
    if (pathname.startsWith('/api/')) {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(pathname);
        if (!m) continue;
        if (r.admin && !isAdmin(req)) return bad(res, 'Accesso al CMS richiesto', 401);
        const params = {};
        r.keys.forEach((k, i) => { params[k] = m[i + 1]; });
        return await r.handler(req, res, params);
      }
      return bad(res, 'Indirizzo API non trovato', 404);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Metodo non consentito');
    if (pathname.startsWith('/uploads/')) {
      const f = safeJoin(store.UPLOADS_DIR, pathname.slice(9));
      return f ? serveFile(req, res, f, 'public, max-age=31536000, immutable') : send(res, 404, 'Non trovato');
    }
    let rel = pathname;
    if (rel === '/admin') { res.writeHead(301, { Location: '/admin/' }); return res.end(); }
    if (rel.endsWith('/')) rel += 'index.html';
    const f = safeJoin(PUBLIC_DIR, rel);
    if (!f) return send(res, 404, 'Non trovato');
    return serveFile(req, res, f, rel.startsWith('/vendor/') ? 'public, max-age=604800' : 'no-cache');
  } catch (e) {
    if (e instanceof engine.GameError) return bad(res, e.message, 409);
    if (e.status) return bad(res, e.message, e.status);
    console.error(e);
    if (!res.headersSent) bad(res, 'Errore interno del server', 500);
  }
});

process.on('SIGINT', () => { store.saveNow(); process.exit(0); });
process.on('SIGTERM', () => { store.saveNow(); process.exit(0); });

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`GDT Pocket è attivo.`);
    console.log(`  App:  http://localhost:${PORT}/`);
    console.log(`  CMS:  http://localhost:${PORT}/admin/`);
    for (const u of lanUrls()) console.log(`  Dal telefono (stessa rete Wi-Fi): ${u}/`);
    ai.aiStatus().then((s) => console.log(s.enabled ? `  Ricerca AI attiva (${s.model})` : `  Ricerca AI non attiva: ${s.reason}. La ricerca per parole chiave nei manuali funziona comunque.`));
  });
}

module.exports = { server, expandDeck };
