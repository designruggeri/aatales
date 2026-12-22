// Verifiche dei rivenditori (disponibilità e preordini): fonte unica per l'app e per il sito busalogistica.it.
// Uso: node server/tests/retailers-api.test.js   (porta 8911, dati in una cartella temporanea, nessuna dipendenza)
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'movat-retailers-'));
const PORT = 8911, BASE = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const check = (name, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); };

let cookie = '';
async function req(method, url, body, headers = {}) {
  const h = { Origin: BASE, ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (cookie) h.Cookie = cookie;
  const r = await fetch(BASE + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  let json = null; try { json = await r.json(); } catch { /* non JSON */ }
  return { status: r.status, json, headers: r.headers };
}
const cms = (method, url, body) => req(method, '/api/admin/' + url, body, { 'X-Movat-Cms': '1' });

(async () => {
  const env = { ...process.env, PORT: String(PORT), DATA_DIR: DIR, ADMIN_USER: 'admin', ADMIN_PASSWORD: 'testpass123' };
  const srv = spawn('node', [path.join(ROOT, 'server/server.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { await fetch(BASE + '/api/content'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  try {
    // Prima della pubblicazione: il sito non vede nulla, l'app nemmeno (salvo chi è nel CMS).
    let r = await req('GET', '/api/retailers', undefined, { Origin: 'https://www.busalogistica.it' });
    check('Non pubblicati: nessun rivenditore per il sito', r.status === 200 && r.json.visible === false && r.json.retailers.length === 0);
    check('CORS consentito a www.busalogistica.it', r.headers.get('access-control-allow-origin') === 'https://www.busalogistica.it');
    r = await req('GET', '/api/retailers', undefined, { Origin: 'https://altro-sito.example' });
    check('CORS negato agli altri siti', !r.headers.get('access-control-allow-origin'));
    r = await req('GET', '/api/content');
    check('App: voce nascosta prima della pubblicazione', r.json.config.retailers.visible === false && r.json.retailers === null);

    await cms('POST', 'login', { user: 'admin', password: 'testpass123' });
    r = await req('GET', '/api/content');
    check('CMS collegato: anteprima nell’app', r.json.config.retailers.preview === true && r.json.retailers.list.length === 8);
    r = await cms('GET', 'data');
    check('Migrazione: 8 negozi del sito, da verificare, senza preordini', r.json.retailers.length === 8 && r.json.retailers.every((x) => x.status === 'unknown' && !x.preorder));

    const base = r.json.retailers.find((x) => x.id === 'libreria-romagnosi');
    r = await cms('PUT', 'retailers/libreria-romagnosi', { ...base, copies: '2', preorder: true, note: 'interno' });
    check('Salvataggio: copie e preordine', r.status === 200 && r.json.copies === 2 && r.json.preorder === true);
    const kz = (await cms('GET', 'data')).json.retailers.find((x) => x.id === 'kzero');
    await cms('PUT', 'retailers/kzero', { ...kz, copies: '0' });
    const fz = (await cms('GET', 'data')).json.retailers.find((x) => x.id === 'libreria-fahrenheit-451');
    await cms('PUT', 'retailers/libreria-fahrenheit-451', { ...fz, copies: '', status: 'available' });
    r = await cms('PUT', 'retailers/kzero', { ...kz, mapsUrl: 'javascript:alert(1)' });
    check('Link non https rifiutato', r.status === 422);
    r = await cms('PUT', 'retailers/kzero', { ...kz, copies: '-3' });
    check('Copie negative rifiutate', r.status === 422);
    r = await req('PUT', '/api/admin/retailers/kzero', { ...kz, copies: '5' });
    check('Modifica senza intestazione del CMS rifiutata', r.status === 403);

    await cms('PUT', 'settings', { retailersPublic: true, restockNote: 'Le nuove copie sono previste per fine gennaio.', fewCopies: 3 });
    cookie = '';
    r = await req('GET', '/api/retailers', undefined, { Origin: 'https://www.busalogistica.it' });
    const by = Object.fromEntries(r.json.retailers.map((x) => [x.id, x]));
    check('Pubblicati: il sito vede gli 8 negozi', r.json.visible === true && r.json.retailers.length === 8);
    check('Stato calcolato dalle copie: 2 → ultime copie', by['libreria-romagnosi'].status === 'few' && by['libreria-romagnosi'].preorder === true);
    check('Stato calcolato dalle copie: 0 → esaurito', by.kzero.status === 'soldout');
    check('Stato manuale senza copie', by['libreria-fahrenheit-451'].status === 'available');
    check('Negozi non verificati restano “da verificare”', by['macelleria-lommi'].status === 'unknown');
    check('Numero di copie e note interne mai pubblicati', r.json.retailers.every((x) => !('copies' in x) && !('note' in x)));
    check('Avviso sul rifornimento pubblicato', r.json.restockNote === 'Le nuove copie sono previste per fine gennaio.' && !!r.json.updatedAt);
  } catch (e) {
    check('Esecuzione senza errori', false, e.message);
  } finally {
    await new Promise((resolve) => { srv.once('exit', resolve); srv.kill(); });
    try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* cartella temporanea: si cancella comunque al riavvio */ }
    console.log(`\n${pass} superate, ${fail} fallite`);
    process.exit(fail ? 1 : 0);
  }
})();
