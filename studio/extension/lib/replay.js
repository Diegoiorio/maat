'use strict';
// Moviola della task: i turni della cronologia uno alla volta, ognuno con il punto di ripristino salvato prima di
// cominciarlo. Così si vede com'era il codice a ogni passo, cosa ha cambiato quel turno (punto del turno ↔ punto del
// turno dopo, o ↔ adesso per l'ultimo) e si apre un file com'era, in sola lettura, dal commit del punto.
// Le funzioni pure (steps, diffTarget) non toccano niente; turnChanges e il gestore (host) leggono git, mai scrivono:
// «Torna a questo punto» resta quello di lib/checkpoints.js, con tutti i suoi controlli.
const fs = require('fs');
const path = require('path');
const G = require('./git');
const { L } = require('../media/i18n');

// Un punto salvato da un messaggio del pannello nasce poco prima che il turno compaia nel trascritto: fino a PRE prima
// dell'inizio di un turno, il punto è di quel turno. Quello dell'aggancio del prompt nasce dopo, al giro successivo.
const PRE = 10000; // (esportato per compatibilità; l'abbinamento usa le soglie qui sotto)
const BEFORE_MS = 60000, AFTER_MS = 20000, SLACK = 1000;
const TURN_START = new Set(['start', 'resume', 'say', 'prompt']);
const MAX_CHANGES = 200;

const edited = x => (x.files || []).some(f => f.kind === 'edit');

// I passi della moviola, uno per turno (dal più vecchio, come turns): { i, at, point, why, shared, after, tests, edits,
// errors }. point: il punto di ripristino con il codice com'era prima del turno, o null con il motivo in why
// (gone | partial | old | codex | none). shared: il punto è di un turno prima, che non ha cambiato file. after: il
// punto del turno dopo, 'now' per l'ultimo turno (il codice di adesso), null se il turno dopo non ha un punto.
// tests: 'ok' | 'fail' | null, l'ultimo esito dei test durante il turno. note: il motivo da mostrare, se manca il punto.
function steps(turns, cps, { events = [], engine = 'claude', live = true, max = 30 } = {}) {
  const T = Array.isArray(turns) ? turns : [];
  const all = (Array.isArray(cps) ? cps : []).filter(c => c && c.at).sort((a, b) => a.at - b.at);
  // il punto «prima del ritorno» è lo stato lasciato da un ritorno, non l'inizio di un turno
  const pts = all.filter(c => c.reason !== 'before-restore');
  const tests = (Array.isArray(events) ? events : []).filter(e => e && e.type === 'tests' && e.at).sort((a, b) => a.at - b.at);
  // A quale turno appartiene ogni punto (abbinamento in sequenza, non a finestre fisse: due turni a 6 s l'uno dall'altro
  // tengono ognuno il suo punto).
  // - nati PRIMA del turno dal pannello (avvio, ripresa, messaggio): il primo turno che comincia da lì in poi, entro
  //   BEFORE_MS (Claude può metterci qualche secondo a partire); il codice è quello di prima del turno;
  // - nati DOPO l'ora del turno dall'aggancio del prompt (prima che Claude legga il messaggio): l'ultimo turno
  //   cominciato fino a quel momento, entro AFTER_MS;
  // - gli altri (a mano, «late», prima di un aggiornamento) e quelli di prima senza turno vicino: il turno durante il
  //   quale sono stati salvati. Per quel turno non sono mai un «prima» (possono avere già le sue modifiche); per il
  //   turno dopo sì, ma incerto se salvati prima che il turno finisse.
  const at = j => T[j] && T[j].at;
  const during = c => { let o = -1; for (let j = 0; j < T.length; j++) if (at(j) && at(j) <= c.at) o = j; return o; };
  const ownerOf = new Map();
  for (const c of pts) {
    let o = null, doubt = false;
    if (c.reason === 'prompt') {
      for (let j = 0; j < T.length; j++) if (at(j) && at(j) <= c.at + SLACK && c.at - at(j) <= AFTER_MS) o = j;
      if (o !== null && T[o + 1] && at(o + 1) && Math.abs(at(o + 1) - c.at) <= SLACK) doubt = true;
    } else if (TURN_START.has(c.reason)) {
      for (let j = T.length - 1; j >= 0; j--) if (at(j) && at(j) >= c.at - SLACK && at(j) - c.at <= BEFORE_MS) o = j;
      if (o !== null && o > 0 && at(o - 1) && Math.abs(c.at - at(o - 1)) <= SLACK) doubt = true;
    }
    if (o !== null) ownerOf.set(c, { o, start: true, doubt });
    else { const d = during(c), y = T[d]; ownerOf.set(c, { o: d, start: false, doubt: !!(y && (!y.end || c.at < y.end)) }); }
  }
  // un turno sporca il punto se cambia file; per Codex anche un comando può farlo (e lì i punti mancano più spesso)
  const dirty = y => edited(y) || (engine === 'codex' && (y.cmds || []).length > 0);
  const clean = (a, b) => { for (let j = Math.max(0, a); j < b; j++) if (dirty(T[j])) return false; return true; };
  const out = [];
  for (let i = 0; i < T.length; i++) {
    const x = T[i], next = T[i + 1];
    let point = null, why = null, shared = false, doubt = false;
    if (!live) why = 'gone';
    else if (!x.at) why = 'partial';
    else {
      let best = null;
      const take = c => { if (!best || c.at >= best.at) best = c; };
      // 1. un punto nato con l'inizio di questo turno
      for (const c of pts) { const w = ownerOf.get(c); if (w.start && w.o === i) take(c); }
      // 2. uno salvato durante il turno prima (a turno finito è il codice di prima di questo), mai dopo l'inizio di questo
      if (!best) for (const c of pts) { const w = ownerOf.get(c); if (!w.start && w.o === i - 1 && c.at < x.at) take(c); }
      // 3. un punto più vecchio: vale solo se i turni nel mezzo non hanno cambiato niente
      if (!best) {
        for (const c of pts) {
          const w = ownerOf.get(c);
          if (c.at >= x.at || w.o >= i) continue;
          const from = w.start ? w.o : w.o + 1; // da un punto «durante» il turno o, quel turno ha già i suoi cambi (o no)
          if ((w.start || w.o < i - 1) && clean(from, i)) take(c);
        }
        if (best) shared = true;
      }
      if (best) { doubt = ownerOf.get(best).doubt; point = { n: best.n, at: best.at, commit: best.commit, tree: best.tree, reason: best.reason || '', label: best.label || '' }; }
      else if (all.length >= max && x.at < all[0].at) why = 'old';
      else why = engine === 'codex' ? 'codex' : 'none';
    }
    const from = x.at || 0, to = next && next.at ? next.at : Infinity;
    const inTurn = tests.filter(e => e.at >= from && e.at < to);
    out.push({ i, at: x.at || null, point, why, note: why ? whyText(why, max) : doubt ? whyText('doubt', max) : '', shared, uncertain: doubt, after: null, tests: inTurn.length ? (inTurn[inTurn.length - 1].ok ? 'ok' : 'fail') : null, edits: (x.files || []).filter(f => f.kind === 'edit').length, errors: x.errors || 0 });
  }
  for (let i = 0; i < out.length; i++) out[i].after = i === out.length - 1 ? (live ? 'now' : null) : out[i + 1].point;
  return out;
}

// Il motivo, da mostrare, per cui un passo non ha un punto di ripristino.
function whyText(why, max = 30) {
  switch (why) {
    case 'gone': return L('La cartella della task non c\'è più: i punti di ripristino valgono solo per le task in corso.');
    case 'partial': return L('Inizio della sessione non letto: questo turno non ha un\'ora.');
    case 'old': return L('Il punto di questo turno non c\'è più: se ne tengono al massimo {0} per task.', max);
    case 'codex': return L('Turno scritto nel terminale di Codex: prima di questi turni non si salva un punto di ripristino.');
    case 'none': return L('Nessun punto di ripristino salvato prima di questo turno (forse VS Code era chiuso).');
    case 'doubt': return L('Punto abbinato a questo turno per l\'orario, ma non è sicuro: potrebbe contenere già una parte delle modifiche del turno prima.');
    default: return '';
  }
}

// I file cambiati fra due impronte (from → to), con le righe aggiunte e tolte: [{ file, status, add, del }].
async function treeStats(wt, from, to) {
  if (!from || !to || from === to) return [];
  // -z: i nomi così come sono, uguali a quelli di G.treeChanges (senza, git cita quelli con accenti o a capo)
  const ns = await G.git(wt, ['diff-tree', '-r', '-z', '--no-renames', '--numstat', from, to], { allowFail: true });
  const num = new Map();
  for (const l of ns.stdout.split('\0')) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(l);
    if (m) num.set(m[3], { add: m[1] === '-' ? null : Number(m[1]), del: m[2] === '-' ? null : Number(m[2]) });
  }
  return (await G.treeChanges(wt, from, to)).slice(0, MAX_CHANGES).map(c => ({ file: c.file, status: c.status[0], ...(num.get(c.file) || { add: null, del: null }) }));
}

// Dove punta un confronto: il lato sinistro è sempre il file nel commit di un punto; il destro un altro punto o il file
// sul disco (to === 'now'). Un file aggiunto o tolto si apre da un lato solo (single). Puro: niente VS Code.
function diffTarget({ wt, scheme, file, from, to, status, step }) {
  const side = cp => ({ scheme, path: '/' + file, query: JSON.stringify({ wt, base: cp.commit }) });
  const turn = step + 1;
  const left = side(from);
  const right = to === 'now' ? { file: path.join(wt, file) } : side(to);
  const title = to === 'now' ? L('{0} · prima del turno {1} ↔ adesso', file, turn) : L('{0} · prima ↔ dopo il turno {1}', file, turn);
  if (status === 'A') return { single: right, title };
  if (status === 'D') return { single: left, title };
  return { left, right, title };
}

// Il gestore dei messaggi della moviola, per extension.js: rpChanges (i file del turno con +/−), rpDiff (vista confronto),
// rpOld (il file com'era prima del turno, in sola lettura). Riceve da extension.js VS Code e il resto.
function host({ vscode, post, baseScheme, UserError, CP }) {
  const CPm = CP || require('./checkpoints');
  const live = t => t && t.worktree && t.st !== 'merged' && fs.existsSync(t.worktree);
  const uri = x => (x.file ? vscode.Uri.file(x.file) : vscode.Uri.from(x));
  // i punti si rileggono da git: il pannello manda solo i numeri
  async function points(t, a) {
    if (!live(t)) throw new UserError(L('La cartella della task non c\'è più.'));
    const cps = await CPm.list(t.worktree, t.id);
    const get = n => { const c = cps.find(x => x.n === Number(n)); if (!c) throw new UserError(L('Il punto di ripristino non esiste più.')); return c; };
    const from = get(a.from);
    const to = a.to === 'now' ? 'now' : get(a.to);
    return { from, to };
  }
  const toTree = async (t, to) => (to === 'now' ? G.contentTree(t.worktree) : to.tree);

  async function changes(t, a) {
    a = a || {};
    let files = [], error = null;
    try { const { from, to } = await points(t, a); files = await treeStats(t.worktree, from.tree, await toTree(t, to)); } catch (e) { error = e.message; }
    post({ type: 'replay', id: t.id, key: `${a.from}>${a.to}`, files, error });
  }

  async function diff(t, a) {
    a = a || {};
    const { from, to } = await points(t, a);
    let ch = await treeStats(t.worktree, from.tree, await toTree(t, to));
    if (a.file) ch = ch.filter(c => c.file === a.file);
    if (!ch.length) { post({ type: 'toast', text: a.file ? L('{0} non è cambiato in questo turno.', a.file) : L('Nessuna differenza: i file sono come in quel punto') }); return; }
    let c = ch[0];
    if (ch.length > 1) {
      const what = { A: L('aggiunto'), D: L('cancellato'), M: L('modificato'), T: L('modificato') };
      const pick = await vscode.window.showQuickPick(ch.map(x => ({ label: x.file, description: `${what[x.status] || ''}${x.add != null ? `  +${x.add} −${x.del || 0}` : ''}`, x })), { title: a.to === 'now' ? L('Turno {0}: file diversi da adesso', Number(a.step) + 1) : L('Turno {0}: file cambiati', Number(a.step) + 1) });
      if (!pick) return;
      c = pick.x;
    }
    const d = diffTarget({ wt: t.worktree, scheme: baseScheme, file: c.file, from, to, status: c.status, step: Number(a.step) || 0 });
    if (d.single) return vscode.commands.executeCommand('vscode.open', uri(d.single), { preview: true }, d.title);
    return vscode.commands.executeCommand('vscode.diff', uri(d.left), uri(d.right), d.title);
  }

  // Il file com'era prima del turno: dal commit del punto, attraverso il fornitore di sola lettura (maat-base).
  async function old(t, a) {
    a = a || {};
    const { from } = await points(t, { from: a.n, to: 'now' });
    const file = String(a.file || '');
    if (!file || file.startsWith('/') || file.split('/').includes('..')) return;
    const r = await G.git(t.worktree, ['cat-file', '-e', `${from.commit}:${file}`], { allowFail: true });
    if (r.code !== 0) { post({ type: 'toast', text: L('{0} prima di questo turno non c\'era.', file) }); return; }
    const u = vscode.Uri.from({ scheme: baseScheme, path: '/' + file, query: JSON.stringify({ wt: t.worktree, base: from.commit }) });
    return vscode.commands.executeCommand('vscode.open', u, { preview: true }, L('{0} · com\'era prima del turno {1} (sola lettura)', file, (Number(a.step) || 0) + 1));
  }

  return { changes, diff, old };
}

module.exports = { steps, whyText, treeStats, diffTarget, host, PRE };
