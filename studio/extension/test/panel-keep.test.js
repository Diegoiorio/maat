'use strict';
require('./lang-it');
// Due difetti segnalati nell'uso vero del pannello:
// 1. cambiando una scelta nella scheda della specifica (Claude Code o Maat Assurance, come procedere, profondità) la
//    colonna ripartiva dalla cima: il ridisegno crea colonne nuove, con lo scorrimento a zero (core.js setHTML).
// 2. una specifica nuova, appena salvata, non diventava la voce scelta della barra laterale: restava evidenziato il
//    progetto (messages.js, draftSaved; studio-save.js chiede l'aggiornamento al primo salvataggio).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const { panelVm: panel } = require('./helpers');

// Una zona del pannello che sa solo quello che serve a setHTML: innerHTML crea colonne nuove (una per class="…" fra
// quelle che scorrono), ognuna con lo scorrimento a zero, come fa il browser.
function zone() {
  let kids = [];
  const el = {
    __h: undefined,
    get innerHTML() { return ''; },
    set innerHTML(h) { kids = [...h.matchAll(/class="([^"]+)"/g)].map(m => ({ className: m[1], scrollTop: 0, scrollLeft: 0 })); },
    contains: () => false,
    querySelectorAll(sel) { if (sel.startsWith('button')) return []; const want = sel.split(',').map(s => s.trim().slice(1)); return kids.filter(k => want.includes(k.className)); },
    get kids() { return kids; },
  };
  return el;
}


test('cambiare una scelta nella scheda della specifica non riporta le colonne in cima', () => {
  const P = panel(); const el = zone();
  P.ctx.__el = el;
  P.run('setHTML(__el, \'<div class="seditor">a</div><div class="sside">Claude Code</div>\')');
  el.kids[0].scrollTop = 120; el.kids[1].scrollTop = 480;
  // il clic su «Maat Assurance»: stesse colonne, contenuto diverso
  P.run('setHTML(__el, \'<div class="seditor">a</div><div class="sside">Maat Assurance</div>\')');
  assert.deepStrictEqual(el.kids.map(k => k.scrollTop), [120, 480]);
  // una vista diversa (colonne diverse) parte dalla cima
  P.run('setHTML(__el, \'<div class="dleft">x</div>\')');
  assert.deepStrictEqual(el.kids.map(k => k.scrollTop), [0]);
});

test('la specifica nuova, al primo salvataggio, chiede l\'aggiornamento e diventa la voce scelta', () => {
  const P = panel();
  assert.ok(P.listeners.length, 'il pannello ascolta i messaggi');
  P.run('view = "studio"; selDraft = null; studio = { tmp: "tmp1", id: null }; side = () => { sideDrawn = (sideDrawn || 0) + 1; }; var sideDrawn = 0;');
  P.listeners.forEach(f => f({ data: { type: 'draftSaved', id: 'd7', tmp: 'tmp1' } }));
  assert.strictEqual(P.run('selDraft'), 'd7');
  assert.strictEqual(P.run('studio.id'), 'd7');
  assert.ok(P.run('sideDrawn') >= 1, 'la barra laterale si ridisegna');
  // il salvataggio della bozza: aggiornamento solo la prima volta (poi la bozza è già nella barra laterale)
  const src = fs.readFileSync(path.join(ROOT, 'media/panel/studio-save.js'), 'utf8');
  assert.match(src, /refresh: !st\.id/);
});

// Il pannello cambiava schermata da solo mentre si scriveva una specifica (segnalato nell'uso vero):
// 1. un aggiornamento partito PRIMA del primo salvataggio arrivava dopo, senza la bozza nuova: il pannello la credeva
//    eliminata e chiudeva lo Studio; quello che si scriveva dopo non veniva più salvato;
// 2. a fine operazione (task avviata, specifica avviata con le domande, racconto a voce…) l'estensione sceglieva una
//    vista e il pannello ci andava anche con lo Studio aperto o con il cursore in un campo;
// 3. il terminale dell'agente, aperto da solo o secondi dopo il clic, si prendeva la tastiera.
const MODEL = (drafts, readAt) => ({ setup: {}, projects: [{ repo: '/r', name: 'r', tasks: [{ id: 't9', st: 'run', title: 'x' }], drafts }], ...(readAt ? { readAt } : {}) });
const send = (P, m) => P.listeners.forEach(f => f({ data: m }));
function writing(P) {
  P.run('render = () => {}; side = () => {};');
  P.ctx.__m = MODEL([{ id: 'd1', st: 'draft' }], 1);
  P.run('data = __m; selProject = "/r"; view = "studio"; selDraft = null; studio = { tmp: "t1", id: null, kind: "free", fields: { criteria: [""] }, free: "ciao" };');
}

test('un aggiornamento letto prima del primo salvataggio non chiude lo Studio', () => {
  const P = panel(); writing(P);
  send(P, { type: 'draftSaved', id: 'd7', tmp: 't1', at: 1000 });
  send(P, { type: 'model', data: MODEL([{ id: 'd1', st: 'draft' }], 900) }); // letto prima del salvataggio: senza d7
  assert.strictEqual(P.run('view'), 'studio');
  assert.strictEqual(P.run('studio && studio.id'), 'd7');
  assert.strictEqual(P.run('selDraft'), 'd7');
  send(P, { type: 'model', data: MODEL([{ id: 'd1', st: 'draft' }, { id: 'd7', st: 'draft' }], 1100) });
  assert.strictEqual(P.run('view'), 'studio');
  // eliminata davvero: un modello letto dopo il salvataggio non la contiene più
  send(P, { type: 'model', data: MODEL([{ id: 'd1', st: 'draft' }], 1200) });
  assert.strictEqual(P.run('studio'), null);
  assert.strictEqual(P.run('view'), 'specs');
});

test('una bozza riaperta (non salvata in questa sessione) che sparisce chiude lo Studio, come prima', () => {
  const P = panel(); writing(P);
  P.run('studio.id = "d1"; selDraft = "d1";');
  send(P, { type: 'model', data: MODEL([], 5) });
  assert.strictEqual(P.run('studio'), null);
  assert.strictEqual(P.run('view'), 'specs');
});

test('a fine operazione la scelta dell\'estensione non porta via dallo Studio né dal campo in cui si scrive', () => {
  const P = panel(); writing(P);
  send(P, { type: 'model', data: MODEL([{ id: 'd1', st: 'draft' }], 2), select: { project: '/r', draft: 'd1', view: 'specs', soft: true } });
  assert.strictEqual(P.run('view'), 'studio');
  assert.ok(P.run('studio'));
  send(P, { type: 'model', data: MODEL([{ id: 'd1', st: 'draft' }], 3), select: { project: '/r', task: 't9', view: 'flow', soft: true } });
  assert.strictEqual(P.run('view'), 'studio');
  // su un'altra vista, con il cursore in un campo (una risposta, una ricerca): resta dov'è
  P.run('studio = null; view = "draft"; selDraft = "d1"; document = { activeElement: { tagName: "TEXTAREA" }, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };');
  send(P, { type: 'model', data: MODEL([{ id: 'd1', st: 'draft' }], 4), select: { project: '/r', task: 't9', view: 'flow', soft: true } });
  assert.strictEqual(P.run('view'), 'draft');
  assert.strictEqual(P.run('selDraft'), 'd1');
  // senza scrivere da nessuna parte la scelta vale: si va alla task appena avviata
  P.run('document.activeElement = { tagName: "BUTTON" };');
  send(P, { type: 'model', data: MODEL([{ id: 'd1', st: 'draft' }], 5), select: { project: '/r', task: 't9', view: 'flow', soft: true } });
  assert.strictEqual(P.run('view'), 'flow');
  assert.strictEqual(P.run('selTask'), 't9');
  // una scelta chiesta da un gesto (notifica, comando) vale sempre, anche dallo Studio
  writing(P);
  send(P, { type: 'model', data: MODEL([{ id: 'd1', st: 'draft' }], 6), select: { project: '/r', view: 'merge' } });
  assert.strictEqual(P.run('view'), 'merge');
});

test('la coda degli aggiornamenti non lascia che una scelta di fine operazione prenda il posto di quella di un gesto', () => {
  // Studio aperto, aggiornamento in corso: il clic su «Vai alle unioni» (scelta piena) e poi una task che finisce di
  // partire (scelta morbida) si accodano; prima restava solo la morbida, che il pannello ignora, e il clic andava perso
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  const fn = src.match(/function refresh\(opts = \{\}\) \{[\s\S]*?\n\}/)[0];
  const ctx = { doRefresh: () => new Promise(() => {}), Promise };
  vm.createContext(ctx);
  vm.runInContext('let current = null, queued = null;\n' + fn + '\nglobalThis.refresh = refresh; globalThis.q = () => queued;', ctx);
  ctx.refresh({});
  ctx.refresh({ select: { project: '/r', view: 'merge' } });
  ctx.refresh({ select: { project: '/r', task: 't9', view: 'flow', soft: true } });
  assert.strictEqual(ctx.q().opts.select.view, 'merge');
  // una scelta morbida dopo un'altra morbida, o piena dopo morbida: vale l'ultima, come prima
  ctx.refresh({ select: { project: '/r', view: 'overview' } });
  assert.strictEqual(ctx.q().opts.select.view, 'overview');
});

test('estensione: le scelte di fine operazione sono morbide, il modello dice quando è stato letto, il terminale non ruba la tastiera', () => {
  const src = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  // ogni scelta che arriva dopo un'operazione lunga (task, specifica, racconto a voce, issue) è morbida
  const selects = [...src.matchAll(/refresh\(\{[^\n]*select: \{([^\n}]*)\}/g)].map(m => m[1]);
  const late = selects.filter(s => /task: (created|a)\.id|draft: d\.id/.test(s));
  assert.ok(late.length >= 8, 'le scelte di fine operazione: ' + late.length);
  for (const s of late) assert.match(s, /soft: true/, s);
  // le scelte dai gesti (pulsanti delle notifiche) restano piene
  for (const s of selects.filter(x => /view: '(merge|overview)'/.test(x))) assert.doesNotMatch(s, /soft/, s);
  assert.match(src, /const readAt = Date\.now\(\);/);
  assert.match(src, /model = \{ readAt, inflight: \[\.\.\.inflight\.keys\(\)\], projects,/);
  // l'ora del salvataggio si prende DOPO la scrittura: un modello letto dopo quell'ora contiene la bozza
  assert.match(src, /const d = await S\.saveDraft\([^\n]*\);\s*const at = Date\.now\(\);[^\n]*\s*post\(\{ type: 'draftSaved', id: d\.id, tmp: m\.tmp, at \}\)/);
  assert.match(src, /term\.show\(!!o\.keepFocus\)/);
  // gli avvii dell'agente (task e specifica) tengono il fuoco dov'è, salvo quando il terminale l'hai chiesto tu
  // («Terminale» → «Riprendi»); l'accesso, che va scritto, lo prende sempre
  assert.match(src, /agentExe\(id\), \{ color: TC\.taskColor\(t\.id\)\.ansi, keepFocus: !focus \}/);
  assert.match(src, /agentExe\(draftEngine\(d\)\), \{ keepFocus: !opts\.focus \}\)/);
  assert.match(src, /again\.show\(!focus\)/);
  assert.match(src, /launchClaude\(t, \{ resume: true, focus: true \}\)/);
  assert.match(src, /launchDraft\(p, d, \{ resume: true, focus: true \}\)/);
  // anche dopo la scelta della sessione di Codex (riprendi o nuova)
  assert.match(src, /resume: s => launchClaude\(t, \{ resume: true, say, settle, focus, cpAuto, noCp \}\), fresh: \(\) => \{ if \(settle\) settle\(null\); return launchClaude\(t, \{ focus \}\); \}/);
  assert.match(src, /return launchDraft\(p, d, \{ focus: later\.focus \}\); \}/);
  // un messaggio consegnato al terminale già aperto (risposte, «Invia»), secondi dopo il clic: il terminale si vede ma
  // la tastiera resta nel pannello
  assert.doesNotMatch(src, /term\.show\(\); sayLine\(/);
  assert.ok((src.match(/term\.show\(true\); sayLine\(/g) || []).length >= 2);
});

// Claude fermo mentre il pannello mostrava solo il caricamento: ora la scheda dice perché e come si esce.
test('specifica al lavoro: messaggio non arrivato, turno finito con una domanda nel terminale, silenzio lungo', () => {
  const P = panel(); const now = Date.now();
  P.ctx.__d = (live, status) => ({ id: 'd1', alive: true, live, status });
  const why = (live, status = {}) => P.run(`draftStuck(__d(${JSON.stringify(live)}, ${JSON.stringify(status)}))`);
  assert.strictEqual(why({ lastAt: now - 60000 }, { answered: now - 30000 }), 'notsent', 'risposte inviate, Claude non ha scritto niente dopo');
  assert.strictEqual(why({ lastAt: now - 5000 }, { answered: now - 10000 }), null, 'appena inviate: si aspetta');
  assert.strictEqual(why({ lastAt: now - 8000, endTurn: true, lastSay: 'Procedo con A o con B?' }), 'you');
  assert.strictEqual(why({ lastAt: now - 1000, endTurn: true }), null, 'il turno è appena finito: lo stato può arrivare');
  assert.strictEqual(why({ lastAt: now - 240000 }), 'quiet');
  assert.strictEqual(why({ lastAt: now - 30000 }), null, 'al lavoro');
  P.ctx.__x = { id: 'd1', alive: true, live: { lastAt: now - 8000, endTurn: true, lastSay: 'Procedo con A o con B?' }, status: {} };
  const html = P.run('stuckBox(__x)');
  assert.match(html, /aspetta una tua risposta/);
  assert.match(html, /Procedo con A o con B/);
  assert.match(html, /data-act="draftReply"/);
  assert.match(html, /data-act="draftTerminal"/);
});

test('specifica pronta: il passo successivo spiegato, il pulsante senza gergo, le domande sul piano solo con Maat Assurance', () => {
  const P = panel();
  P.run('data = { setup: { taskMode: "free" }, projects: [] }');
  let html = P.run('nextStepBox({ id: "d1" })');
  assert.doesNotMatch(html, /Crea worktree|maat:change/);
  assert.match(html, /Avvia: crea la task e comincia/);
  assert.match(html, /Copia separata/);
  assert.doesNotMatch(html, /data-ddepth/, 'Claude Code: niente domande sul piano');
  P.run('dmode.d1 = "change"');
  html = P.run('nextStepBox({ id: "d1" })');
  assert.match(html, /data-ddepth/);
  assert.match(html, /Piano/);
});

test('scheda Git della Panoramica: repository, ramo, remoto con link, allineamento, come lavora Maat', () => {
  const G = require('../lib/git');
  assert.strictEqual(G.cleanRemoteUrl('https://utente:segreto@github.com/acme/negozio.git'), 'https://github.com/acme/negozio.git', 'mai la password a video');
  assert.strictEqual(G.remoteWebUrl('git@github.com:acme/negozio.git'), 'https://github.com/acme/negozio');
  assert.strictEqual(G.remoteWebUrl('ssh://git@gitlab.example.com:2222/team/app.git'), 'https://gitlab.example.com/team/app');
  assert.strictEqual(G.remoteWebUrl('https://github.com/acme/negozio.git'), 'https://github.com/acme/negozio');
  assert.strictEqual(G.remoteWebUrl('/srv/git/negozio.git'), null, 'un remoto locale non ha pagina');
  assert.strictEqual(G.remoteWebUrl('C:\\repo\\negozio'), null);
  const P = panel();
  P.ctx.__p = { repo: '/r/negozio', base: 'main', tasks: [{ id: 'a', branch: 'maat/coupon', st: 'run' }], sync: { branch: 'main', upstream: 'origin/main', remote: 'origin', ahead: 2, behind: 1, url: 'git@github.com:acme/negozio.git', web: 'https://github.com/acme/negozio' } };
  let html = P.run('gitPanel(__p)');
  for (const re of [/\/r\/negozio/, /main/, /git@github\.com:acme\/negozio\.git/, /data-act="openRemote"/, /Apri su GitHub/, /2 da inviare, 1 da ricevere/, /maat\/coupon/]) assert.match(html, re);
  // il ramo scelto per il progetto non c'è più: lo si dice, con «Cambia…» (prima si usava main in silenzio)
  P.ctx.__p = { repo: '/r/negozio', base: 'main', tasks: [], sync: { branch: 'main', remote: null, baseMissing: 'develop' } };
  assert.match(P.run('gitPanel(__p)'), /⚠ Il ramo scelto per il progetto, <span class="mono">develop<\/span>, non c'è più: uso <span class="mono">main<\/span>/);
  P.ctx.__p = { repo: '/r/solo', base: 'main', tasks: [], sync: { branch: 'main', remote: null } };
  html = P.run('gitPanel(__p)');
  assert.match(html, /Nessun remoto/);
  assert.match(html, /data-act="gitPush"/);
  assert.doesNotMatch(html, /openRemote/);
});

test('icone animate: una per azione, solo contorni, con il nome per chi non vede; le specifiche dal trascritto', () => {
  const P = panel();
  for (const k of ['think', 'edit', 'read', 'run', 'search', 'web', 'agent', 'plan', 'skill', 'tool', 'wait']) {
    const h = P.run(`actIcon(${JSON.stringify(k)})`);
    assert.match(h, /^<svg class="ai ai-[a-z]+" viewBox="0 0 16 16" role="img" aria-label="[^"]+"><title>/);
  }
  assert.match(P.run('actIcon("sconosciuta")'), /ai-think/, 'un\'azione nuova: «ragiona»');
  const now = Date.now();
  P.ctx.__lv = { running: { at: now - 1000, kind: 'run' }, feed: [] };
  assert.strictEqual(P.run('doingOf(__lv)'), 'run');
  P.ctx.__lv = { feed: [{ kind: 'edit', at: now - 2000 }, { kind: 'say', at: now - 1000 }] };
  assert.strictEqual(P.run('doingOf(__lv)'), 'edit');
  P.ctx.__lv = { feed: [{ kind: 'edit', at: now - 60000 }] };
  assert.strictEqual(P.run('doingOf(__lv)'), 'think', 'niente di recente: ragiona');
  const css = fs.readFileSync(path.join(ROOT, 'media/panel-ux.css'), 'utf8');
  assert.match(css, /\.ai \{[^}]*fill: none/, 'solo i bordi');
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.ai, \.ai \* \{ animation: none/);
});

test('frasi che scorrono: l\'azione in corso in grassetto, le due prima più tenui, la nuova con la dissolvenza; anche per Codex', () => {
  const P = panel();
  const now = Date.now();
  P.ctx.__lv = { running: { at: now - 500, kind: 'run' }, feed: [
    { at: now - 90000, kind: 'read', verb: 'Legge', text: 'vecchio.js' },
    { at: now - 60000, kind: 'you', verb: 'Tu', text: 'una mia frase' },
    { at: now - 30000, kind: 'say', verb: 'Codex', text: 'Ora   controllo\ni test <b>' },
    { at: now - 20000, kind: 'edit', verb: 'Modifica', text: 'a.js' },
    { at: now - 1000, kind: 'run', verb: 'Esegue', text: 'npm test' },
  ] };
  const h = P.run('actTicker(__lv)');
  const rows = h.match(/<div class="tk [^"]*">/g);
  assert.strictEqual(rows.length, 3, 'tre righe');
  assert.match(rows[0], /tk-0 tk-new/, 'la più recente entra con la dissolvenza');
  assert.doesNotMatch(rows[1], /tk-new/, 'le vecchie no: il ridisegno non le rianima');
  assert.ok(h.indexOf('Esegue npm test') < h.indexOf('Modifica a.js') && h.indexOf('Modifica a.js') < h.indexOf('Ora controllo i test'), 'dalla più recente');
  assert.match(h, /Esegue npm test<\/span> <span class="faint">· in corso/, 'il comando ancora aperto è «in corso»');
  assert.match(h, /&lt;b&gt;/, 'il testo del motore è protetto');
  assert.doesNotMatch(h, /una mia frase|vecchio\.js/, 'niente righe dell\'utente, solo le ultime tre');
  assert.match(h, /ai-run[\s\S]*ai-edit[\s\S]*ai-think/, 'un\'icona per frase; il discorso del motore è «ragiona»');
  assert.strictEqual(P.run('actTicker({ feed: [] })'), '');
  assert.strictEqual(P.run('actTicker(null)'), '');
  const css = fs.readFileSync(path.join(ROOT, 'media/panel-ux.css'), 'utf8');
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.ticker \.tk-new \{ animation: none/);
});

test('richiesta del terminale nel pannello: permesso con il comando e Sì/No, domande a scelta, più domande con «Invia le risposte»', () => {
  const P = panel();
  P.ctx.__t = { id: 't1', st: 'run', ask: { at: 77, kind: 'perm', verb: 'Esegue', text: 'Copia su DEV', cmd: 'scp <a> b', message: 'Claude needs your permission to use Bash' } };
  let h = P.run('askBox(__t)');
  assert.match(h, /Claude chiede il tuo permesso/);
  assert.match(h, /scp &lt;a&gt; b/, 'il comando, protetto');
  assert.match(h, /data-act="askAnswer" data-id="t1" data-arg="yes@77">Sì, procedi/, 'con l\'ora della richiesta vista');
  assert.match(h, /data-arg="no@77">No</);
  assert.match(h, /data-act="terminal"/);
  assert.doesNotMatch(P.run('askBox(__t, true)'), /scp/, 'nel Flusso senza il comando');
  P.ctx.__t = { id: 't1', st: 'run', ask: { kind: 'question', questions: [{ question: 'Quale?', header: '', multi: false, options: [{ label: 'A', description: 'la prima' }, { label: 'B', description: '' }] }] } };
  h = P.run('askBox(__t)');
  assert.match(h, /data-arg="q:1@">B/, 'una domanda: la scelta parte subito');
  P.ctx.__t = { id: 't2', st: 'run', ask: { kind: 'question', questions: [0, 1].map(i => ({ question: 'Q' + i, header: '', multi: false, options: [{ label: 'X', description: '' }, { label: 'Y', description: '' }] })) } };
  h = P.run('askBox(__t)');
  assert.match(h, /data-act="askPick" data-id="t2" data-arg="1:0"/);
  assert.match(h, /Invia le risposte<\/button>/);
  assert.match(h, /data-arg="q:,@"[^>]*disabled/, 'finché non scegli tutte, spento');
  P.run('askSel.t2 = [1, 0]');
  assert.match(P.run('askBox(__t)'), /data-arg="q:1,0@">Invia le risposte/);
  P.ctx.__t.ask.retry = true;
  assert.match(P.run('askBox(__t)'), /non è arrivata/);
});

test('test in corso: ogni «Esegui i test» di quella task si spegne con «Test in corso…» e torna alla fine; anche dal tasto r', () => {
  const P = panel();
  const btn = id => ({ dataset: { act: 'runTests', id }, innerHTML: 'Esegui i test', disabled: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } });
  const b1 = btn('t1'), b2 = btn('t2');
  P.ctx.__el = { contains: () => false, querySelectorAll: sel => (sel.includes('runTests') ? [b1, b2] : []) };
  P.run(`data = { projects: [{ repo: '/r', running: ['t1'], tasks: [] }] }`);
  P.run(`setHTML(__el, '<b>x</b>')`);
  assert.strictEqual(b1.disabled, true, 'la task con i test in corso: spento');
  assert.match(b1.innerHTML, /Test in corso/);
  assert.strictEqual(b2.disabled, false, 'le altre no');
  P.posted.length = 0;
  P.run(`act('runTests', 't1')`);
  assert.ok(!P.posted.some(m => m.action === 'runTests'), 'il tasto r o la ricerca non lanciano un secondo giro');
  P.run(`act('runTests', 't2')`);
  assert.ok(P.posted.some(m => m.action === 'runTests' && m.id === 't2'), 'le altre task sì');
  P.run(`data = { projects: [{ repo: '/r', running: [], tasks: [] }] }`);
  P.run(`setHTML(__el, '<b>x</b>')`);
  assert.strictEqual(b1.disabled, false, 'finiti: torna com\'era, anche se il resto non cambia');
  assert.strictEqual(b1.innerHTML, 'Esegui i test');
});

test('test in corso visibili: riquadro nella task con suite, durata e ultime righe; riga nel Flusso; da un\'altra finestra', () => {
  const P = panel();
  const now = Date.now();
  P.ctx.__p = { repo: '/r', running: ['t1'], testLive: { t1: { at: now - 75000, suiteAt: now - 5000, label: 'npm test', n: 2, of: 3, tail: ['ok 12 - somma', '<b>ok 13</b>'] } } };
  let h = P.run(`testRunBox(__p, { id: 't1' })`);
  assert.match(h, /Test in corso/);
  assert.match(h, /da 1 min 15 s/);
  assert.match(h, /2\/3 · npm test/, 'quale suite, di quante');
  assert.match(h, /ok 12 - somma\n&lt;b&gt;ok 13/, 'le ultime righe, protette');
  assert.match(h, /data-act="showOutput"/);
  h = P.run(`testRunBox(__p, { id: 't1' }, true)`);
  assert.match(h, /class="trunning small"/);
  assert.doesNotMatch(h, /ttail/);
  assert.strictEqual(P.run(`testRunBox(__p, { id: 't2' })`), '', 'le altre task niente');
  P.ctx.__p = { repo: '/r', running: ['t1'] };
  assert.match(P.run(`testRunBox(__p, { id: 't1' }, true)`), /in un&#39;altra finestra di VS Code/);
});

test('operazioni lunghe: il pulsante si spegne al clic, un secondo clic non parte, torna quando l\'estensione dice che è finita', () => {
  const P = panel();
  const btn = (act, id) => ({ dataset: { act, id }, innerHTML: 'Avvia', disabled: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } });
  const b1 = btn('draftToTask', 'd1'), b2 = btn('draftToTask', 'd2'), b3 = btn('askAnswer', 't1');
  const zone = { contains: () => false, querySelectorAll: sel => (sel === '[data-act]' ? [b1, b2, b3] : []) };
  P.ctx.__zone = zone;
  P.run('markBusyAll = () => markBusy(__zone)');
  P.run(`data = { projects: [], inflight: [] }`);
  P.posted.length = 0;
  P.run(`act('draftToTask', null, { id: 'd1' }, '/r')`);
  assert.strictEqual(b1.disabled, true, 'spento subito al clic');
  assert.match(b1.innerHTML, /In corso/);
  assert.strictEqual(b2.disabled, false, 'le altre bozze no');
  P.run(`act('draftToTask', null, { id: 'd1' }, '/r')`);
  assert.strictEqual(P.posted.filter(m => m.action === 'draftToTask').length, 1, 'il secondo clic non parte');
  P.run(`act('askAnswer', 't1', 'yes@5')`);
  assert.strictEqual(b3.disabled, true, '«Sì» spento dopo il primo clic: niente doppio «1»');
  for (const fn of P.listeners) fn({ data: { type: 'inflight', keys: [] } });
  assert.strictEqual(b1.disabled, false, 'finita: torna com\'era');
  assert.strictEqual(b1.innerHTML, 'Avvia');
  assert.strictEqual(b3.disabled, false);
});

test('task fatta con i test rossi: quanti falliti su quanti e quali, «Fai correggere» in evidenza, «Unisci comunque» no', () => {
  const P = panel();
  P.ctx.__p = { repo: '/r', testCommand: 'npm test', testSuites: [], sim: { t1: { kind: 'ok', text: 'Unione pulita' } } };
  P.ctx.__t = { id: 't1', st: 'done', base: 'main', testState: 'fresh', alts: [], lastTest: { ok: false, at: Date.now() - 60000, passed: 6813, failed: 1, command: 'bash run_tests.sh', failedNames: ['tests/test_a.py::test_x'] } };
  let v = P.run('testVerdict(__p, __t)');
  assert.strictEqual(v.k, 'ko');
  assert.match(v.html, /1 test falliti su 6[.,]814/);
  assert.match(v.html, /tests\/test_a\.py::test_x/);
  P.ctx.__t.lastTest = { ok: true, at: Date.now(), passed: 120, failed: 0 };
  v = P.run('testVerdict(__p, __t)');
  assert.match(v.html, /Test verdi: 120 passati/);
  P.ctx.__t.testState = 'stale';
  assert.strictEqual(P.run('testVerdict(__p, __t)').k, 'stale');
  P.ctx.__t.lastTest = null;
  assert.strictEqual(P.run('testVerdict(__p, __t)').k, 'none');
  P.ctx.__p.testCommand = ''; 
  assert.strictEqual(P.run('testVerdict(__p, __t)').k, '', 'senza comando dei test: niente riga');
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'media/panel/task.js'), 'utf8');
  assert.match(src, /tv\.k === 'ko' \? `\$\{fixTestsBtn[^`]*primary fixbtn/, 'rossi: il pulsante principale è «correggi»');
  assert.match(src, /L\('Unisci comunque in «\{0\}»…', into\)/, 'dice in quale ramo si unisce');
});

test('pallino «Unione» dopo «Fatta»: dice in quale ramo e dopo quale task si unisce', () => {
  const P = panel();
  P.ctx.__p = { base: 'develop', tasks: [{ id: 'a', title: 'Prima', st: 'done' }, { id: 'b', title: 'Seconda', st: 'done', startedFrom: 'a' }] };
  const [a, b] = P.ctx.__p.tasks;
  P.ctx.__a = a; P.ctx.__b = b;
  assert.deepStrictEqual(JSON.parse(P.run('JSON.stringify(mergeTarget(__p, __a))')), { base: 'develop', after: [] });
  assert.deepStrictEqual(JSON.parse(P.run('JSON.stringify(mergeTarget(__p, __b))')), { base: 'develop', after: ['Prima'] });
  const na = P.run('mergeNode(__p, __a, 5)'), nb = P.run('mergeNode(__p, __b, 5)');
  // senza test né altro da aspettare, con l'unione automatica accesa: «si unirà da sola», non il verde di unita
  assert.match(na, /node merge wait/); assert.match(na, /in «develop»/);
  assert.match(nb, /node merge block/); assert.match(nb, /dopo «Prima»/);
  a.st = 'merged';
  assert.deepStrictEqual(JSON.parse(P.run('JSON.stringify(mergeTarget(__p, __b))')).after, [], 'unita la prima, la seconda non aspetta più');
  a.st = 'run';
  assert.match(P.run('mergeNode(__p, __a, 2)'), /node merge todo/);
  P.ctx.__c = { id: 'c', title: 'Terza', st: 'done', base: 'main' };
  assert.match(P.run('mergeNode(__p, __c, 5)'), /in «main»/, 'il ramo base della task vale più di quello del progetto');
});

test('sessione avviata e ferma: riquadro con «Sì, mi fido» e il terminale, per task e specifiche', () => {
  const P = panel();
  P.ctx.__t = { id: 't1', notStarted: 30 };
  const h = P.run("startBox(__t, 'task')");
  assert.match(h, /non è ancora partito/); assert.match(h, /Avviato da 30 s/);
  assert.match(h, /data-act="taskEnter" data-id="t1"/); assert.match(h, /data-act="terminal" data-id="t1"/);
  assert.match(P.run("startBox(__t, 'draft')"), /data-act="draftEnter"/);
  P.ctx.__t.notStarted = 0;
  assert.strictEqual(P.run("startBox(__t, 'task')"), '');
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  assert.match(ext, /startWatch\(t, t\.id\)/); assert.match(ext, /startWatch\(d, 'd:' \+ d\.id\)/);
});

// Il grafo del Flusso (0.18.2): Piano…Fatta, poi Test, Unione, DEV, Produzione; l'arco «senza test» quando i test si
// saltano, il giro ↺ ×N dalle correzioni; pallini cliccabili solo dove c'è un'azione sensata.
test('Flusso a grafo: test finali, salto, giro di correzione, unione, DEV e produzione', () => {
  const P = panel();
  const nodes = h => [...h.matchAll(/<div class="node ([^"]+)"/g)].map(m => m[1]);
  const p = { repo: '/r', base: 'main', tasks: [], running: [], testSuites: [{ enabled: true, name: 'unit' }], testCommand: 'npm test', deploy: { dev: '', prod: '' }, deployed: {} };
  const t = { id: 't', title: 'Coupon', st: 'run', mode: 'change', phase: ['done', 'run', 'todo', 'todo', 'todo'], base: 'develop', worktree: '/w', fixRounds: 0 };
  P.ctx.__p = p; P.ctx.__t = t;
  const track = () => P.run('flowTrack(__p, __t, __t.phase.filter(x => x === "done").length)');
  // in lavoro: 9 pallini, Test da fare (clic = salta), Unione in develop, DEV e produzione non impostati (clic = imposta)
  let h = track();
  assert.strictEqual(nodes(h).length, 9, h);
  assert.deepStrictEqual(nodes(h).slice(0, 2), ['done', 'run']);
  assert.match(h, /data-act="skipTests" data-id="t"/);
  assert.match(h, /in «develop»/);
  assert.strictEqual([...h.matchAll(/data-act="deploySetup"/g)].length, 2);
  assert.ok(!/arc bypass on/.test(h) && !/↺ ×/.test(h), 'nessun arco acceso');
  // fatta, test in corso: pallino in corso, senza clic
  Object.assign(t, { st: 'done', phase: ['done', 'done', 'done', 'done', 'done'] }); p.running = ['t'];
  h = track(); assert.match(h, /node run"[^>]*><div class="c">●<\/div><div class="lbl">Test<br><span class="sl">in corso/);
  // rossi, una correzione chiesta: arco del giro acceso con ×1, clic sul pallino = rifai i test
  p.running = []; Object.assign(t, { lastTest: { ok: false, failed: 2, passed: 5, at: 1 }, testState: 'fresh', fixRounds: 1 });
  h = track(); assert.match(h, /arc loop on/); assert.match(h, /↺ ×1/); assert.match(h, /node stop clk" data-act="runTests" data-id="t"/); assert.match(h, /2 falliti/);
  // verdi: linea verde fino a Test, Unione pronta
  Object.assign(t, { lastTest: { ok: true, passed: 7, failed: 0, at: 2 } });
  h = track(); assert.match(h, /node done clk" data-act="runTests"/); assert.match(h, /verdi · 7/); assert.match(h, /node merge wait/);
  assert.match(h, /class="fill" style="left:5\.56%;width:55\.56%"/, 'verde da Piano fino a Test');
  // saltati: arco «senza test» acceso, «Salta i test» sparisce dai pulsanti
  Object.assign(t, { testSkip: true, lastTest: null, testState: 'none' });
  h = track(); assert.match(h, /arc bypass on/); assert.match(h, /node skip clk" data-act="runTests"/);
  // unita, DEV impostato: resta nel Flusso finché non è in produzione; DEV pronto (clic = pubblica), PROD dopo DEV
  Object.assign(t, { st: 'merged', mergedAt: Date.now() - 1000, mergedInto: 'develop', mergeCommit: 'abc', testSkip: false });
  p.deploy = { dev: 'bash deploy.sh dev', prod: '' }; p.tasks = [t];
  assert.strictEqual(P.run('afterMerge(__p, __p.tasks).length'), 1);
  h = track(); assert.match(h, /node ready clk" data-act="deploy" data-arg="dev"/); assert.match(h, /dopo DEV|non impostato/);
  const lane = P.run('mergedLane(__p, __t)');
  assert.match(lane, /data-act="deploy" data-arg="dev"/); assert.match(lane, /data-act="deployHide" data-id="t"/); assert.match(lane, /Unita in «develop»: pronta per DEV/);
  // su DEV: produzione non impostata → «Imposta produzione…»; impostata → pubblica in produzione
  t.inDev = true; h = track(); assert.match(h, /DEV<br><span class="sl">pubblicata/);
  assert.match(P.run('mergedLane(__p, __t)'), /data-act="deploySetup" data-arg="prod"/);
  p.deploy.prod = 'bash deploy.sh prod';
  assert.match(track(), /node ready clk" data-act="deploy" data-arg="prod"/);
  assert.match(P.run('mergedLane(__p, __t)'), /data-act="deploy" data-arg="prod"/);
  // in produzione, o nascosta, o annullata: esce dal Flusso
  t.inProd = true; assert.strictEqual(P.run('afterMerge(__p, __p.tasks).length'), 0);
  t.inProd = false; p.deployed = { hidden: ['t'] }; assert.strictEqual(P.run('afterMerge(__p, __p.tasks).length'), 0);
  p.deployed = {}; t.reverted = true; assert.strictEqual(P.run('afterMerge(__p, __p.tasks).length'), 0);
  t.reverted = false; p.deploy = { dev: '', prod: '' }; assert.strictEqual(P.run('afterMerge(__p, __p.tasks).length'), 1, '0.21.0: anche senza comandi di pubblicazione le unite restano (con «Imposta DEV…»)');
  // la barra: ultimo DEV e uscita dal vivo
  p.deploy = { dev: 'x', prod: '' }; p.deployed = { dev: { commit: '0123456789ab', ok: true, at: Date.now(), branch: 'develop' } }; p.deploying = { env: 'dev', at: Date.now(), tail: 'riga 1\nriga 2' };
  const bar = P.run('deployBar(__p)');
  assert.match(bar, /in corso/); assert.match(bar, /riga 2/);
  p.deploying = null; assert.match(P.run('deployBar(__p)'), /01234567<\/span> · develop/);
  // Claude Code nativo: un pallino «Lavoro» al posto delle fasi
  P.ctx.__t = { id: 'n', title: 'N', st: 'run', mode: 'free', phase: [], worktree: '/w' };
  h = P.run('flowTrack(__p, __t, 0)');
  assert.strictEqual(nodes(h).length, 5, 'Lavoro + Test, Unione, DEV, Produzione'); assert.match(h, /Lavoro/);
});

test('Maat Assurance: turno finito con file cambiati senza chiudere il percorso → lo dice e offre «Segna fatta»; anche a sessione chiusa', () => {
  const P = panel();
  P.ctx.__p = { repo: '/r', testCommand: 'npm test', testSuites: [], sim: {}, running: [], tasks: [] };
  const t = { id: 't1', title: 'Piccola', st: 'run', mode: 'change', alive: true, worktree: '/w', branch: 'maat/t1', base: 'main', alts: [], questions: [], todo: [], phase: ['active', 'todo', 'todo', 'todo', 'todo'], files: [{ file: 'a.js' }, { file: 'b.js' }], waitsYou: 'Fatto: ho cambiato a.js e b.js.', testRuns: [], suites: [] };
  P.ctx.__t = t;
  let h = P.run('summaryTab(__p, __t)');
  assert.match(h, /Claude ha finito il turno senza chiudere il percorso Maat/);
  assert.match(h, /Ha lasciato 2 file cambiati/);
  assert.match(h, /data-act="markDone"/);
  // nativa: il riquadro di sempre, «Segna fatta» resta quello della riga in fondo
  P.ctx.__t = { ...t, mode: 'free' };
  h = P.run('summaryTab(__p, __t)');
  assert.match(h, /Claude ha finito il turno e aspetta una tua risposta/);
  // Maat, sessione chiusa con file cambiati: «Segna fatta» fra i pulsanti; senza file no
  P.ctx.__t = { ...t, st: 'stop', alive: false, waitsYou: null };
  assert.match(P.run('summaryTab(__p, __t)'), /data-act="markDone"/);
  P.ctx.__t = { ...t, st: 'stop', alive: false, waitsYou: null, files: [] };
  assert.doesNotMatch(P.run('summaryTab(__p, __t)'), /data-act="markDone"/);
});

test('bozza al lavoro che chiede un permesso: lo stesso riquadro delle task, con i tasti che vanno al terminale della bozza', () => {
  const P = panel();
  P.ctx.__d = { id: 'd1', st: 'run', alive: true, engine: 'claude', view: 'wait', idleMin: 0, ask: { kind: 'perm', at: 123, verb: 'Esegue', text: 'npm test', cmd: 'npm test' }, live: { lastAt: Date.now(), feed: [] }, status: {} };
  let h = P.run('stuckBox(__d)');
  assert.match(h, /Claude chiede il tuo permesso/);
  assert.match(h, /data-act="draftAskAnswer" data-id="d1" data-arg="yes@123"/);
  assert.match(h, /data-act="draftTerminal"/);
  assert.doesNotMatch(h, /data-act="(?:askAnswer|terminal)"/, 'mai le azioni della task: andrebbero a un altro terminale');
  // fermo per un errore: «Riprova» porta già il testo; Codex: il nome giusto
  P.ctx.__d = { ...P.ctx.__d, engine: 'codex', ask: null, halt: { kind: 'error', at: 5, text: 'overloaded' } };
  h = P.run('byEngine(__d, stuckBox(__d))');
  assert.match(h, /Codex si è fermato per un errore/);
  assert.match(h, /data-act="draftReply" data-id="d1" data-arg="Continua/);
  // un comando lungo: nessun riquadro di blocco (prima: «non scrive niente da 3 minuti» dopo 3 minuti)
  P.ctx.__d = { id: 'd1', st: 'run', alive: true, view: 'run', idleMin: 0, ask: null, halt: null, notSent: false, waitsYou: null, live: { lastAt: Date.now() - 7 * 60000, feed: [] }, status: {} };
  assert.strictEqual(P.run('draftStuck(__d)'), null);
});

test('Codex: i testi del pannello dicono Codex, i tuoi titoli e i testi dell\'agente no', () => {
  const P = panel();
  P.ctx.__p = { repo: '/r', testCommand: 'npm test', testSuites: [], sim: {}, running: [], tasks: [] };
  P.ctx.__t = { id: 't1', title: 'Integra le API di Claude', st: 'run', mode: 'free', engine: 'codex', alive: true, worktree: '/w', branch: 'maat/t1', base: 'main', alts: [], questions: [], todo: [], phase: [], files: [], waitsYou: 'Uso il client di Claude?', testRuns: [], suites: [], summary: 'Il client di Claude è pronto.' };
  const h = P.run('summaryTab(__p, __t)');
  assert.match(h, /Codex ha finito il turno e aspetta una tua risposta/);
  assert.match(h, /Rispondi a Codex/);
  assert.match(h, /Scrivi a Codex/);
  assert.doesNotMatch(h, /Claude ha finito|Rispondi a Claude|Scrivi a Claude|Riassunto di Claude/);
  assert.match(h, /Uso il client di Claude\?/, 'quello che ha scritto l\'agente resta com\'è');
  assert.match(h, /Il client di Claude è pronto/);
  // il motore delle task nuove decide i testi generali (Specifiche); con Claude Code restano quelli di sempre
  P.run('data = { setup: { engine: "codex" }, projects: [] }');
  assert.match(P.run('byEngine(CUR(), L("Claude ci lavora"))'), /^Codex ci lavora$/);
  P.run('data = { setup: { engine: "claude" }, projects: [] }');
  assert.strictEqual(P.run('byEngine(CUR(), L("Claude ci lavora"))'), 'Claude ci lavora');
});

test('byEngine: «Claude» → «Codex» fuori da «…»; la domanda del terminale di Codex', () => {
  const P = panel();
  P.ctx.__x = { engine: 'codex' };
  assert.strictEqual(P.run('byEngine(__x, "Rispondi a Claude su «Le API di Claude»")'), 'Rispondi a Codex su «Le API di Claude»');
  assert.strictEqual(P.run('byEngine(__x, "Nel terminale: «Do you want to proceed?»")'), 'Nel terminale: «Would you like to run…?»');
  assert.strictEqual(P.run('byEngine({ engine: "claude" }, "Rispondi a Claude")'), 'Rispondi a Claude');
});

test('seconda revisione che chiede un permesso: il riquadro con i tasti per il terminale del revisore; ferma da troppo: lo dice', () => {
  const P = panel();
  P.ctx.__t = { id: 't1', secondReview: { state: 'running', label: 'Revisione in corso…', engine: 'claude', live: { view: 'wait', ask: { kind: 'perm', at: 77, verb: 'Scrive', text: '.maat/studio/review.json' }, halt: null, idleMin: 0 } } };
  let h = P.run('secondReviewLine(__t)');
  assert.match(h, /Claude chiede il tuo permesso/);
  assert.match(h, /data-act="reviewAskAnswer" data-id="t1" data-arg="yes@77"/);
  assert.match(h, /data-act="reviewTerminal"/);
  assert.doesNotMatch(h, /data-act="(?:askAnswer|terminal)"/);
  P.ctx.__t.secondReview.live = { view: 'idle', ask: null, halt: null, idleMin: 12 };
  h = P.run('secondReviewLine(__t)');
  assert.match(h, /non scrive niente da 12 min/);
});

test('confronto delle proposte che chiede un permesso: riquadro con i tasti per il terminale del confronto', () => {
  const P = panel();
  const h = P.run('askBox({ id: "t2", engine: "claude", ask: { kind: "perm", at: 9, verb: "Scrive", text: "compare.md" } }, false, "compare")');
  assert.match(h, /data-act="compareAskAnswer" data-id="t2" data-arg="yes@9"/);
  assert.match(h, /data-act="compare" data-id="t2"/);
  assert.doesNotMatch(h, /data-act="(?:askAnswer|terminal)"/);
});

// Le azioni lunghe: l'estensione rifiuta il doppio clic (guardedAction) e il pannello mostra «In corso…» con il pulsante
// spento (core.js markBusy). Prima i due elenchi divergevano (deploy e risposte in revisione/confronto senza «In
// corso…») e tre nomi non erano azioni vere («sendAnswers» per «answers», «compareAlts» per «compare»): il doppio
// invio delle risposte passava.
test('azioni lunghe: stesso elenco nel pannello e nell\'estensione, e solo azioni che esistono', () => {
  const ext = fs.readFileSync(path.join(__dirname, '..', 'extension.js'), 'utf8');
  const core = fs.readFileSync(path.join(__dirname, '..', 'media', 'panel', 'core.js'), 'utf8');
  const set = (src, name) => new Set([...src.match(new RegExp(name + ' = new Set\\(\\[(.*?)\\]\\)'))[1].matchAll(/'(\w+)'/g)].map(m => m[1]));
  const a = set(ext, 'LONG_ACTIONS'), b = set(core, 'LONG_ACTS');
  assert.deepStrictEqual([...b].sort(), [...a].sort());
  const cases = new Set([...ext.matchAll(/case '(\w+)':/g)].map(m => m[1]));
  assert.deepStrictEqual([...a].filter(x => !cases.has(x)), [], 'ogni azione lunga è un\'azione vera');
  for (const x of ['answers', 'compare', 'deploy', 'reviewAskAnswer', 'compareAskAnswer']) assert.ok(a.has(x), x);
});

test('modulo delle risposte: «Invio…» resta spento finché l\'estensione sta ancora inviando (anche oltre i 20 s)', () => {
  const P = panel();
  P.ctx.__t = { id: 't1', title: 'T', st: 'you', engine: 'claude', questions: [{ id: 'q1', text: 'Va bene?', options: [] }] };
  const form = () => P.run("answerForm('task', __t)");
  P.run('data = { ...(data || {}), inflight: [] }');
  assert.match(form(), /data-send-form="task:t1"/, 'senza invio in corso: si può inviare');
  P.run("data = { ...(data || {}), inflight: ['answers|t1'] }");
  const h = form();
  assert.doesNotMatch(h, /data-send-form="task:t1"/);
  assert.match(h, /disabled><span class="spin"><\/span> Invio…/);
});

test('pannello: la voce della task persa, con le due uscite (senza ramo: solo «Togli dalla lista»)', () => {
  const P = panel(), ctx = P.ctx;
  ctx.__p = { repo: '/r/negozio', lost: [{ id: 'a', title: 'Coupon', branch: 'maat/coupon', worktree: '/r/wt/coupon', hasBranch: true }, { id: 'b', title: 'Vecchia', branch: 'maat/vecchia', worktree: '/r/wt/vecchia', hasBranch: false }] };
  const h = P.run('lostBox(__p)');
  assert.match(h, /2 task non hanno più la loro cartella/);
  assert.match(h, /cancellata fuori da Maat Studio/);
  assert.match(h, /I commit sono nel ramo <span class="mono">maat\/coupon<\/span>/);
  assert.strictEqual((h.match(/data-act="lostRestore"/g) || []).length, 1, 'solo dove c\'è il ramo');
  assert.strictEqual((h.match(/data-act="lostForget"/g) || []).length, 2);
  assert.strictEqual(P.run('lostBox({ repo: "/r", lost: [] })'), '');
});
