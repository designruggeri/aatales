// GDT Pocket — "inquadratura" del tavolo per smartphone.
// Sul telefono lo strumento in uso (un mazzo, un dado, tutti i dadi) occupa lo schermo,
// come se fosse sul tavolo davanti a te. Le cose secondarie (carte pescate, scarti,
// lanci precedenti) stanno "di fianco": la vista scorre lateralmente per mostrarle.
(function () {
  const { esc, icon, toast, confirmBox, modal, fmtTime, lightbox } = window.GDT;
  const RATIO = { portrait: 5 / 7, landscape: 7 / 5, square: 1 };
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rand = (a, b) => a + Math.random() * (b - a);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* privato */ } },
  };

  window.GDTStage = function createStage(ctx) {
    const { game, cards, deckDefs, diceDefs } = ctx;
    const mq = window.matchMedia('(max-width: 767px)');
    const el = document.createElement('div');
    el.className = 'stage';
    el.hidden = true;
    document.body.appendChild(el);

    let tool = store.get(`gdt.tool.${game.id}`) || '';
    let listView = store.get('gdt.listView') === '1';
    const spotOf = {}; // tool -> indice della "posizione" della vista
    const focus = {}; // mazzo -> uid della carta in primo piano
    const carouselIdx = {}; // carosello -> indice visibile
    const rot = {}; // carta -> rotazione in gradi (solo su questo dispositivo)
    let busy = false;
    let dirty = false;
    let revealing = null;
    let landed = new Set();
    let active = false;

    // Precarica le facce dei dadi: durante il rotolamento cambiano molto in fretta.
    for (const d of game.dice) for (const f of d.faces) if (f.image) { const i = new Image(); i.src = f.image; }

    const st = () => ctx.st();
    // «Pesca a faccia in su» (dal CMS): la carta pescata non si gira, si ingrandisce;
    // toccandola si gira sul retro (con conferma) e si rigira.
    const isFaceUp = (deckId) => !!(deckDefs[deckId] || {}).faceUp;
    // L'inquadratura del tavolo vale su ogni dispositivo: sugli schermi piccoli una
    // posizione alla volta (si scorre), su tablet e computer tutte insieme.
    const isOn = () => !listView && ctx.tab() === 'table';

    // ---------- Strumenti disponibili ----------
    function tools() {
      const list = [];
      for (const key of ctx.deckKeys()) {
        const s = st().decks[key];
        const d = deckDefs[s.deckId];
        list.push({ id: `deck:${key}`, kind: 'deck', key, name: d.name + (s.ownerName ? ` · ${s.ownerName}` : ''), deck: d, s });
      }
      const dice = ctx.usableDice();
      for (const d of dice) list.push({ id: `die:${d.id}`, kind: 'die', dieId: d.id, name: d.name, die: d });
      if (dice.length > 1) list.push({ id: 'alldice', kind: 'alldice', name: 'Tutti i dadi' });
      return list;
    }
    function currentTool(list) {
      let t = list.find((x) => x.id === tool);
      if (!t) { t = list[0]; tool = t ? t.id : ''; }
      return t;
    }
    const spotsFor = (t) => (t.kind === 'deck' ? ['hand', 'main', 'discard'] : t.kind === 'die' ? ['main', 'rolls'] : ['main']);
    const spotIndex = (t) => {
      const spots = spotsFor(t);
      if (spotOf[t.id] == null || spotOf[t.id] >= spots.length) spotOf[t.id] = spots.indexOf('main');
      return spotOf[t.id];
    };

    // ---------- Pezzi grafici ----------
    function back(deckId, cls = '') {
      const d = deckDefs[deckId];
      return d && d.back ? `<img class="st-img ${cls}" src="${esc(d.back)}" alt="Retro della carta" draggable="false">` : `<div class="st-img st-back-default ${cls}"></div>`;
    }
    function face(cardId, cls = '') {
      const c = cards[cardId];
      if (c && !c.image) return `<div class="st-img st-word word-face ${cls}"><span>${esc(c.name)}</span></div>`;
      return c ? `<img class="st-img ${cls}" src="${esc(c.image)}" alt="${esc(c.name)}" draggable="false">` : `<div class="st-img st-back-default ${cls}"></div>`;
    }
    // Retro della singola carta (se caricato), altrimenti quello del mazzo.
    function backOf(cardId, deckId, cls = '') {
      const c = cards[cardId];
      return c && c.backImage ? `<img class="st-img ${cls}" src="${esc(c.backImage)}" alt="Retro di ${esc(c.name)}" draggable="false">` : back(deckId, cls);
    }
    const side = (c, deckId) => (c.flipped ? backOf(c.cardId, deckId) : face(c.cardId));
    const canFlip = (c, deckId) => isFaceUp(deckId) || !!(cards[c.cardId] && cards[c.cardId].backImage);
    function focusCard(t) {
      const uid = focus[t.key];
      const c = uid && t.s.drawn.find((x) => x.uid === uid && !x.hidden);
      if (!c) delete focus[t.key];
      return c || null;
    }
    function dieFace(d, faceId) {
      const f = faceId && d.faces.find((x) => x.id === faceId);
      if (!f) return '<span class="st-q">?</span>';
      return f.image ? `<img src="${esc(f.image)}" alt="${esc(f.label)}" draggable="false">` : `<span class="st-num ${String(f.label).length > 2 ? 'long' : ''}">${esc(f.label)}</span>`;
    }
    function dieEl(d, extra = '') {
      const r = st().dice[d.id];
      return `<button class="st-die ${landed.has(d.id) ? 'landed' : ''} ${d.faces.some((f) => f.image) ? 'img' : ''}" data-st="roll" data-die="${esc(d.id)}" style="${d.color ? `--dc:${esc(d.color)}` : ''}" aria-label="Lancia ${esc(d.name)}" ${extra}>${dieFace(d, r && r.faceId)}</button>`;
    }

    // ---------- Contenuto delle posizioni ----------
    function deckMain(t) {
      const s = t.s;
      const faceUp = isFaceUp(s.deckId);
      const f = focusCard(t);
      const can = s.usable;
      const hint = f
        ? `<b>${esc(cards[f.cardId] ? cards[f.cardId].name : 'Carta')}${f.flipped ? ' · retro' : ''}</b><span>${faceUp ? (f.flipped ? 'Tocca la carta per rigirarla' : 'Tocca la carta per girarla sul retro') : 'Tocca la carta per scartarla'}</span>`
        : !can ? `<span>${icon('ban')} Non puoi usare questo mazzo</span>`
          : s.drawCount ? '<span>Tocca il mazzo per pescare</span>'
            : `<span>Il mazzo è finito</span>`;
      return `<div class="st-area">
          <div class="st-stack ${f ? 'has-focus' : ''}" ${f ? `data-rk="u:${esc(f.uid)}"` : ''}>
            ${s.drawCount
    ? `<div class="st-pile ${s.drawCount > 1 ? 'many' : ''} ${s.drawCount > 6 ? 'lots' : ''}" ${can ? 'data-st="draw"' : ''} role="button" aria-label="Pesca una carta">${back(s.deckId)}<span class="st-cnt">${s.drawCount}</span></div>`
    : `<div class="st-slot">${icon('cards')}<span>Mazzo vuoto</span>${can && s.discard.length ? `<button class="btn sm primary" data-st="reshuffle">${icon('recycle')} Rimescola gli scarti</button>` : ''}</div>`}
            ${f ? `<div class="st-focus" ${can ? `data-st="${faceUp ? 'flipFocus' : 'discardFocus'}"` : ''} role="button" aria-label="${faceUp ? 'Gira la carta' : 'Scarta la carta'}" style="${revealing === t.key ? 'visibility:hidden' : ''}">${side(f, s.deckId)}</div>` : ''}
          </div>
        </div>
        <div class="st-hint">${hint}</div>
        <div class="st-cardacts">${f && can ? `${faceUp ? `<button class="btn sm primary" data-st="discardFocus">${icon('trash')} Scarta</button>` : ''}${!faceUp && canFlip(f, s.deckId) ? `<button class="btn sm" data-st="flipFocus">${icon('recycle')} ${f.flipped ? 'Rigira' : 'Gira'}</button>` : ''}<button class="btn sm" data-st="keep">${icon('chevronLeft')} ${faceUp ? 'In mano' : 'Tieni in mano'}</button><button class="btn sm" data-st="toTop">${icon('toTop')} Rimetti</button><button class="btn sm icon" data-st="rotate" aria-label="Ruota la carta" title="Ruota la carta">${icon('rotateCw')}</button><button class="btn sm icon" data-st="zoom" aria-label="Ingrandisci">${icon('search')}</button>` : f ? `<button class="btn sm icon" data-st="rotate" aria-label="Ruota la carta">${icon('rotateCw')}</button>` : ''}</div>`;
    }
    function carousel(name, items, emptyHtml) {
      if (!items.length) return `<div class="st-area"><div class="st-slot">${emptyHtml}</div></div>`;
      return `<div class="st-area"><div class="st-snap" data-snap="${esc(name)}">${items.join('')}</div></div>`;
    }
    function deckDiscard(t) {
      const list = t.s.discard.slice().reverse();
      return `${carousel(`disc:${t.key}`, list.map((id, i) => `<div class="st-snapitem"><div class="st-card" data-st="zoomDisc" data-i="${i}" data-rk="c:${esc(id)}">${face(id)}</div></div>`), `${icon('trash')}<span>Nessuna carta scartata</span>`)}
        <div class="st-hint" data-snaphint="disc:${esc(t.key)}">${list.length ? '' : '<span>Le carte scartate finiscono qui</span>'}</div>
        <div class="st-cardacts">${list.length ? `<button class="btn sm icon" data-st="rotateShown" data-snapname="disc:${esc(t.key)}" aria-label="Ruota la carta" title="Ruota la carta">${icon('rotateCw')}</button>` : ''}${t.s.usable && list.length ? `<button class="btn sm" data-st="reshuffle">${icon('recycle')} Rimescola nel mazzo</button>` : ''}</div>`;
    }
    function deckHand(t) {
      const list = t.s.drawn.slice().reverse();
      return `${carousel(`hand:${t.key}`, list.map((c) => `<div class="st-snapitem"><div class="st-card ${c.hidden ? 'hidden' : ''}" data-rk="u:${esc(c.uid)}" ${c.hidden ? '' : `data-st="focusCard" data-uid="${esc(c.uid)}"`}>${c.hidden ? back(t.s.deckId) : side(c, t.s.deckId)}</div>
          <div class="st-by">${esc(c.by)} · ${fmtTime(c.at).slice(0, 5)}${focus[t.key] === c.uid ? ` · <b>in primo piano</b>` : ''}</div></div>`), `${icon('cards')}<span>Nessuna carta pescata</span>`)}
        <div class="st-hint" data-snaphint="hand:${esc(t.key)}">${list.length ? '' : '<span>Le carte che tieni in mano restano qui</span>'}</div>
        <div class="st-cardacts">${list.length ? `<button class="btn sm icon" data-st="rotateShown" data-snapname="hand:${esc(t.key)}" aria-label="Ruota la carta" title="Ruota la carta">${icon('rotateCw')}</button>` : ''}${t.s.usable && list.some((c) => !c.hidden) ? `<button class="btn sm" data-st="discardShown">${icon('trash')} Scarta questa</button><button class="btn sm" data-st="discardAll">${icon('trash')} Scarta tutte</button>` : ''}</div>`;
    }
    function dieMain(t) {
      const d = t.die;
      const r = st().dice[d.id];
      const f = r && d.faces.find((x) => x.id === r.faceId);
      return `<div class="st-area st-diearea">${dieEl(d)}</div>
        <div class="st-hint st-result">${f ? `<b class="${landed.has(d.id) ? 'pop' : ''}">${esc(f.label)}</b><span>${esc(r.by)} · ${fmtTime(r.at).slice(0, 5)} · tocca per rilanciare</span>` : '<span>Tocca il dado per lanciarlo</span>'}</div>
        <div class="st-cardacts"></div>`;
    }
    function rollsOf(dieId) {
      const out = [];
      for (const e of st().history) {
        if (e.type !== 'roll' || !e.results) continue;
        for (const r of e.results) if (r.dieId === dieId) out.push({ faceId: r.faceId, label: r.label, by: e.actor, at: e.at });
      }
      return out.reverse();
    }
    function dieRolls(t) {
      const d = t.die;
      const list = rollsOf(d.id);
      if (!list.length) return `<div class="st-area"><div class="st-slot">${icon('history')}<span>Nessun lancio ancora</span></div></div><div class="st-hint"></div><div class="st-cardacts"></div>`;
      // Quante volte è uscita ogni faccia
      const counts = {};
      list.forEach((r) => { counts[r.faceId] = (counts[r.faceId] || 0) + 1; });
      return `<div class="st-area st-scroll"><div class="st-rolls">
          <div class="st-tally">${d.faces.map((f) => `<div><span class="st-mini" style="${d.color ? `--dc:${esc(d.color)}` : ''}">${dieFace(d, f.id)}</span><b>${counts[f.id] || 0}</b></div>`).join('')}</div>
          <ol>${list.slice(0, 200).map((r, i) => `<li><span class="st-mini" style="${d.color ? `--dc:${esc(d.color)}` : ''}">${dieFace(d, r.faceId)}</span><span class="grow"><b>${esc(r.label)}</b><small>${esc(r.by || '')}</small></span><span class="mono small">${i === 0 ? 'ultimo · ' : ''}${fmtTime(r.at).slice(0, 5)}</span></li>`).join('')}</ol>
        </div></div><div class="st-hint"><span>${list.length} ${list.length === 1 ? 'lancio' : 'lanci'}</span></div><div class="st-cardacts"></div>`;
    }
    function allDice() {
      const dice = ctx.usableDice();
      const n = dice.length;
      const cols = n <= 2 ? n : n <= 4 ? 2 : 3;
      const rows = Math.ceil(n / cols);
      let total = 0;
      let numeric = true;
      let any = false;
      for (const d of dice) {
        const r = st().dice[d.id];
        const f = r && d.faces.find((x) => x.id === r.faceId);
        if (!f) { numeric = false; continue; }
        any = true;
        if (/^-?\d+$/.test(String(f.label).trim())) total += Number(f.label); else numeric = false;
      }
      return `<div class="st-area st-diearea st-alldice" data-st="rollAll" style="--cols:${cols};--rows:${rows}">
          ${dice.map((d) => { const r = st().dice[d.id]; const f = r && d.faces.find((x) => x.id === r.faceId); return `<div class="st-dcell">${dieEl(d, 'data-group="1"')}<small>${esc(d.name)}${f ? ` · <b>${esc(f.label)}</b>` : ''}</small></div>`; }).join('')}
        </div>
        <div class="st-hint st-result">${any && numeric ? `<b class="${landed.size ? 'pop' : ''}">Totale ${total}</b>` : ''}<span>Tocca per lanciare tutti i dadi insieme</span></div>
        <div class="st-cardacts"></div>`;
    }

    // ---------- Barra inferiore ----------
    // Titolo della posizione: si vede solo quando le posizioni sono affiancate.
    function spotLabel(t, sp) {
      const s = t.s;
      const txt = { hand: s && `In mano <b>${s.drawn.length}</b>`, main: t.kind === 'deck' ? `Mazzo <b>${s.drawCount}</b>` : t.kind === 'die' ? 'Dado' : '', discard: s && `Scarti <b>${s.discard.length}</b>`, rolls: 'Lanci precedenti' }[sp];
      const menu = sp === 'main' && t.kind === 'deck' && s.usable ? `<button class="st-ic st-labelmenu" data-st="deckMenu" aria-label="Altre azioni del mazzo" title="Altre azioni del mazzo">${icon('sliders')}</button>` : '';
      return txt ? `<div class="st-spotlabel">${txt}${menu}</div>` : '';
    }
    function bar(t) {
      if (t.kind === 'deck') {
        const s = t.s;
        const i = spotIndex(t);
        return `<div class="st-seg" role="tablist">
            <button data-spot="0" class="${i === 0 ? 'on' : ''}">${icon('chevronLeft')} In mano <b>${s.drawn.length}</b></button>
            <button data-spot="1" class="${i === 1 ? 'on' : ''}">Mazzo <b>${s.drawCount}</b></button>
            <button data-spot="2" class="${i === 2 ? 'on' : ''}">Scarti <b>${s.discard.length}</b> ${icon('chevronRight')}</button>
          </div>
          ${s.usable ? `<button class="st-ic" data-st="deckMenu" aria-label="Altre azioni del mazzo">${icon('sliders')}</button>` : ''}`;
      }
      if (t.kind === 'die') {
        const i = spotIndex(t);
        return `<div class="st-seg">
            <button data-spot="0" class="${i === 0 ? 'on' : ''}">${icon('dice')} Dado</button>
            <button data-spot="1" class="${i === 1 ? 'on' : ''}">Lanci precedenti <b>${rollsOf(t.dieId).length}</b> ${icon('chevronRight')}</button>
          </div>`;
      }
      return `<div class="st-seg"><button class="on" data-st="rollAll">${icon('dice')} Lancia tutti</button></div>`;
    }

    // ---------- Disegno ----------
    function head() {
      const s = st();
      const cur = s.rules.turns && s.turn.order.length ? s.turn.current : null;
      const mine = ctx.isRoom() && cur && cur.kind === 'team' && cur.id === ctx.me().teamId;
      const canPass = cur && (!ctx.isRoom() || ctx.me().isHost || mine);
      const sub = cur ? `Round ${s.turn.round} · tocca a <b>${esc(cur.name)}</b>` : ctx.isRoom() ? `Stanza ${esc(s.code)} · ${esc(ctx.me().name || '')}` : 'Partita su questo dispositivo';
      return `<div class="st-head ${mine ? 'mine' : ''}">
          <a class="st-ic" href="#/" aria-label="Torna ai giochi">${icon('chevronLeft')}</a>
          <div class="st-title"><b>${esc(game.name)}</b><span>${mine ? `${icon('bell')} È il tuo turno!` : sub}</span></div>
          ${canPass ? `<button class="st-pass" data-st="nextTurn">${mine ? 'Fine turno' : 'Passa'} ${icon('skip')}</button>` : ''}
          <button class="st-ic" data-st="menu" aria-label="Menu della partita">${icon('sliders')}</button>
        </div>`;
    }
    function render(force) {
      sync();
      if (!active) return;
      if (busy && !force) { dirty = true; return; }
      dirty = false;
      const list = tools();
      const t = currentTool(list);
      el.style.setProperty('--bn', `${ctx.bottom.offsetHeight || 60}px`);
      if (!t) {
        el.innerHTML = `${head()}<div class="st-view"><div class="st-none">${icon('compass')}<b>Nessuno strumento sul tavolo</b><span>Questo gioco non ha mazzi o dadi che puoi usare. Trovi punteggi, regole e cronologia nei pulsanti qui sotto.</span><button class="btn" data-st="listView">Vista elenco</button></div></div>`;
        return;
      }
      const spots = spotsFor(t);
      const idx = spotIndex(t);
      const ratio = t.kind === 'deck' ? (ctx.deckAr ? ctx.deckAr(t.s.deckId) : RATIO[t.deck.ratio] || RATIO.portrait) : 1;
      const content = { hand: deckHand, main: t.kind === 'deck' ? deckMain : t.kind === 'die' ? dieMain : allDice, discard: deckDiscard, rolls: dieRolls };
      const chips = list.length > 1 ? `<div class="st-tools" role="tablist">${list.map((x) => `<button class="st-chip ${x.id === t.id ? 'on' : ''}" data-tool="${esc(x.id)}">
          ${x.kind === 'deck' ? `<span class="st-chipthumb r-${esc(x.deck.ratio || 'portrait')}">${back(x.s.deckId)}</span>` : `<span class="st-chipic">${icon('dice')}</span>`}
          <span class="st-chipname">${esc(x.name)}</span>${x.kind === 'deck' ? `<span class="st-chipcnt">${x.s.drawCount}</span>` : ''}</button>`).join('')}</div>` : '';
      const scrollTools = el.querySelector('.st-tools') ? el.querySelector('.st-tools').scrollLeft : 0;
      el.innerHTML = `${head()}${chips}
        <div class="st-view" style="--ar:${ratio}">
          <div class="st-track n${spots.length} ${spots.length === 1 ? 'single' : ''}" style="--i:${idx};--n:${spots.length}">
            ${spots.map((sp, i) => `<section class="st-spot st-${sp} ${i === idx ? 'on' : ''}" data-spotidx="${i}">${spotLabel(t, sp)}${content[sp](t)}</section>`).join('')}
          </div>
        </div>
        <div class="st-bar st-bar-${t.kind}">${bar(t)}</div>`;
      const tl = el.querySelector('.st-tools');
      if (tl) {
        tl.scrollLeft = scrollTools;
        const on = tl.querySelector('.on');
        if (on && (on.offsetLeft < tl.scrollLeft || on.offsetLeft + on.offsetWidth > tl.scrollLeft + tl.clientWidth)) tl.scrollLeft = on.offsetLeft - 16;
      }
      el.querySelectorAll('[data-snap]').forEach(setupCarousel);
      layoutRotations();
    }

    // ---------- Rotazione delle carte ----------
    // Una carta girata di 90° occupa lo spazio "di traverso": il riquadro diventa orizzontale
    // (o verticale) e l'immagine, ruotata, lo riempie restando intera.
    function layoutRot(box) {
      const deg = rot[box.dataset.rk] || 0;
      const img = box.classList.contains('st-stack') ? box.querySelector('.st-focus .st-img') : box.querySelector('.st-img');
      if (!img) return;
      const side = Math.abs(deg / 90) % 2 === 1;
      box.classList.toggle('turned', side);
      if (!side) {
        box.style.width = ''; box.style.height = ''; box.style.aspectRatio = '';
        img.style.width = ''; img.style.height = '';
        img.style.transform = deg ? `translate(-50%, -50%) rotate(${deg}deg)` : '';
        return;
      }
      const ar = parseFloat(getComputedStyle(box).getPropertyValue('--ar')) || 5 / 7;
      const area = box.parentElement;
      const stack = box.classList.contains('st-stack');
      const aw = area.clientWidth * (stack ? 0.86 : 0.84);
      const ah = area.clientHeight * (stack ? 0.94 : 1) - (stack ? 0 : 36);
      // Riquadro girato: larghezza W, altezza H = W * ar
      const W = Math.min(aw, ah / ar);
      const H = W * ar;
      box.style.width = `${W}px`; box.style.height = `${H}px`; box.style.aspectRatio = 'auto';
      img.style.width = `${H}px`; img.style.height = `${W}px`;
      img.style.transform = `translate(-50%, -50%) rotate(${deg}deg)`;
    }
    function layoutRotations() { el.querySelectorAll('[data-rk]').forEach(layoutRot); }
    function rotate(key) {
      if (!key) return;
      rot[key] = (rot[key] || 0) + 90;
      // La stessa carta può comparire in primo piano e tra quelle in mano: si girano insieme.
      el.querySelectorAll(`[data-rk="${CSS.escape(key)}"]`).forEach(layoutRot);
      if (navigator.vibrate) navigator.vibrate(8);
    }

    function setupCarousel(sc) {
      const name = sc.dataset.snap;
      const n = sc.children.length;
      const hint = el.querySelector(`[data-snaphint="${CSS.escape(name)}"]`);
      const label = (i) => {
        if (!hint) return;
        const disc = name.startsWith('disc:');
        hint.innerHTML = `<b>${disc ? `Scarto ${i + 1} di ${n}` : `Carta ${i + 1} di ${n}`}</b><span>${i === 0 ? (disc ? "l'ultima scartata · " : "l'ultima pescata · ") : ''}${n > 1 ? 'scorri per sfogliare' : ''}</span>`;
      };
      const start = Math.min(n - 1, carouselIdx[name] || 0);
      requestAnimationFrame(() => { sc.scrollLeft = start * sc.clientWidth; });
      label(start);
      let tm = null;
      sc.addEventListener('scroll', () => {
        clearTimeout(tm);
        tm = setTimeout(() => {
          const i = Math.max(0, Math.min(n - 1, Math.round(sc.scrollLeft / sc.clientWidth)));
          carouselIdx[name] = i;
          label(i);
        }, 60);
      }, { passive: true });
    }

    function setSpot(t, i) {
      const spots = spotsFor(t);
      i = Math.max(0, Math.min(spots.length - 1, i));
      if (spotOf[t.id] === i) return;
      spotOf[t.id] = i;
      const track = el.querySelector('.st-track');
      if (track) track.style.setProperty('--i', i);
      el.querySelectorAll('.st-spot').forEach((s) => s.classList.toggle('on', Number(s.dataset.spotidx) === i));
      el.querySelectorAll('.st-seg [data-spot]').forEach((b) => b.classList.toggle('on', Number(b.dataset.spot) === i));
    }

    // ---------- Animazioni ----------
    function loadImg(src) {
      return new Promise((res) => { if (!src) return res(); const i = new Image(); i.onload = i.onerror = () => res(); i.src = src; setTimeout(res, 900); });
    }
    async function drawCard(t) {
      if (busy) return;
      const faceUp = isFaceUp(t.s.deckId);
      if (focusCard(t)) {
        if (!faceUp) return discardFocus(t);
        delete focus[t.key]; // a faccia in su la carta precedente resta in mano
      }
      busy = true;
      const pile = el.querySelector('.st-pile');
      const from = pile && pile.getBoundingClientRect();
      if (pile && !reduced()) pile.animate([{ transform: 'none' }, { transform: 'translateY(-10px) rotate(-1.5deg)' }, { transform: 'none' }], { duration: 260 });
      const res = await ctx.act({ type: 'draw', deck: t.key, count: 1 });
      const s = st().decks[t.key];
      const got = res && s && s.drawn[s.drawn.length - 1];
      if (!got || got.hidden) { busy = false; render(); return; }
      focus[t.key] = got.uid;
      spotOf[t.id] = 1;
      await loadImg(cards[got.cardId] && cards[got.cardId].image);
      revealing = t.key;
      render(true);
      const target = el.querySelector('.st-focus');
      if (target && from && !reduced()) {
        const to = target.getBoundingClientRect();
        const fly = document.createElement('div');
        fly.className = 'st-fly';
        Object.assign(fly.style, { left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px` });
        fly.innerHTML = faceUp ? `<div class="st-flip">${face(got.cardId)}</div>` : `<div class="st-flip"><div class="st-fb">${back(s.deckId)}</div><div class="st-ff">${face(got.cardId)}</div></div>`;
        document.body.appendChild(fly);
        const dx = from.left - to.left;
        const dy = from.top - to.top;
        const sx = from.width / to.width;
        const sy = from.height / to.height;
        const a1 = fly.animate([
          { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
          { transform: `translate(${dx * 0.4}px, ${dy * 0.4 - 46}px) scale(${(sx + 1) / 2 * 1.06})`, offset: 0.45 },
          { transform: 'translate(0, -6px) scale(1.03)', offset: 0.8 },
          { transform: 'none' },
        ], { duration: 680, easing: 'cubic-bezier(.2,.75,.25,1)' });
        const a2 = faceUp
          ? fly.animate([{ opacity: 0.6 }, { opacity: 1, offset: 0.3 }, { opacity: 1 }], { duration: 680 })
          : fly.firstElementChild.animate([{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(0deg)', offset: 0.15 }, { transform: 'rotateY(180deg)' }], { duration: 680, easing: 'ease-in-out', fill: 'forwards' });
        await Promise.all([a1.finished, a2.finished]).catch(() => {});
        target.style.visibility = '';
        fly.remove();
      } else if (target) target.style.visibility = '';
      revealing = null;
      busy = false;
      if (navigator.vibrate) navigator.vibrate(15);
      if (dirty) render();
    }
    async function animateOut(sel, kf, ms) {
      const n = el.querySelector(sel);
      if (!n || reduced()) return;
      await n.animate(kf, { duration: ms, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' }).finished.catch(() => {});
    }
    async function discardFocus(t) {
      const f = focusCard(t);
      if (!f || busy) return;
      busy = true;
      await animateOut('.st-focus', [{ transform: 'none', opacity: 1 }, { transform: 'translate(70vw, -4vh) rotate(24deg) scale(.55)', opacity: 0.2 }], 380);
      const r = await ctx.act({ type: 'discard', deck: t.key, uid: f.uid });
      if (r) delete focus[t.key];
      busy = false;
      render();
      bump(2);
    }
    async function flipFocus(t) {
      const f = focusCard(t);
      if (!f || busy) return;
      if (!f.flipped && !(await confirmBox('Girare la carta per vederne il retro?', 'Gira', false))) return;
      busy = true;
      await animateOut('.st-focus', [{ transform: 'none' }, { transform: 'scaleX(0)' }], 170);
      const r = await ctx.act({ type: 'flipCard', deck: t.key, uid: f.uid, flipped: !f.flipped });
      busy = false;
      render(true);
      const n = el.querySelector('.st-focus');
      if (n && !reduced()) n.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: 190, easing: 'ease-out' });
      if (r && navigator.vibrate) navigator.vibrate(10);
    }
    async function keepFocus(t) {
      const f = focusCard(t);
      if (!f || busy) return;
      busy = true;
      await animateOut('.st-focus', [{ transform: 'none', opacity: 1 }, { transform: 'translate(-70vw, 4vh) rotate(-18deg) scale(.55)', opacity: 0.2 }], 380);
      delete focus[t.key];
      carouselIdx[`hand:${t.key}`] = 0;
      busy = false;
      render();
      bump(0);
    }
    async function topFocus(t) {
      const f = focusCard(t);
      if (!f || busy) return;
      busy = true;
      await animateOut('.st-focus', [{ transform: 'none', opacity: 1 }, { transform: 'translate(-3%, -3%) scale(.92)', opacity: 0 }], 300);
      const r = await ctx.act({ type: 'returnToDeck', deck: t.key, uid: f.uid, position: 'top' });
      if (r) delete focus[t.key];
      busy = false;
      render();
    }
    function bump(spot) {
      const b = el.querySelector(`.st-seg [data-spot="${spot}"] b`);
      if (b && !reduced()) b.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.6)' }, { transform: 'scale(1)' }], { duration: 420 });
    }

    // Il dado rotola nello spazio visibile, rimbalzando, e torna al centro con la faccia uscita.
    async function rollDice(ids) {
      if (busy) return;
      if (!ctx.canRoll()) { toast('In questa stanza solo il master può lanciare i dadi', 'err'); return; }
      busy = true;
      landed = new Set();
      const view = el.querySelector('.st-view').getBoundingClientRect();
      const els = ids.map((id) => el.querySelector(`.st-die[data-die="${CSS.escape(id)}"]`)).filter(Boolean);
      el.querySelectorAll('.st-result, .st-dcell small').forEach((x) => x.classList.add('fading'));
      const cyclers = els.map((d) => {
        const die = diceDefs[d.dataset.die];
        return setInterval(() => { if (die.faces.length) d.innerHTML = dieFace(die, die.faces[Math.floor(Math.random() * die.faces.length)].id); }, 85);
      });
      const anims = reduced() ? [] : els.map((d) => {
        const r = d.getBoundingClientRect();
        const pad = 6;
        const minX = view.left - r.left + pad;
        const maxX = view.right - r.right - pad;
        const minY = view.top - r.top + pad;
        const maxY = view.bottom - r.bottom - pad;
        const kf = [{ transform: 'translate(0,0) rotate(0deg) scale(1)', offset: 0 }];
        const hops = 4;
        let rot = 0;
        for (let i = 1; i <= hops; i++) {
          // Rimbalzi alternati verso bordi opposti, sempre dentro lo schermo.
          const x = i % 2 ? rand(minX, minX * 0.3) : rand(maxX * 0.3, maxX);
          const y = rand(minY, maxY);
          rot += (Math.random() < 0.5 ? -1 : 1) * rand(160, 300);
          kf.push({ transform: `translate(${x}px, ${y}px) rotate(${rot}deg) scale(${rand(0.72, 0.9).toFixed(2)})`, offset: i / (hops + 2) });
        }
        const endRot = Math.round(rot / 360) * 360;
        kf.push({ transform: `translate(0,0) rotate(${endRot + rand(-10, 10)}deg) scale(1.1)`, offset: (hops + 1) / (hops + 2) });
        kf.push({ transform: `translate(0,0) rotate(${endRot}deg) scale(1)`, offset: 1 });
        return d.animate(kf, { duration: rand(1150, 1400), easing: 'cubic-bezier(.3,.55,.35,1)' });
      });
      const [res] = await Promise.all([ctx.act({ type: 'roll', dice: ids }), wait(reduced() ? 300 : 0), ...anims.map((a) => a.finished.catch(() => {}))]);
      cyclers.forEach(clearInterval);
      if (res) landed = new Set(ids);
      busy = false;
      render();
      if (res && navigator.vibrate) navigator.vibrate([30, 40, 30]);
      setTimeout(() => { landed = new Set(); }, 900);
    }

    // ---------- Menu ----------
    function sheet(title, items) {
      const m = modal({ title, body: `<div class="st-sheet">${items.filter(Boolean).map((it, i) => it.html || `<button class="st-sheetbtn ${it.danger ? 'danger' : ''}" data-i="${i}">${icon(it.icon)}<span>${it.label}${it.sub ? `<small>${it.sub}</small>` : ''}</span></button>`).join('')}</div>` });
      m.el.classList.add('sheet-modal');
      const real = items.filter(Boolean);
      m.el.addEventListener('click', (e) => {
        const b = e.target.closest('.st-sheetbtn');
        if (!b) return;
        const it = real[Number(b.dataset.i)];
        m.close();
        it.run();
      });
      return m;
    }
    function gameMenu() {
      const s = st();
      const room = ctx.isRoom();
      const host = ctx.me().isHost;
      const turns = s.rules.turns && s.turn.order.length;
      const items = [];
      if (!room) {
        items.push({ icon: 'users', label: 'Crea stanza multigiocatore', sub: 'Gli altri entrano dal telefono con codice o QR', run: ctx.createRoom });
        items.push({ icon: 'reset', label: 'Nuova partita', sub: 'Mazzi, dadi, punteggi e cronologia da zero', run: ctx.newLocalGame });
        if (turns || s.teams.length || s.players.length) {
          const who = [...s.teams, ...s.players].map((x) => x.name);
          items.push({ html: `<label class="st-sheetsel">${icon('user')}<span>Le azioni vengono registrate a nome di<select class="input" id="stActing"><option value="">Chi è di turno</option>${who.map((n) => `<option ${ctx.actingAs() === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}<option value="Tavolo" ${ctx.actingAs() === 'Tavolo' ? 'selected' : ''}>Tavolo</option></select></span></label>` });
        }
      } else {
        if (host) items.push({ icon: 'qr', label: 'Invita giocatori', sub: `Codice stanza ${esc(s.code)}`, run: ctx.showInvite });
        else items.push({ icon: 'qr', label: 'Mostra codice e QR della stanza', sub: esc(s.code), run: ctx.showInvite });
        items.push({ icon: 'message', label: 'Messaggi e partecipanti', run: () => ctx.setTab('room') });
      }
      if (ctx.materials && ctx.materials()) items.unshift({ icon: 'checklist', label: 'Componenti necessari per giocare', sub: 'Il materiale da preparare sul tavolo', run: ctx.showMaterials });
      if (turns && (!room || host)) items.push({ icon: 'chevronLeft', label: 'Turno precedente', run: () => ctx.act({ type: 'prevTurn' }) });
      items.push({ icon: 'cards', label: 'Vista elenco', sub: 'Tutti i mazzi e i dadi in una pagina', run: () => { listView = true; store.set('gdt.listView', '1'); sync(); toast('Vista elenco: per tornare all’inquadratura usa il pulsante in alto', '', 4000); } });
      if (!room || host) {
        items.push({ icon: 'trophy', label: 'Termina partita', sub: 'Salva i punteggi nelle schede dei giocatori', run: ctx.finishMatch });
        items.push({ icon: 'home', label: 'Salva ed esci', sub: 'La ritrovi nella home, in «Partite in corso»', run: () => { location.hash = '#/'; } });
        items.push({ icon: 'trash', label: 'Esci senza salvare', sub: room ? 'Chiude la stanza e cancella punteggi e giocatori della partita' : 'Cancella punteggi, giocatori e cronologia della partita', run: ctx.discardMatch });
      } else items.push({ icon: 'door', label: 'Esci dalla stanza', run: () => { location.hash = '#/'; } });
      const m = sheet(game.name, items);
      const sel = m.el.querySelector('#stActing');
      if (sel) sel.onchange = () => { ctx.setActingAs(sel.value); render(); };
    }
    function deckMenu(t) {
      const s = t.s;
      const m = sheet(t.deck.name, [
        { icon: 'cards', label: 'Pesca più carte', sub: 'Vanno direttamente in mano', run: () => drawMany(t) },
        { icon: 'shuffle', label: 'Mescola il mazzo', sub: `${s.drawCount} carte rimaste`, run: async () => { if (await ctx.act({ type: 'shuffle', deck: t.key })) { shuffleAnim(); toast('Mazzo mescolato', 'ok', 1500); } } },
        s.discard.length && { icon: 'recycle', label: 'Rimescola gli scarti nel mazzo', sub: `${s.discard.length} carte scartate`, run: () => reshuffle(t) },
        s.drawn.some((c) => !c.hidden) && { icon: 'trash', label: 'Scarta tutte le carte in mano', run: () => { delete focus[t.key]; ctx.act({ type: 'discard', deck: t.key, all: true }); } },
        { icon: 'reset', label: 'Ricomincia da capo', sub: 'Tutte le carte tornano nel mazzo, mescolate', danger: true, run: async () => { if (await confirmBox('Ricominciare il mazzo da capo? Tutte le carte (pescate e scartate) tornano nel mazzo e vengono mescolate.', 'Ricomincia')) { delete focus[t.key]; ctx.act({ type: 'resetDeck', deck: t.key }); } } },
        ctx.canBuildDeck() && !s.custom && { icon: 'plus', label: 'Crea mazzo di gioco', sub: 'Pesca carte coperte da più mazzi e mescolale insieme', run: () => ctx.buildDeckDialog() },
        ctx.canBuildDeck() && s.custom && { icon: 'recycle', label: 'Sciogli il mazzo di gioco', sub: 'Le carte tornano nei mazzi d\'origine', run: () => { delete focus[t.key]; ctx.dissolveDeck(t.key); } },
      ]);
      return m;
    }
    function drawMany(t) {
      const m = modal({
        title: 'Pesca più carte',
        body: `<div class="st-stepper"><button class="btn icon" data-d="-1" aria-label="Meno">−</button><input class="input" id="stN" type="number" min="1" max="100" value="3" inputmode="numeric"><button class="btn icon" data-d="1" aria-label="Più">+</button></div>`,
        footer: '<button class="btn" data-close>Annulla</button><button class="btn primary" id="stGo">Pesca</button>',
      });
      const inp = m.el.querySelector('#stN');
      m.el.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => { inp.value = Math.max(1, Math.min(100, (parseInt(inp.value, 10) || 1) + Number(b.dataset.d))); }; });
      m.el.querySelector('#stGo').onclick = async () => {
        m.close();
        const r = await ctx.act({ type: 'draw', deck: t.key, count: parseInt(inp.value, 10) || 1 });
        if (r) { carouselIdx[`hand:${t.key}`] = 0; setSpot(t, 0); render(); bump(0); }
      };
    }
    async function reshuffle(t) {
      await animateOut('.st-discard .st-snap, .st-discard .st-slot', [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-40vw) scale(.6)', opacity: 0 }], 320);
      const r = await ctx.act({ type: 'reshuffleDiscard', deck: t.key });
      if (r) { setSpot(t, 1); render(); shuffleAnim(); toast('Scarti rimescolati nel mazzo', 'ok', 1500); }
    }
    function shuffleAnim() {
      const p = el.querySelector('.st-pile');
      if (p && !reduced()) p.animate([{ transform: 'none' }, { transform: 'translateX(-14px) rotate(-4deg)' }, { transform: 'translateX(14px) rotate(4deg)' }, { transform: 'translateX(-8px) rotate(-2deg)' }, { transform: 'none' }], { duration: 520 });
    }

    // ---------- Interazione ----------
    el.addEventListener('click', (e) => {
      const list = tools();
      const t = currentTool(list);
      const chip = e.target.closest('[data-tool]');
      if (chip) {
        if (busy) return;
        tool = chip.dataset.tool;
        store.set(`gdt.tool.${game.id}`, tool);
        render();
        return;
      }
      const sp = e.target.closest('[data-spot]');
      if (sp && t) { setSpot(t, Number(sp.dataset.spot)); return; }
      // Toccare una posizione "di fianco" sposta la vista su quella.
      const spotEl = e.target.closest('.st-spot');
      if (spotEl && t && mq.matches && !spotEl.classList.contains('on')) { setSpot(t, Number(spotEl.dataset.spotidx)); return; }
      const b = e.target.closest('[data-st]');
      if (!b) return;
      const a = b.dataset.st;
      if (a === 'menu') return gameMenu();
      if (a === 'nextTurn') return ctx.act({ type: 'nextTurn' });
      if (a === 'listView') { listView = true; store.set('gdt.listView', '1'); sync(); return; }
      if (!t) return;
      if (a === 'draw') return drawCard(t);
      if (a === 'discardFocus') return discardFocus(t);
      if (a === 'flipFocus') return flipFocus(t);
      if (a === 'keep') return keepFocus(t);
      if (a === 'toTop') return topFocus(t);
      if (a === 'rotate') { const f = focusCard(t); if (f) rotate(`u:${f.uid}`); return; }
      if (a === 'rotateShown') {
        const sc = el.querySelector(`[data-snap="${CSS.escape(b.dataset.snapname)}"]`);
        const card = sc && sc.children[carouselIdx[b.dataset.snapname] || 0];
        const box = card && card.querySelector('[data-rk]');
        if (box) rotate(box.dataset.rk);
        return;
      }
      if (a === 'zoom') {
        const f = focusCard(t);
        if (!f) return;
        const c = cards[f.cardId];
        const bsrc = c.backImage || (deckDefs[t.s.deckId] || {}).back;
        lightbox([f.flipped && bsrc ? { src: bsrc, caption: `${c.name} — retro` } : { src: c.image, text: c.name, caption: c.name }]);
        return;
      }
      if (a === 'zoomDisc') {
        const list2 = t.s.discard.slice().reverse();
        lightbox(list2.map((id, i) => ({ src: cards[id].image, text: cards[id].name, caption: `${cards[id].name} — ${i === 0 ? "l'ultima scartata" : `scarto ${i + 1} di ${list2.length}`}` })), Number(b.dataset.i));
        return;
      }
      if (a === 'focusCard') { if (busy) return; focus[t.key] = b.dataset.uid; setSpot(t, 1); render(); return; }
      if (a === 'discardShown') {
        const vis = t.s.drawn.slice().reverse();
        const c = vis[carouselIdx[`hand:${t.key}`] || 0];
        if (c && !c.hidden) { if (focus[t.key] === c.uid) delete focus[t.key]; ctx.act({ type: 'discard', deck: t.key, uid: c.uid }).then(() => bump(2)); }
        return;
      }
      if (a === 'discardAll') { delete focus[t.key]; ctx.act({ type: 'discard', deck: t.key, all: true }).then(() => bump(2)); return; }
      if (a === 'reshuffle') return reshuffle(t);
      if (a === 'deckMenu') return deckMenu(t);
      if (a === 'roll') {
        if (t.kind === 'alldice') return rollDice(ctx.usableDice().map((d) => d.id));
        return rollDice([b.dataset.die]);
      }
      if (a === 'rollAll') return rollDice(ctx.usableDice().map((d) => d.id));
    });

    // Scorrimento orizzontale sul tavolo: sposta la vista verso le pile di fianco.
    let tx = null;
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || e.target.closest('.st-snap, .st-tools, .st-scroll')) { tx = null; return; }
      tx = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (!tx || busy) return;
      const dx = e.changedTouches[0].clientX - tx.x;
      const dy = e.changedTouches[0].clientY - tx.y;
      const fast = Date.now() - tx.t < 600;
      tx = null;
      if (!fast || Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      const t = currentTool(tools());
      if (t) setSpot(t, spotIndex(t) + (dx < 0 ? 1 : -1));
    }, { passive: true });

    // ---------- Attivazione ----------
    function sync() {
      const on = isOn();
      if (on !== active) {
        active = on;
        el.hidden = !on;
        document.body.classList.toggle('stage-on', on);
        if (on) render();
      }
      const back2 = document.getElementById('stageBack');
      if (back2) back2.hidden = !(listView && ctx.tab() === 'table');
    }
    function backToStage() { listView = false; store.set('gdt.listView', null); sync(); }
    const onMq = () => sync();
    mq.addEventListener('change', onMq);
    const onResize = () => { if (active && !busy) { el.style.setProperty('--bn', `${ctx.bottom.offsetHeight || 60}px`); layoutRotations(); } };
    window.addEventListener('resize', onResize);

    return {
      render,
      sync,
      backToStage,
      // Porta in primo piano un mazzo (es. il mazzo di gioco appena creato).
      showDeck(key) { tool = `deck:${key}`; store.set(`gdt.tool.${game.id}`, tool); render(); },
      destroy() {
        mq.removeEventListener('change', onMq);
        window.removeEventListener('resize', onResize);
        document.body.classList.remove('stage-on');
        el.remove();
      },
    };
  };
})();
