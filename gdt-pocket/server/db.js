'use strict';
// Archivio dati su file JSON (data/db.json), con salvataggio atomico e ritardato.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.GDT_DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

const EMPTY = () => ({
  version: 1,
  settings: { adminUser: 'admin', adminPasswordHash: '', appTitle: 'GDT Pocket' },
  games: [],
  decks: [],
  dice: [],
  manuals: [],
  tables: [],
});

let db = null;
let saveTimer = null;

function id(prefix = '') {
  return prefix + crypto.randomBytes(6).toString('base64url');
}

function load() {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    db = Object.assign(EMPTY(), JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
  } else {
    db = EMPTY();
    saveNow();
  }
  return db;
}

function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}

function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(saveNow, 300);
}

function get() {
  return db || load();
}

module.exports = { load, get, save, saveNow, id, DATA_DIR, UPLOADS_DIR };
