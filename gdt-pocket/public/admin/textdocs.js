// GDT Pocket — manuali in formato testo.
// Estrae il testo da documenti .docx, .odt, .txt, .md, .html (tutto nel browser,
// senza librerie esterne) e lo divide in "pagine" per la ricerca e la lettura.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GDTText = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const TEXT_EXT = ['docx', 'odt', 'txt', 'md', 'markdown', 'html', 'htm', 'rtf', 'doc'];
  const extOf = (name) => (String(name).split('.').pop() || '').toLowerCase();
  const isTextDoc = (f) => TEXT_EXT.includes(extOf(f.name));

  // ---------- Divisione in pagine ----------
  // Paragrafi separati da una riga vuota; i titoli (righe che iniziano con #) aprono
  // preferibilmente una nuova pagina. Ogni pagina resta sotto ~target caratteri.
  function splitText(text, target = 2800) {
    const clean = String(text || '').replace(/\r\n?/g, '\n').replace(/ /g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!clean) return [];
    const paras = [];
    for (const p of clean.split(/\n\s*\n/)) {
      if (p.length <= target) { paras.push(p); continue; }
      // Paragrafo troppo lungo: spezza per frasi.
      let cur = '';
      for (const s of p.match(/[^.!?\n]+[.!?]*[\s]*|\n/g) || [p]) {
        if (cur.length + s.length > target && cur) { paras.push(cur.trim()); cur = ''; }
        cur += s;
        while (cur.length > target) { paras.push(cur.slice(0, target)); cur = cur.slice(target); }
      }
      if (cur.trim()) paras.push(cur.trim());
    }
    const pages = [];
    let cur = [];
    let len = 0;
    for (const p of paras) {
      const heading = /^#{1,3}\s/.test(p);
      if (cur.length && (len + p.length > target || (heading && len > target * 0.35))) {
        pages.push(cur.join('\n\n')); cur = []; len = 0;
      }
      cur.push(p); len += p.length + 2;
    }
    if (cur.length) pages.push(cur.join('\n\n'));
    return pages;
  }

  // ---------- ZIP (per docx e odt) ----------
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Il browser non supporta la lettura di questo formato: aggiornalo o copia e incolla il testo');
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function unzipEntry(buf, wanted) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('File non valido (non è un documento .docx/.odt)');
    const count = dv.getUint16(eocd + 10, true);
    let off = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(off, true) !== 0x02014b50) break;
      const method = dv.getUint16(off + 10, true);
      const csize = dv.getUint32(off + 20, true);
      const nlen = dv.getUint16(off + 28, true);
      const xlen = dv.getUint16(off + 30, true);
      const clen = dv.getUint16(off + 32, true);
      const local = dv.getUint32(off + 42, true);
      const name = dec.decode(u8.subarray(off + 46, off + 46 + nlen));
      if (name === wanted) {
        const lnlen = dv.getUint16(local + 26, true);
        const lxlen = dv.getUint16(local + 28, true);
        const data = u8.subarray(local + 30 + lnlen + lxlen, local + 30 + lnlen + lxlen + csize);
        const raw = method === 0 ? data : method === 8 ? await inflateRaw(data) : null;
        if (!raw) throw new Error('Compressione del documento non supportata');
        return dec.decode(raw);
      }
      off += 46 + nlen + xlen + clen;
    }
    return null;
  }
  const parseXml = (s) => {
    const d = new DOMParser().parseFromString(s, 'application/xml');
    if (d.getElementsByTagName('parsererror').length) throw new Error('Documento danneggiato');
    return d;
  };
  const kids = (el) => Array.from(el.childNodes).filter((c) => c.nodeType === 1);
  const tidy = (s) => s.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();

  // ---------- DOCX ----------
  function docxRunText(el) {
    let s = '';
    const walk = (n) => {
      for (const c of kids(n)) {
        const t = c.localName;
        if (t === 't') s += c.textContent;
        else if (t === 'tab') s += ' ';
        else if (t === 'br' || t === 'cr') s += '\n';
        else if (t === 'delText' || t === 'instrText' || t === 'pPr' || t === 'rPr') continue;
        else walk(c);
      }
    };
    walk(el);
    return tidy(s);
  }
  function docxPara(p) {
    const text = docxRunText(p);
    if (!text) return '';
    const pPr = kids(p).find((c) => c.localName === 'pPr');
    let style = '';
    let list = false;
    let outline = null;
    if (pPr) {
      for (const c of kids(pPr)) {
        if (c.localName === 'pStyle') style = (c.getAttribute('w:val') || '').toLowerCase();
        if (c.localName === 'numPr') list = true;
        if (c.localName === 'outlineLvl') outline = parseInt(c.getAttribute('w:val'), 10);
      }
    }
    let level = 0;
    const m = style.match(/(?:heading|titolo|berschrift|titre|t[ií]tulo)\s*(\d)/);
    if (m) level = Math.min(3, parseInt(m[1], 10) || 1);
    else if (style === 'title' || style === 'titolo') level = 1;
    else if (outline !== null && outline >= 0 && outline < 3) level = outline + 1;
    if (level && text.length < 200) return `${'#'.repeat(level)} ${text.replace(/\n/g, ' ')}`;
    if (list || /^(list|elenco)/.test(style)) return `- ${text}`;
    return text;
  }
  function docxBlocks(container, out) {
    for (const c of kids(container)) {
      if (c.localName === 'p') { const t = docxPara(c); if (t) out.push(t); }
      else if (c.localName === 'tbl') {
        for (const tr of kids(c).filter((x) => x.localName === 'tr')) {
          const cells = kids(tr).filter((x) => x.localName === 'tc').map((tc) => { const o = []; docxBlocks(tc, o); return o.join(' ').replace(/\s+/g, ' ').trim(); });
          if (cells.some(Boolean)) out.push(cells.join(' | '));
        }
      } else if (c.localName === 'sdt' || c.localName === 'sdtContent' || c.localName === 'customXml') docxBlocks(c, out);
    }
  }
  async function docxToText(buf) {
    const xml = await unzipEntry(buf, 'word/document.xml');
    if (!xml) throw new Error('Documento .docx non valido');
    const body = parseXml(xml).getElementsByTagNameNS('*', 'body')[0];
    const out = [];
    if (body) docxBlocks(body, out);
    // Le voci di elenco consecutive restano su righe vicine.
    return out.join('\n\n').replace(/(^- .*)\n\n(?=- )/gm, '$1\n').replace(/(^.* \| .*)\n\n(?=.* \| )/gm, '$1\n');
  }

  // ---------- ODT ----------
  function odtText(el) {
    let s = '';
    const walk = (n) => {
      for (const c of Array.from(n.childNodes)) {
        if (c.nodeType === 3) s += c.nodeValue;
        else if (c.nodeType === 1) {
          const t = c.localName;
          if (t === 's') s += ' '.repeat(parseInt(c.getAttribute('text:c'), 10) || 1);
          else if (t === 'tab') s += ' ';
          else if (t === 'line-break') s += '\n';
          else if (t === 'note' || t === 'annotation') continue;
          else walk(c);
        }
      }
    };
    walk(el);
    return tidy(s);
  }
  function odtBlocks(container, out, inList) {
    for (const c of kids(container)) {
      const t = c.localName;
      if (t === 'h') {
        const lvl = Math.min(3, parseInt(c.getAttribute('text:outline-level'), 10) || 1);
        const s = odtText(c); if (s) out.push(`${'#'.repeat(lvl)} ${s}`);
      } else if (t === 'p') {
        const s = odtText(c);
        const st = (c.getAttribute('text:style-name') || '').toLowerCase();
        if (s) out.push(/^(title|titolo)$/.test(st) && s.length < 200 ? `# ${s}` : inList ? `- ${s}` : s);
      }
      else if (t === 'list' || t === 'list-item') odtBlocks(c, out, true);
      else if (t === 'table') {
        for (const tr of c.getElementsByTagNameNS('*', 'table-row')) {
          const cells = kids(tr).filter((x) => x.localName === 'table-cell').map((tc) => odtText(tc).replace(/\s+/g, ' '));
          if (cells.some(Boolean)) out.push(cells.join(' | '));
        }
      } else if (t === 'section' || t === 'text' || t === 'body' || t === 'frame' || t === 'text-box') odtBlocks(c, out, inList);
    }
  }
  async function odtToText(buf) {
    const xml = await unzipEntry(buf, 'content.xml');
    if (!xml) throw new Error('Documento .odt non valido');
    const doc = parseXml(xml);
    const body = doc.getElementsByTagNameNS('*', 'text')[0] || doc.documentElement;
    const out = [];
    odtBlocks(body, out, false);
    return out.join('\n\n').replace(/(^- .*)\n\n(?=- )/gm, '$1\n').replace(/(^.* \| .*)\n\n(?=.* \| )/gm, '$1\n');
  }

  // ---------- HTML / TXT / RTF ----------
  function htmlToText(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,noscript,template,nav,footer').forEach((e) => e.remove());
    const out = [];
    const walk = (n) => {
      for (const c of kids(n)) {
        const t = c.localName;
        if (/^h[1-6]$/.test(t)) { const s = tidy(c.textContent); if (s) out.push(`${'#'.repeat(Math.min(3, Number(t[1])))} ${s}`); }
        else if (t === 'p' || t === 'pre' || t === 'blockquote') { const s = tidy(c.innerText !== undefined && c.innerText !== '' ? c.innerText : c.textContent); if (s) out.push(s); }
        else if (t === 'li') { const s = tidy(c.textContent); if (s) out.push(`- ${s}`); }
        else if (t === 'tr') { const cells = Array.from(c.children).map((x) => tidy(x.textContent)); if (cells.some(Boolean)) out.push(cells.join(' | ')); }
        else if (kids(c).length) walk(c);
        else { const s = tidy(c.textContent); if (s) out.push(s); }
      }
    };
    walk(doc.body);
    return out.join('\n\n').replace(/(^- .*)\n\n(?=- )/gm, '$1\n').replace(/(^.* \| .*)\n\n(?=.* \| )/gm, '$1\n');
  }
  function decodeText(buf) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''); }
    catch { return new TextDecoder('windows-1252').decode(buf); }
  }
  function rtfToText(rtf) {
    // Estrazione semplice: abbastanza per regolamenti scritti con WordPad/TextEdit.
    let s = rtf.replace(/\{\\\*[^{}]*(\{[^{}]*\}[^{}]*)*\}/g, '')
      .replace(/\{\\(fonttbl|colortbl|stylesheet|info)[\s\S]*?\}\s*(?=[\\{])/g, '')
      .replace(/\\par[d]?\b ?/g, '\n').replace(/\\line\b ?/g, '\n').replace(/\\tab\b ?/g, ' ')
      .replace(/\\'([0-9a-f]{2})/gi, (_, h) => new TextDecoder('windows-1252').decode(new Uint8Array([parseInt(h, 16)])))
      .replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode((Number(n) + 65536) % 65536))
      .replace(/\\[a-z]+-?\d* ?/gi, '').replace(/\\([{}\\])/g, '$1').replace(/[{}]/g, '');
    return s.split('\n').map((l) => l.trim()).join('\n').replace(/\n{2,}/g, '\n\n').replace(/([^\n])\n([^\n])/g, '$1\n\n$2');
  }

  async function fileToText(file) {
    const ext = extOf(file.name);
    if (ext === 'doc') throw new Error(`“${file.name}” è nel vecchio formato .doc: aprilo con Word e salvalo come .docx, oppure copia e incolla il testo`);
    const buf = await file.arrayBuffer();
    if (ext === 'docx') return docxToText(buf);
    if (ext === 'odt') return odtToText(buf);
    const txt = decodeText(new Uint8Array(buf));
    if (ext === 'html' || ext === 'htm') return htmlToText(txt);
    if (ext === 'rtf') return rtfToText(txt);
    return txt;
  }

  return { TEXT_EXT, isTextDoc, splitText, fileToText, htmlToText };
});
