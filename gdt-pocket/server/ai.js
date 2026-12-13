'use strict';
// Ricerca nei manuali: prima ricerca per parole chiave nelle pagine indicizzate,
// poi (se è configurata una chiave API di Claude) risposta ragionata sui brani
// trovati, con ricerca online solo quando i manuali non bastano.

const MODEL = process.env.GDT_AI_MODEL || 'claude-opus-5-5';

const STOP = new Set(('il lo la i gli le un uno una di a da in con su per tra fra e ed o od ma se che chi cui non più come quando dove perché quale quali quanto ' +
  'del dello della dei degli delle al allo alla ai agli alle dal dallo dalla dai dagli dalle nel nello nella nei negli nelle sul sullo sulla sui sugli sulle ' +
  'è sono essere ha hanno ho posso può possono devo deve si mi ti ci vi ne cosa questo questa quello quella mio tuo suo nostro loro ' +
  'the a an of to in on for and or is are can do does how what when where which who with at by from it this that').split(/\s+/));

function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function terms(q) {
  return [...new Set(norm(q).split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w)))];
}

// Radice grezza per far combaciare singolare/plurale e coniugazioni semplici.
function stem(w) {
  return w.length > 5 ? w.slice(0, w.length - 2) : w.length > 3 ? w.slice(0, w.length - 1) : w;
}

function searchPages(manuals, query, limit = 8) {
  const qs = terms(query);
  if (!qs.length) return [];
  const stems = qs.map(stem);
  const hits = [];
  for (const m of manuals) {
    for (const p of m.pages || []) {
      if (!p.text) continue;
      const text = norm(p.text);
      let score = 0;
      let matched = 0;
      stems.forEach((s) => {
        const re = new RegExp('\\b' + s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
        const c = (text.match(re) || []).length;
        if (c) { matched++; score += 1 + Math.log(1 + c); }
      });
      if (!matched) continue;
      score *= matched / stems.length;
      const phrase = norm(query).trim();
      if (phrase.length > 6 && text.includes(phrase)) score += 3;
      hits.push({ manualId: m.id, manualTitle: m.title, kind: m.kind === 'text' ? 'text' : 'file', page: p.n, fileIndex: p.file || 0, filePage: p.filePage || p.n, score, text: p.text, snippet: snippet(p.text, stems) });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit);
}

function snippet(text, stems) {
  const n = norm(text);
  let pos = -1;
  for (const s of stems) { pos = n.indexOf(s); if (pos >= 0) break; }
  const start = Math.max(0, pos - 120);
  const out = text.slice(start, start + 320).replace(/\s+/g, ' ').trim();
  return (start > 0 ? '… ' : '') + out + (start + 320 < text.length ? ' …' : '');
}

let clientPromise = null;
function hasKey() {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
async function client() {
  if (!hasKey()) return null;
  if (!clientPromise) {
    clientPromise = import('@anthropic-ai/sdk')
      .then((mod) => new mod.default())
      .catch((e) => { console.error('[AI] SDK non installato: esegui "npm install" nella cartella gdt-pocket.', e.message); clientPromise = null; return null; });
  }
  return clientPromise;
}

async function aiStatus() {
  if (!hasKey()) return { enabled: false, reason: 'Nessuna chiave ANTHROPIC_API_KEY configurata sul server' };
  const c = await client();
  return c ? { enabled: true, model: MODEL } : { enabled: false, reason: 'Libreria @anthropic-ai/sdk non installata (esegui npm install)' };
}

const SYSTEM = `Sei l'assistente regole di "GDT Pocket", una companion app per giochi da tavolo.
Rispondi in italiano, in modo chiaro e conciso, alla domanda del giocatore sul gioco indicato.
Procedi così:
1. Cerca prima la risposta negli estratti dei manuali forniti. Se la trovi, rispondi basandoti su quelli e cita la fonte nel formato [Titolo manuale, p. N].
2. Solo se gli estratti non contengono la risposta (o non ci sono estratti), usa lo strumento di ricerca web per cercarla online (regolamenti ufficiali, FAQ dell'editore, forum come BoardGameGeek) e indica che la risposta viene da fonti online, citando i siti.
3. Se nemmeno online trovi una risposta affidabile, dillo chiaramente invece di inventare.
Inizia la risposta con una riga che sia esattamente "FONTE: MANUALE", "FONTE: WEB" oppure "FONTE: NESSUNA", poi vai a capo e scrivi la risposta.`;

async function ask({ game, manuals, question }) {
  const hits = searchPages(manuals, question, 8);
  const status = await aiStatus();
  if (!status.enabled) {
    return { mode: 'keyword', aiEnabled: false, reason: status.reason, hits: hits.map(stripText), answer: null, webResults: [], source: hits.length ? 'manual' : 'none' };
  }
  const c = await client();
  const excerpts = hits.length
    ? hits.map((h, i) => `<estratto n="${i + 1}" manuale="${h.manualTitle}" pagina="${h.page}">\n${h.text.slice(0, 6000)}\n</estratto>`).join('\n\n')
    : '(nessun estratto pertinente trovato nei manuali caricati)';
  const userText = `Gioco: ${game.name}${game.description ? ` — ${game.description}` : ''}\n\nEstratti dai manuali:\n${excerpts}\n\nDomanda: ${question}`;

  const messages = [{ role: 'user', content: userText }];
  let response;
  try {
    for (let i = 0; i < 4; i++) {
      response = await c.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        system: SYSTEM,
        output_config: { effort: 'medium' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 4 }],
        messages,
      });
      if (response.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: response.content });
    }
  } catch (e) {
    console.error('[AI] Errore:', e.status || '', e.message);
    return { mode: 'keyword', aiEnabled: true, error: aiErrorMessage(e), hits: hits.map(stripText), answer: null, webResults: [], source: hits.length ? 'manual' : 'none' };
  }

  if (response.stop_reason === 'refusal') {
    return { mode: 'ai', aiEnabled: true, hits: hits.map(stripText), answer: 'Non è stato possibile rispondere a questa domanda.', webResults: [], source: 'none' };
  }

  let text = '';
  const web = new Map();
  const blocks = messages.slice(1).flatMap((m) => m.content).concat(response.content);
  for (const b of response.content) if (b.type === 'text') text += b.text;
  for (const b of blocks) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content) if (r.type === 'web_search_result' && !web.has(r.url)) web.set(r.url, { title: r.title, url: r.url, age: r.page_age || null });
    }
    if (b.type === 'text' && Array.isArray(b.citations)) {
      for (const ci of b.citations) if (ci.url && web.has(ci.url)) web.get(ci.url).cited = true;
    }
  }
  let source = web.size ? 'web' : hits.length ? 'manual' : 'none';
  const m = text.match(/^\s*FONTE:\s*(MANUALE|WEB|NESSUNA)\s*\n?/i);
  if (m) {
    source = { MANUALE: 'manual', WEB: 'web', NESSUNA: 'none' }[m[1].toUpperCase()];
    text = text.slice(m[0].length);
  }
  const webResults = [...web.values()].sort((a, b) => (b.cited ? 1 : 0) - (a.cited ? 1 : 0)).slice(0, 8);
  return { mode: 'ai', aiEnabled: true, model: response.model, answer: text.trim(), source, hits: hits.map(stripText), webResults };
}

function aiErrorMessage(e) {
  if (e.status === 401) return 'Chiave API non valida';
  if (e.status === 429) return 'Troppe richieste: riprova tra poco';
  if (e.status >= 500) return 'Servizio AI momentaneamente non disponibile';
  return 'Errore del servizio AI';
}

function stripText({ text, ...h }) {
  return h;
}

// Trascrizione (OCR) di un'immagine di pagina tramite Claude, per manuali in JPG o PDF scansionati.
async function ocrImage(buffer, mediaType) {
  const c = await client();
  if (!c) return null;
  try {
    const r = await c.beta.messages.create({
      model: MODEL,
      max_tokens: 8000,
      output_config: { effort: 'low' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: buffer.toString('base64') } },
          { type: 'text', text: 'Trascrivi fedelmente tutto il testo di questa pagina di un regolamento di gioco, nell\'ordine di lettura. Rispondi solo con il testo trascritto, senza commenti. Se non c\'è testo rispondi con una riga vuota.' },
        ],
      }],
    });
    if (r.stop_reason === 'refusal') return null;
    return r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
  } catch (e) {
    console.error('[AI] OCR non riuscito:', e.status || '', e.message);
    return null;
  }
}

module.exports = { ask, searchPages, aiStatus, ocrImage, terms };
