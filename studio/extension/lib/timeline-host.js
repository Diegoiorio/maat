'use strict';
// La parte di extension.js per la cronologia e i punti di ripristino delle task: dati al pannello, «Confronta»,
// «Torna a questo punto», punti salvati all'inizio dei turni. Riceve da extension.js quello che serve (VS Code, post,
// busy…), così la logica resta qui e extension.js ha solo gli agganci.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const S = require('./studio');
const CP = require('./checkpoints');
const TL = require('./timeline');
const RP = require('./replay');
const { L, LE } = require('../media/i18n');

const AFTER_SAY_MS = () => Number(process.env.MAAT_STUDIO_CP_QUIET_MS || 30000); // un messaggio dal pannello ha già il suo punto: l'aggancio del prompt subito dopo non ne fa un altro
const PROMPT_FRESH_MS = 60000; // un prompt.json più vecchio di così, visto per la prima volta, è di prima: nessun punto

function create({ vscode, post, busy, alive, starting = () => false, out, findTask, baseScheme, UserError }) {
  const lastCp = new Map();     // task → ora dell'ultimo punto salvato da questa finestra
  const promptSeen = new Map(); // task → mtime del prompt.json già considerato
  const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
  const when = at => new Date(at).toLocaleString();
  const live = t => t && t.worktree && t.st !== 'merged' && fs.existsSync(t.worktree);

  // Un punto prima di un turno dell'agente. Esiti: { outcome: 'created' } punto nuovo, 'same' i file sono come
  // nell'ultimo punto (nessun doppione), 'skipped' non riuscito e l'utente ha scelto di procedere senza; null se la task
  // non ha una cartella viva (niente da salvare). Se non riesce lo chiede: «Riprova», «Procedi senza punto» o «Annulla»
  // (anche chiudendo la finestra): allora false, e chi chiama non avvia il turno. ask: false (il turno è già partito,
  // per esempio dall'aggancio del prompt): niente domanda, solo il registro.
  async function checkpointBefore(t, reason, label = '', { ask = true } = {}) {
    if (!live(t)) return null;
    for (;;) {
      try {
        const r = await CP.create(t.worktree, t.id, { reason, label: oneLine(label) });
        // solo i punti nati dal pannello (avvio, ripresa, messaggio): per un po' l'aggancio del prompt che segue è lo stesso turno
        if (reason !== 'late' && reason !== 'prompt') lastCp.set(t.id, Date.now());
        return { ...r, outcome: r.created ? 'created' : 'same' };
      } catch (e) {
        out.appendLine(L('Punto di ripristino non salvato per «{0}»: {1}', t.title, e.message));
        if (!ask) return { outcome: 'failed', error: e };
        const B_RETRY = L('Riprova'), B_SKIP = L('Procedi senza punto'), B_CANCEL = { title: L('Annulla'), isCloseAffordance: true };
        const pick = await vscode.window.showWarningMessage(L('Non riesco a salvare il punto di ripristino di «{0}» prima del turno dell\'agente: {1}', t.title, e.message),
          { modal: true, detail: L('Senza il punto, quello che l\'agente cambia in questo turno non si potrà annullare con «Torna a questo punto». «Annulla»: il messaggio non parte.') }, B_RETRY, B_SKIP, B_CANCEL);
        const b = pick && typeof pick === 'object' ? pick.title : pick;
        if (b === B_RETRY) continue;
        if (b === B_SKIP) return { outcome: 'skipped', error: e };
        return false;
      }
    }
  }

  // I turni scritti direttamente nel terminale: l'aggancio UserPromptSubmit di Claude Code scrive .maat/studio/prompt.json
  // e salva il punto prima che Claude legga il messaggio (lib/cp-hook.js), con l'esito in .maat/studio/cp-hook.json.
  // Qui si legge quell'esito. Un punto preso da qui è sempre DOPO l'inizio del turno: si salva come «late» (la cronologia
  // lo dice e la moviola non lo usa come punto di prima), e il turno si segna senza punto di prima.
  const HOOK_WAIT_MS = 20000; // l'aggancio ha 15 s: «trying» più vecchio di così vuol dire fermato
  async function promptCheckpoints(p) {
    for (const t of p.tasks || []) {
      if (!live(t)) continue;
      const f = path.join(t.worktree, '.maat', 'studio', 'prompt.json');
      let st; try { st = fs.statSync(f); } catch { continue; }
      const was = promptSeen.get(t.id);
      if (was === st.mtimeMs || (was === undefined && Date.now() - st.mtimeMs > PROMPT_FRESH_MS)) { promptSeen.set(t.id, st.mtimeMs); continue; }
      if (Date.now() - (lastCp.get(t.id) || 0) < AFTER_SAY_MS()) { promptSeen.set(t.id, st.mtimeMs); continue; } // messaggio dal pannello: ha già il suo punto
      let hook = null; try { hook = JSON.parse(fs.readFileSync(path.join(t.worktree, '.maat', 'studio', 'cp-hook.json'), 'utf8')); } catch { /* aggancio di una versione di prima, o nessuno */ }
      const mine = hook && Math.abs((hook.prompt || 0) - st.mtimeMs) < 1;
      if (mine && (hook.state === 'created' || hook.state === 'same')) { promptSeen.set(t.id, st.mtimeMs); continue; }
      // l'aggancio sta ancora salvando: si guarda al giro dopo
      if (mine && hook.state === 'trying' && Date.now() - (hook.at || 0) < HOOK_WAIT_MS) continue;
      // messaggio appena scritto e l'aggancio non ha ancora detto niente (sta partendo): si aspetta, non è un fallimento
      if (!mine && Date.now() - st.mtimeMs < HOOK_WAIT_MS) continue;
      // nessun esito dell'aggancio (versione di prima): il suo punto c'è se è nato con il messaggio
      if (!hook) { const cp0 = (await CP.list(t.worktree, t.id).catch(() => []))[0]; if (cp0 && cp0.at >= st.mtimeMs - 2000) { promptSeen.set(t.id, st.mtimeMs); continue; } }
      promptSeen.set(t.id, st.mtimeMs);
      let label = ''; try { label = String(JSON.parse(fs.readFileSync(f, 'utf8')).prompt || ''); } catch { /* formato diverso: senza etichetta */ }
      const why = mine ? (hook.state === 'failed' ? hook.error || '' : L('tempo scaduto')) : L('l\'aggancio non ha risposto');
      out.appendLine(L('Nessun punto di ripristino prima del messaggio a «{0}»: {1}', t.title, why));
      await S.logEvent(p.repo, { type: 'checkpoint', task: t.id, title: t.title, ...LE('Nessun punto prima del messaggio: {0}. Ne salvo uno ora, già dopo l\'inizio del turno.', why) }).catch(() => {});
      post({ type: 'toast', text: L('«{0}»: il punto di ripristino prima del tuo messaggio non si è salvato ({1}). Quello di adesso può contenere già modifiche dell\'agente.', t.title, why), ms: 9000 });
      await checkpointBefore(t, 'late', label, { ask: false });
    }
  }

  // I dati della scheda Cronologia: i turni dal trascritto e i punti di ripristino con i file diversi da adesso.
  async function postTimeline(p, t) {
    let tl = null, cps = [];
    // il trascritto resta anche quando la cartella della task non c'è più (task unita): la cronologia si legge lo stesso
    try { tl = t.worktree ? TL.forTask(t) : null; } catch (e) { out.appendLine(L('Cronologia di «{0}»: {1}', t.title, e.message)); }
    try { cps = t.worktree && fs.existsSync(t.worktree) ? await CP.listWithChanges(t.worktree, t.id) : []; } catch (e) { out.appendLine(L('Cronologia di «{0}»: {1}', t.title, e.message)); }
    // la moviola: per ogni turno il punto di ripristino di prima (lib/replay.js)
    const rp = tl ? RP.steps(tl.turns, cps, { events: t.events, engine: tl.engine, live: live(t), max: CP.MAX }) : [];
    post({ type: 'timeline', project: p.repo, id: t.id, data: { tl, cps, rp, max: CP.MAX, at: Date.now() } });
  }

  // Apre un file del worktree (dalla cronologia). Solo dentro il worktree.
  async function openFile(t, file) {
    if (!t.worktree || typeof file !== 'string' || !file) return;
    const abs = path.resolve(t.worktree, file);
    // dentro il worktree anche dopo i collegamenti simbolici: un link dell'agente verso ~/.ssh non si apre
    const inside = (root, p) => { const r = path.relative(root, p); return !!r && r !== '..' && !r.startsWith('..' + path.sep) && !path.isAbsolute(r); };
    if (!inside(t.worktree, abs)) return;
    if (!fs.existsSync(abs)) { post({ type: 'toast', text: L('{0} non c\'è più nella cartella della task.', file) }); return; }
    try { if (!inside(fs.realpathSync(t.worktree), fs.realpathSync(abs))) { post({ type: 'toast', text: L('{0} porta fuori dalla cartella della task: non lo apro.', file) }); return; } } catch { return; }
    await vscode.window.showTextDocument(vscode.Uri.file(abs), { preview: true });
  }

  async function save(p, t) {
    if (!live(t)) throw new UserError(L('Questa task non ha più una cartella di lavoro: niente da salvare.'));
    const r = await CP.create(t.worktree, t.id, { reason: 'manual', label: L('Salvato a mano') });
    lastCp.set(t.id, Date.now());
    post({ type: 'toast', text: r.created ? L('Punto di ripristino salvato') : L('Niente di nuovo da salvare: i file sono come nell\'ultimo punto') });
    return postTimeline(p, t);
  }

  async function point(t, n) {
    const cp = (await CP.list(t.worktree, t.id)).find(c => c.n === n);
    if (!cp) throw new UserError(L('Il punto di ripristino non esiste più.'));
    return cp;
  }

  // «Confronta»: i file diversi fra il punto e adesso; uno scelto si apre nella vista confronto (punto ↔ adesso).
  async function compare(t, n) {
    if (!t.worktree || !fs.existsSync(t.worktree)) throw new UserError(L('La cartella della task non c\'è più.'));
    const cp = await point(t, n);
    const ch = await G.treeChanges(t.worktree, cp.tree, await G.contentTree(t.worktree));
    if (!ch.length) { post({ type: 'toast', text: L('Nessuna differenza: i file sono come in quel punto') }); return; }
    const what = { A: L('aggiunto dopo'), D: L('tolto dopo'), M: L('modificato dopo'), T: L('modificato dopo') };
    const items = ch.map(c => ({ label: c.file, description: what[c.status[0]] || '', c }));
    const pick = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: L('«{0}»: file diversi dal punto delle {1}', t.title, when(cp.at)) });
    if (!pick) return;
    const c = pick.c;
    // la versione del punto: il fornitore del ramo principale con il commit del punto (senza genitori, quindi senza
    // base comune con HEAD: legge proprio da quel commit)
    const left = vscode.Uri.from({ scheme: baseScheme, path: '/' + c.file, query: JSON.stringify({ wt: t.worktree, base: cp.commit }) });
    if (c.status === 'D') return vscode.commands.executeCommand('vscode.open', left);
    return vscode.commands.executeCommand('vscode.diff', left, vscode.Uri.file(path.join(t.worktree, c.file)), L('{0} · punto delle {1} ↔ adesso', c.file, when(cp.at)));
  }

  // «Torna a questo punto»: conferma, punto dello stato attuale, poi i file del punto.
  async function restore(p, t, n) {
    if (!t.worktree || t.st === 'merged') throw new UserError(L('«{0}» è già unita: i punti di ripristino valgono solo per le task in corso.', t.title));
    // anche mentre si avvia o si riprende in questa finestra (il terminale non c'è ancora)
    const working = () => { const cur = findTask(p.repo, t.id).t || t; return starting(t.id) ? L('«{0}» sta lavorando adesso: aspetta che finisca il turno (o fermalo), poi riprova.', t.title) : CP.agentWorking(cur, !!alive(t.id)); };
    let why = working(); if (why) throw new UserError(why);
    const cp = (await CP.listWithChanges(t.worktree, t.id)).find(c => c.n === n);
    if (!cp) throw new UserError(L('Il punto di ripristino non esiste più.'));
    if (cp.current) { post({ type: 'toast', text: L('Nessuna differenza: i file sono come in quel punto') }); return; }
    const ok = await vscode.window.showWarningMessage(L('Riportare i file di «{0}» al punto delle {1}?', t.title, when(cp.at)), { modal: true, detail: L('Cambiano {0} file. Prima salvo un punto con lo stato attuale: per annullare basta tornare a quello. Il ramo e i commit restano come sono; i file ignorati e .maat non si toccano.', cp.changes.length) }, L('Torna a questo punto'));
    if (!ok) return;
    why = working(); if (why) throw new UserError(why); // nel frattempo l'agente può essere ripartito
    // l'evento dentro busy: il pannello lo vede con il ridisegno che segue
    const r = await busy(L('Torno al punto…'), async () => {
      const x = await CP.restore(p.repo, t.id, n);
      await S.logEvent(p.repo, { type: 'restored', task: t.id, title: t.title, ...LE('Tornata al punto delle {0} ({1} file)', when(cp.at), x.changes.length) });
      return x;
    });
    lastCp.set(t.id, Date.now());
    const skipped = r.skipped.length ? ' ' + L('Non toccati (oggi ignorati, o cartelle come i repository annidati): {0}.', r.skipped.slice(0, 5).join(', ')) : '';
    post({ type: 'toast', text: L('File riportati al punto delle {0}. Per annullare torna al punto «Prima del ritorno».', when(cp.at)) + skipped, ms: 8000 });
    return postTimeline(p, findTask(p.repo, t.id).t || t);
  }

  return { checkpointBefore, promptCheckpoints, postTimeline, openFile, save, compare, restore };
}

module.exports = { create };
