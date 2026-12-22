/*
 * MÖVAT! — rivenditori, disponibilità e preordini.
 *
 * La web-app è la fonte unica delle informazioni sui punti vendita: il CMS le modifica, l'app le mostra
 * nella pagina "Dove trovarlo" e il sito Busa può leggerle dall'endpoint pubblico /api/public/rivenditori.
 *
 * Dati pubblici e riservati: ogni scheda contiene anche dati commerciali (copie residue, copie richieste,
 * preordini raccolti) e note interne. Escono dal server solo verso il CMS; tutto ciò che è pubblico passa
 * da publicRetailer(), che copia i campi uno per uno (elenco chiuso, nessun "...resto").
 */
'use strict';

// Disponibilità del negozio e adesione ai preordini: due campi indipendenti.
const AVAILABILITY = { unverified: 'Non verificata', available: 'Disponibile', last: 'Ultime copie', soldout: 'Esaurito' };
const PREORDERS = { pending: 'In attesa di conferma', active: 'Attivi', inactive: 'Non attivi' };
// Stato commerciale generale del gioco.
const GAME_STATUS = { available: 'Disponibile', last: 'Ultime copie', soldout: 'Temporaneamente esaurito', incoming: 'Nuove copie in arrivo' };
const RESTOCK_PARTS = { '': '', inizio: 'inizio', meta: 'metà', fine: 'fine' };
const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

const SHOP_DEFAULTS = {
  status: 'last',
  preorderCampaign: true,
  // Link "Dove trovarlo" nella web-app (footer della Home). Spento: dati e pagina restano pubblicati.
  appLink: true,
  restock: { month: '2027-01', part: 'fine' },
  banner: {
    on: true,
    label: 'Carico extra!',
    title: 'MÖVAT! sta andando a ruba!',
    // {data} diventa la data indicativa del rifornimento (es. "fine gennaio 2027").
    text: 'Nuove copie in arrivo a {data}. Scopri dove trovare le ultime copie e dove preordinare il gioco.',
    cta: 'Disponibilità e preordini',
  },
  contactEmail: 'movat@busalogistica.it',
};

// Punti vendita già elencati sulla pagina MÖVAT! del sito Busa (dicembre 2026). Disponibilità e preordini
// partono "da verificare": nessuna informazione che i negozi non abbiano ancora comunicato.
const SEED_RETAILERS = [
  ['Libreria Romagnosi', 'Via Giandomenico Romagnosi, 31', '29121', 'Piacenza', '0523 338474', 'https://www.libreriaromagnosi.it/scheda.asp?id=933635&ricpag=1&db=v'],
  ['Libreria Postumia', 'Via Emilia Pavese, 105', '29121', 'Piacenza', '0523 489984', ''],
  ['Industria Casearia Serafini', 'Strada Agazzana, 59', '29121', 'Piacenza', '0523 778218', ''],
  ['Spaccio Serafini', 'Via Calzolai, 14', '29121', 'Piacenza', '0523 778218', ''],
  ['KZero', 'Via Radini-Tedeschi, 72', '29122', 'Piacenza', '333 462 6566', ''],
  ['Il Cartolibraio', 'Via V. Veneto, 112', '29028', "Ponte dell'Olio", '0523 877275', ''],
  ['Libreria Fahrenheit 451', 'Via Legnano, 4', '29121', 'Piacenza', '0523 335725', ''],
  ['Macelleria Lommi', 'Via Vittorio Veneto, 15', '29013', 'Carpaneto Piacentino', '0523 852362', ''],
];

const str = (v, max = 2000) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
const oneOf = (v, obj, def) => (Object.prototype.hasOwnProperty.call(obj, v) ? v : def);
// Numero intero facoltativo (vuoto = non indicato).
function optInt(v, label) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(String(v).replace(/\s/g, ''));
  if (!Number.isInteger(n) || n < 0 || n > 100000) throw Object.assign(new Error(`${label}: inserisci un numero intero da 0 in su, oppure lascia vuoto`), { status: 422 });
  return n;
}
function optUrl(v, label) {
  const u = str(v, 500);
  if (!u) return '';
  if (!/^https?:\/\/[^\s<>"]+$/i.test(u)) throw Object.assign(new Error(`${label}: inserisci un indirizzo completo che inizia con https://`), { status: 422 });
  return u;
}
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v));
const today = () => new Date().toISOString().slice(0, 10);

// Link "tel:" in formato internazionale (i numeri italiani senza prefisso ricevono +39).
function phoneHref(phone) {
  let d = String(phone || '').replace(/[^\d+]/g, '');
  if (!d.replace(/\D/g, '')) return '';
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (!d.startsWith('+')) d = '+39' + d;
  return 'tel:' + d;
}
function mapsUrlOf(r) {
  if (r.mapsUrl) return r.mapsUrl;
  const q = [r.name, r.address, [r.zip, r.city].filter(Boolean).join(' ') + (r.province && r.province !== r.city ? ` (${r.province})` : '')].filter((x) => x && x.trim()).join(', ');
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q);
}

function newRetailer(fields = {}) {
  return {
    name: '', address: '', zip: '', city: '', province: 'PC', phone: '', email: '', website: '', websiteLabel: '', mapsUrl: '',
    published: true,
    availability: 'unverified', preorders: 'pending', availabilityUpdatedAt: null, preorderInfo: '',
    // Solo CMS
    stockLeft: null, restockRequested: null, preordersCount: null, internalNotes: '',
    ...fields,
  };
}
function seedRetailers(uid, now) {
  return SEED_RETAILERS.map(([name, address, zip, city, phone, website], i) => newRetailer({
    id: uid('shop_'), name, address, zip, city, phone, website, websiteLabel: website ? 'Acquista online' : '', order: i, createdAt: now(), updatedAt: now(),
  }));
}

// Migrazione (v6): aggiunge i campi mancanti senza toccare quelli già compilati.
function migrateShop(d, uid, now) {
  if (!Array.isArray(d.retailers)) d.retailers = seedRetailers(uid, now);
  d.retailers = d.retailers.map((r, i) => {
    const x = { ...newRetailer(), ...r };
    x.availability = oneOf(x.availability, AVAILABILITY, 'unverified');
    x.preorders = oneOf(x.preorders, PREORDERS, 'pending');
    if (x.order === undefined) x.order = i;
    return x;
  });
  d.settings.shop = shopOf(d.settings.shop);
}

// Impostazioni generali normalizzate (valori mancanti o non validi → predefiniti).
function shopOf(s = {}) {
  s = s && typeof s === 'object' ? s : {};
  const b = { ...SHOP_DEFAULTS.banner, ...(s.banner || {}) };
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(s.restock?.month || '') ? s.restock.month : (s.restock && 'month' in s.restock ? '' : SHOP_DEFAULTS.restock.month);
  return {
    status: oneOf(s.status, GAME_STATUS, SHOP_DEFAULTS.status),
    preorderCampaign: 'preorderCampaign' in s ? s.preorderCampaign === true : SHOP_DEFAULTS.preorderCampaign,
    appLink: 'appLink' in s ? s.appLink === true : SHOP_DEFAULTS.appLink,
    restock: { month, part: oneOf(s.restock?.part ?? SHOP_DEFAULTS.restock.part, RESTOCK_PARTS, '') },
    banner: { on: b.on === true, label: str(b.label, 30), title: str(b.title, 80) || SHOP_DEFAULTS.banner.title, text: str(b.text, 240), cta: str(b.cta, 40) || SHOP_DEFAULTS.banner.cta },
    contactEmail: str(s.contactEmail ?? SHOP_DEFAULTS.contactEmail, 200),
  };
}
// Data indicativa del rifornimento in parole: "fine gennaio 2027" (vuota se non indicata).
function restockLabel(r) {
  if (!r || !r.month) return '';
  const [y, m] = r.month.split('-').map(Number);
  return [RESTOCK_PARTS[r.part] || '', MONTHS[m - 1], y].filter(Boolean).join(' ');
}
function shopSettingsFrom(b, current) {
  const c = shopOf(current);
  const next = {
    status: b.status !== undefined ? oneOf(b.status, GAME_STATUS, c.status) : c.status,
    preorderCampaign: 'preorderCampaign' in b ? b.preorderCampaign === true : c.preorderCampaign,
    appLink: 'appLink' in b ? b.appLink === true : c.appLink,
    restock: b.restock ? { month: str(b.restock.month, 7), part: str(b.restock.part, 10) } : c.restock,
    banner: b.banner ? { ...c.banner, ...b.banner } : c.banner,
    contactEmail: 'contactEmail' in b ? str(b.contactEmail, 200) : c.contactEmail,
  };
  if (next.restock.month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(next.restock.month)) throw Object.assign(new Error('Data del rifornimento non valida'), { status: 422 });
  if (next.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.contactEmail)) throw Object.assign(new Error('L’email per i negozi non è valida'), { status: 422 });
  return shopOf(next);
}

// Scheda dal modulo del CMS. La data dell'ultimo aggiornamento si imposta da sola quando cambiano
// disponibilità, preordini o copie residue, a meno che non sia stata modificata a mano nello stesso salvataggio.
function retailerFrom(b, existing = newRetailer(), now) {
  const name = str(b.name, 80);
  if (!name) throw Object.assign(new Error('Il nome del negozio è obbligatorio'), { status: 422 });
  const r = {
    ...existing,
    name, address: str(b.address, 120), zip: str(b.zip, 10), city: str(b.city, 60), province: str(b.province, 4).toUpperCase(),
    phone: str(b.phone, 30), email: str(b.email, 120), website: optUrl(b.website, 'Sito o negozio online'), websiteLabel: str(b.websiteLabel, 30),
    mapsUrl: optUrl(b.mapsUrl, 'Link per le indicazioni'),
    published: b.published !== false && b.published !== 'false',
    availability: oneOf(b.availability, AVAILABILITY, existing.availability || 'unverified'),
    preorders: oneOf(b.preorders, PREORDERS, existing.preorders || 'pending'),
    preorderInfo: str(b.preorderInfo, 400),
    stockLeft: optInt(b.stockLeft, 'Copie residue'),
    restockRequested: optInt(b.restockRequested, 'Copie richieste per il rifornimento'),
    preordersCount: optInt(b.preordersCount, 'Preordini raccolti'),
    internalNotes: str(b.internalNotes, 2000),
    updatedAt: now(),
  };
  if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) throw Object.assign(new Error('L’email del negozio non è valida'), { status: 422 });
  const sent = b.availabilityUpdatedAt ? str(b.availabilityUpdatedAt, 10) : '';
  if (sent && !isDate(sent)) throw Object.assign(new Error('Data dell’ultimo aggiornamento non valida'), { status: 422 });
  const changed = r.availability !== existing.availability || r.preorders !== existing.preorders || r.stockLeft !== existing.stockLeft;
  const manual = sent !== (existing.availabilityUpdatedAt || '');
  r.availabilityUpdatedAt = manual ? (sent || null) : changed ? today() : (existing.availabilityUpdatedAt || null);
  return r;
}

// Dati pubblici di un negozio: solo questi campi lasciano il server.
// "Preordini attivi" si mostra solo se il negozio ha confermato e la campagna preordini è attiva.
function publicRetailer(r, shop) {
  const preorders = shop.preorderCampaign && r.preorders === 'active';
  const verified = r.availability !== 'unverified';
  return {
    id: r.id, name: r.name, address: r.address, zip: r.zip, city: r.city, province: r.province,
    phone: r.phone || null, phoneHref: phoneHref(r.phone) || null, shopEmail: r.email || null,
    website: r.website || null, websiteLabel: r.website ? (r.websiteLabel || 'Sito del negozio') : null,
    mapsUrl: mapsUrlOf(r),
    availability: r.availability, availabilityLabel: AVAILABILITY[r.availability],
    availabilityUpdatedAt: verified ? (r.availabilityUpdatedAt || null) : null,
    preordersActive: preorders, preorderInfo: preorders ? (r.preorderInfo || null) : null,
  };
}
function publicShop(db) {
  const shop = shopOf(db.settings.shop);
  return {
    status: shop.status, statusLabel: GAME_STATUS[shop.status], preorderCampaign: shop.preorderCampaign, appLink: shop.appLink,
    restock: restockLabel(shop.restock), banner: shop.banner, contactEmail: shop.contactEmail || null,
  };
}
function publicRetailers(db) {
  const shop = shopOf(db.settings.shop);
  return [...(db.retailers || [])].filter((r) => r.published !== false).sort((a, z) => (a.order ?? 0) - (z.order ?? 0)).map((r) => publicRetailer(r, shop));
}

module.exports = {
  AVAILABILITY, PREORDERS, GAME_STATUS, RESTOCK_PARTS, SHOP_DEFAULTS,
  migrateShop, shopOf, shopSettingsFrom, retailerFrom, newRetailer, restockLabel, publicRetailers, publicShop, phoneHref,
};
