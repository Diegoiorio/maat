'use strict';
// Punti di ripristino di una task: prima di ogni turno dell'agente, un'istantanea del contenuto del worktree (file
// tracciati e non tracciati, senza gli ignorati e senza .maat/) salvata come commit senza genitori sotto un ref privato
// refs/maat-studio/checkpoints/<task>/<n>. Non tocca l'indice, HEAD né il ramo della task; git gc non la cancella
// finché il ref c'è. Se ne tengono al massimo MAX per task (i più vecchi si tolgono).
// «Torna a questo punto» salva prima un punto dello stato attuale (così si può annullare), poi riscrive solo i file
// che differiscono, con git checkout-index da un indice temporaneo: il ramo, i commit e l'indice vero restano com'erano.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const G = require('./git');
const M = require('./model');
const S = require('./studio');
const { L } = require('../media/i18n');

const MAX = 30;
const NS = 'refs/maat-studio/checkpoints';
const ZERO = '0'.repeat(40);
// chi firma i commit dei punti: il repository può non avere user.name/user.email
const IDENT = { GIT_AUTHOR_NAME: 'Maat Studio', GIT_AUTHOR_EMAIL: 'maat-studio@localhost', GIT_COMMITTER_NAME: 'Maat Studio', GIT_COMMITTER_EMAIL: 'maat-studio@localhost' };
// Operazioni di git a metà: durante queste il contenuto della cartella non è «uno stato» a cui tornare né da riscrivere.
const MIDWAY = ['MERGE_HEAD', 'REVERT_HEAD', 'CHERRY_PICK_HEAD', 'rebase-merge', 'rebase-apply', 'BISECT_LOG'];

// L'errore da mostrare all'utente così com'è (lo stesso tipo di lib/actions.js, letto tardi: actions richiede questo file).
const userError = msg => new (require('./actions').UserError)(msg);
const validId = id => /^[\w-]{1,80}$/.test(String(id || ''));
const oneLine = (s, n = 200) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

function parseBody(body) {
  const o = {};
  for (const l of String(body || '').split(/\r?\n/)) { const m = /^Maat-(\w+): (.*)$/.exec(l); if (m) o[m[1].toLowerCase()] = m[2]; }
  return o;
}

// I punti di una task, dal più recente: [{ n, ref, commit, tree, at, reason, label }].
async function list(dir, taskId) {
  if (!validId(taskId)) return [];
  const r = await G.git(dir, ['for-each-ref', '--format=%(refname)%1f%(objectname)%1f%(tree)%1f%(committerdate:unix)%1f%(contents:body)%1e', `${NS}/${taskId}/`], { allowFail: true });
  if (r.code !== 0) return [];
  const out = [];
  for (const rec of r.stdout.split('\x1e')) {
    const [ref, commit, tree, ct, body] = rec.replace(/^\s+/, '').split('\x1f');
    const m = ref && new RegExp(`^${NS}/${taskId}/(\\d+)$`).exec(ref);
    if (!m || !commit) continue;
    const b = parseBody(body);
    out.push({ n: Number(m[1]), ref, commit, tree, at: Number(b.at) || Number(ct) * 1000, reason: b.reason || '', label: b.label || '' });
  }
  return out.sort((a, b) => b.n - a.n);
}

// Un punto alla volta per task in questa finestra: due richieste ravvicinate (messaggio dal pannello e aggancio) non
// prendono lo stesso numero e la seconda vede la prima. Anche il ritorno a un punto passa di qui.
const chains = new Map();
function serial(taskId, fn) {
  const prev = chains.get(taskId) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(taskId, next);
  next.finally(() => { if (chains.get(taskId) === next) chains.delete(taskId); }).catch(() => {});
  return next;
}

// Fra finestre di VS Code: il lucchetto dei punti della task (lib/model.js claimBusy: file nella cartella comune di git
// scritto con wx, con pid e ora; quello di un processo morto si riprende). Mentre un'altra finestra torna a un punto non
// si salva un punto (né parte l'agente, che lo aspetta), e due ritorni non si sovrappongono. Si aspetta il proprio turno.
const LOCK_WAIT_MS = () => Number(process.env.MAAT_STUDIO_CP_LOCK_MS || 60000);
async function withLock(wt, taskId, fn, waitMs) {
  const until = Date.now() + (waitMs || LOCK_WAIT_MS());
  for (;;) {
    const c = await M.claimBusy(wt, `cp-${taskId}`, 'punti di ripristino');
    if (c.ok) { try { return await fn(); } finally { c.release(); } }
    if (c.error) throw c.error;
    if (Date.now() >= until) throw userError(L('Un\'altra finestra di VS Code sta salvando o ripristinando un punto di questa task: riprova tra poco.'));
    await new Promise(r => setTimeout(r, 100));
  }
}

// Salva un punto del contenuto attuale del worktree. reason: prompt | say | start | resume | before-restore | manual.
// Se il contenuto è uguale a quello dell'ultimo punto non ne crea un altro: { created: false, checkpoint: ultimo }; con
// force sì (il punto «prima del ritorno» deve esserci, riconoscibile, anche se uguale all'ultimo).
async function create(wt, taskId, opts = {}) {
  if (!validId(taskId)) throw new Error(`id di task non valido: ${taskId}`);
  if (!wt || !fs.existsSync(wt)) throw userError(L('La cartella della task non c\'è più.'));
  return serial(taskId, () => withLock(wt, taskId, () => createHeld(wt, taskId, opts), opts.lockMs));
}
// Il salvataggio vero, con il lucchetto già preso.
// keep: il numero di un punto da non togliere nella potatura (il punto a cui si sta tornando).
async function createHeld(wt, taskId, { reason = 'manual', label = '', force = false, keep = null } = {}) {
  const tree = await G.contentTree(wt);
  const cps = await list(wt, taskId);
  if (!force && cps[0] && cps[0].tree === tree) return { created: false, checkpoint: cps[0] };
  const at = Date.now();
  const msg = `Maat Studio: punto di ripristino\n\nMaat-Task: ${taskId}\nMaat-Reason: ${oneLine(reason, 40)}\nMaat-At: ${at}\nMaat-Label: ${oneLine(label)}\n`;
  const commit = await G.out(wt, ['commit-tree', tree, '-m', msg], { env: IDENT });
  let n = (cps[0] ? cps[0].n : 0) + 1;
  // solo creazione (valore di prima: nessuno): se un'altra finestra ha appena preso quel numero, si passa al successivo
  for (let i = 0; ; i++, n++) {
    const r = await G.git(wt, ['update-ref', `${NS}/${taskId}/${n}`, commit, ZERO], { allowFail: true });
    if (r.code === 0) break;
    if (i >= 5) throw new Error(`git update-ref: ${r.stderr.trim()}`);
  }
  const all = await list(wt, taskId);
  for (const old of all.slice(MAX)) if (old.n !== keep) await G.git(wt, ['update-ref', '-d', old.ref, old.commit], { allowFail: true });
  return { created: true, checkpoint: all.find(c => c.n === n) || { n, commit, tree, at, reason, label: oneLine(label) } };
}

// I punti con i file che differiscono dal contenuto attuale (per il pannello): [{ ...punto, changes: [{ status, file }] }].
async function listWithChanges(wt, taskId) {
  const cps = await list(wt, taskId);
  if (!cps.length || !wt || !fs.existsSync(wt)) return cps.map(c => ({ ...c, changes: null }));
  const now = await G.contentTree(wt);
  const out = [];
  for (const c of cps) out.push({ ...c, current: c.tree === now, changes: (await G.treeChanges(wt, now, c.tree)).slice(0, 200) });
  return out;
}

async function midway(wt) {
  for (const f of MIDWAY) {
    const gp = (await G.git(wt, ['rev-parse', '--git-path', f], { allowFail: true })).stdout.trim();
    if (gp && fs.existsSync(path.resolve(wt, gp))) return f;
  }
  const u = await G.git(wt, ['ls-files', '-u'], { allowFail: true });
  return u.stdout.trim() ? 'conflitti' : null;
}

function busyMessage(c) {
  if (c.error) return L('Non riesco a segnare l\'operazione come in corso ({0}): non procedo.', c.error.message);
  if (c.conflict && c.conflict.startsWith('test-')) return L('Sono in corso i test di questa task: aspetta che finiscano, poi riprova.');
  return L('La task è in fase di unione, rimozione o ritorno a un punto: aspetta che finisca, poi riprova.');
}

// Porta i file del worktree dall'impronta from a quella to (from: il contenuto attuale). Prima si tolgono i file che in
// to non ci sono (una cartella può diventare un file), poi si scrivono gli altri con git checkout-index da un indice
// temporaneo, con i nomi separati da \0 (spazi, accenti, virgolette, a capo, «-» iniziale: così come sono).
async function applyTree(wt, from, to) {
  const changes = await G.treeChanges(wt, from, to);
  const skipped = [];
  for (const c of changes.filter(x => x.status === 'D')) {
    const p = path.join(wt, c.file);
    // al posto del file c'è una cartella (un repository annidato, che nei punti è solo un riferimento): non si cancella
    let st = null; try { st = fs.lstatSync(p); } catch { /* già tolto */ }
    if (st && st.isDirectory()) { skipped.push(c.file); continue; }
    try { fs.unlinkSync(p); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    for (let d = path.dirname(p); d.length > wt.length && path.relative(wt, d) && !path.relative(wt, d).startsWith('..'); d = path.dirname(d)) {
      try { fs.rmdirSync(d); } catch { break; } // non vuota: lì c'è altro (anche file ignorati), si lascia
    }
  }
  const write = [];
  for (const c of changes.filter(x => x.status !== 'D')) {
    // un file nuovo per il punto ma già sul disco, fuori dall'impronta: oggi è ignorato. Non si tocca.
    // al suo posto una cartella rimasta piena (file ignorati, un repository annidato): checkout-index -f la
    // cancellerebbe tutta, ignorati compresi. Non si tocca.
    let st = null; try { st = fs.lstatSync(path.join(wt, c.file)); } catch { /* assente: si scrive */ }
    if (st && (st.isDirectory() || (c.status === 'A' && st.isFile()))) { skipped.push(c.file); continue; }
    write.push(c.file);
  }
  if (write.length) {
    const tmp = path.join(os.tmpdir(), `maat-studio-ripristino-${crypto.randomBytes(6).toString('hex')}`);
    try {
      const env = { GIT_INDEX_FILE: tmp };
      await G.git(wt, ['read-tree', to], { env });
      await G.git(wt, ['checkout-index', '-f', '-z', '--stdin'], { env, input: write.join('\0') + '\0' });
    } finally { try { fs.unlinkSync(tmp); } catch { /* già tolto */ } }
  }
  return { changes, skipped };
}

// L'agente della task sta lavorando adesso, visto da qualunque finestra: un terminale della task aperto in una finestra
// viva (il segno scritto da markAgent) e la task «al lavoro» (status.json) con un segno di vita recente (strumento,
// messaggio o stato negli ultimi minuti, come nel pannello). Chiuso il terminale, o ferma da tanto: non lavora.
const IDLE_MS = 6 * 60 * 1000;
async function agentDir(wt) { return path.join(await G.commonDir(wt), 'maat-studio', 'agents'); }
// I segni dei terminali aperti in finestre vive.
async function agentMarks(wt, taskId) { return agentMarksIn(await agentDir(wt).catch(() => null), taskId); }
// MAAT-02 (0.19.5): la stessa lettura, sincrona, dalla cartella dei segni già trovata (agentDir chiede a git)
function agentMarksIn(dir, taskId) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const n of names) {
    if (!n.startsWith(taskId + '.') || !n.endsWith('.json')) continue;
    let j = null; try { j = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch { continue; }
    if (j && j.pid && S.pidAlive(j.pid)) out.push(j);
  }
  return out;
}
// gli strumenti avviati (PreToolUse) dopo l'ora at e non ancora finiti (PostToolUse toglie il file). Ciclo 4: uno
// strumento rifiutato o interrotto lascia il file: conta al più 30 minuti, e non conta se l'agente ha continuato a fare
// altro per più di 6 minuti dopo averlo avviato
const PRE_MAX_MS = 30 * 60 * 1000;
function preAfter(wt, at) {
  let act = 0; try { act = Number(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'activity.json'), 'utf8')).at) || 0; } catch { /* nessuna attività */ }
  try {
    const dir = path.join(wt, '.maat', 'studio', 'pre');
    const ls = fs.lstatSync(dir);
    if (!ls.isDirectory() || ls.isSymbolicLink()) return false;
    for (const n of fs.readdirSync(dir)) {
      if (!/^[\w-]{1,100}\.json$/.test(n)) continue;
      try { const s = fs.lstatSync(path.join(dir, n)); if (s.isFile() && s.mtimeMs >= at && Date.now() - s.mtimeMs <= PRE_MAX_MS && !(act - s.mtimeMs > IDLE_MS)) return true; } catch { /* sparito */ }
    }
  } catch { /* nessuno strumento in corso */ }
  return false;
}
async function sessionWorking(wt, taskId) { return sessionWorkingIn(wt, taskId, await agentDir(wt).catch(() => null)); }
// MAAT-02 (0.19.5): sessionWorking tutta sincrona, con la cartella dei segni già trovata (l'ultima verifica prima di
// unire da sola non deve avere attese fra la lettura e l'unione)
function sessionWorkingIn(wt, taskId, dir) {
  const st = M.readStatus(wt);
  const marks = agentMarksIn(dir, taskId);
  if (!marks.length) return false;
  // un turno appena avviato da Maat Studio (avvio, o ripresa con un messaggio: segno con turn): finché lo stato non
  // viene riscritto dopo, è ancora quello di prima («tocca a te»), ma l'agente sta per lavorare
  // MAAT-10 (0.19.4): uno stato senza «updated» (scritto a mano o da versioni di prima) vale per l'ora del file, non per
  // «mai»: prima un segno di turno qualunque, anche di prima dello stato, risultava «al lavoro»
  const statusAt = st ? Date.parse(st.updated) || Number(st.mtime) || 0 : 0;
  if (marks.some(j => j.turn && j.at > statusAt && Date.now() - j.at <= IDLE_MS)) return true;
  // revisione D (0.19.4): un messaggio scritto nel terminale dopo l'ultimo stato (l'aggancio del messaggio scrive
  // prompt.json) rimette l'agente al lavoro anche se lo stato dice ancora «fatta»: nessuno lo riscrive fino a fine turno
  // ciclo 3: nessun limite fisso di 90 s (un turno lungo senza segni per un minuto e mezzo veniva unito a metà). Dopo il
  // messaggio l'agente è al lavoro finché lo stato non viene riscritto, oppure finché non passano 6 minuti dall'ultimo
  // segno di vita: il messaggio, l'attività, uno strumento avviato e non ancora finito (pre/<id>.json, al più un'ora,
  // come nel modello). Una risposta breve tiene la task ferma fino a 6 minuti: è il lato prudente
  let pm = 0; try { pm = fs.statSync(path.join(wt, '.maat', 'studio', 'prompt.json')).mtimeMs; } catch { /* nessun messaggio */ }
  if (pm > statusAt) {
    let act = 0; try { act = Number(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'activity.json'), 'utf8')).at) || 0; } catch { /* nessuna attività */ }
    if (Date.now() - Math.max(pm, act) <= IDLE_MS) return true;
    if (preAfter(wt, pm)) return true;
  }
  // ciclo 4: uno strumento avviato dopo l'ultimo stato e non ancora finito (l'agente ha scritto «fatta» e continua nello
  // stesso turno): al lavoro. Lo strumento che scrive lo stato comincia prima di scriverlo, quindi non conta
  if (statusAt && preAfter(wt, statusAt + 1000)) return true;
  // ciclo 5: uno strumento finito più di 10 s dopo l'ultimo stato (l'agente ha scritto «fatta» e continua a leggere o a
  // cercare: Read, Grep e simili non lasciano un segno pre/): al lavoro fino a 6 minuti dall'ultimo. Lo strumento che
  // scrive lo stato finisce subito dopo averlo scritto, quindi non conta
  if (st && st.state !== 'running' && statusAt) {
    let act = 0; try { act = Number(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'activity.json'), 'utf8')).at) || 0; } catch { /* nessuna attività */ }
    if (act > statusAt + 10000 && Date.now() - act <= IDLE_MS) return true;
  }
  if (!st || st.state !== 'running') return false;
  const times = [statusAt];
  try { times.push(Number(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'studio', 'activity.json'), 'utf8')).at) || 0); } catch { /* nessuna attività */ }
  try { times.push(fs.statSync(path.join(wt, '.maat', 'studio', 'prompt.json')).mtimeMs); } catch { /* nessun messaggio */ }
  return Date.now() - Math.max(...times) <= IDLE_MS;
}
// Il segno «terminale dell'agente aperto in questa finestra» (uno per processo, così due finestre non se lo tolgono).
// turn: Maat Studio sta avviando un turno (avvio, o ripresa con un messaggio), scritto prima del punto del turno.
async function markAgent(wt, taskId, open, { turn = false } = {}) {
  if (!validId(taskId) || !wt) return;
  try {
    const dir = await agentDir(wt), f = path.join(dir, `${taskId}.${process.pid}.json`);
    if (open) S.writeMeta(f, JSON.stringify({ pid: process.pid, at: Date.now(), ...(turn ? { turn: true } : {}) }));
    else S.removeMeta(f);
  } catch { /* senza segno: il ritorno a un punto si basa sul resto */ }
}

// Riporta il worktree della task al contenuto del punto n. Prima salva un punto dello stato attuale (restituito in
// before: tornando a quello si annulla il ritorno). Non tocca ramo, commit, indice, file ignorati né .maat/.
// Rifiuta: task inesistente, unita o senza cartella; agente al lavoro (anche da un'altra finestra); operazione di git a
// metà; task occupata (unione, rimozione, test, un altro ritorno). Tutto o niente: se a metà qualcosa non riesce, i file
// tornano come prima (dal punto appena salvato) e l'errore lo dice.
async function restore(repo, taskId, n) {
  const reg = await M.loadRegistry(repo);
  const t = reg.tasks.find(x => x.id === taskId);
  if (!t) throw userError(L('La task non esiste più'));
  if (t.merged) throw userError(L('«{0}» è già unita: i punti di ripristino valgono solo per le task in corso.', t.title));
  if (!t.worktree || !fs.existsSync(t.worktree)) throw userError(L('La cartella della task non c\'è più.'));
  const wt = t.worktree;
  const working = async () => { if (await sessionWorking(wt, taskId)) throw userError(L('«{0}» sta lavorando adesso: aspetta che finisca il turno (o fermalo), poi riprova.', t.title)); };
  await working();
  const claim = await M.claimBusy(repo, `task-${taskId}`, 'ripristino');
  if (!claim.ok) throw userError(busyMessage(claim));
  try {
    return await serial(taskId, () => withLock(wt, taskId, async () => {
      const target = (await list(wt, taskId)).find(c => c.n === Number(n));
      if (!target) throw userError(L('Il punto di ripristino non esiste più.'));
      const mid = await midway(wt);
      if (mid) throw userError(L('Nel worktree c\'è un\'operazione di git a metà ({0}): finiscila o annullala, poi riprova.', mid));
      await working(); // nel frattempo l'agente può essere ripartito
      const when = new Date(target.at).toLocaleString();
      const before = (await createHeld(wt, taskId, { reason: 'before-restore', force: true, keep: target.n, label: L('Prima del ritorno al punto delle {0}', when) })).checkpoint;
      let r;
      try { r = await applyTree(wt, before.tree, target.tree); } catch (e) {
        let back = false;
        try { await applyTree(wt, await G.contentTree(wt), before.tree); back = (await G.contentTree(wt)) === before.tree; } catch { /* resta il punto «prima del ritorno» */ }
        throw userError(back
          ? L('Ritorno al punto non riuscito ({0}): ho rimesso i file com\'erano, niente è cambiato.', e.message)
          : L('Ritorno al punto non riuscito ({0}) e non sono riuscito a rimettere tutti i file com\'erano: torna al punto «Prima del ritorno» per recuperarli.', e.message));
      }
      const after = await G.contentTree(wt);
      return { target, before, changes: r.changes, skipped: r.skipped, exact: after === target.tree };
    }));
  } finally { claim.release(); }
}

// Toglie tutti i punti di una task (quando la task si toglie).
async function removeAll(repo, taskId) {
  for (const c of await list(repo, taskId)) await G.git(repo, ['update-ref', '-d', c.ref, c.commit], { allowFail: true });
}

// Il motivo per cui ora non si torna a un punto perché l'agente sta lavorando, o null. t: la task del modello del pannello.
function agentWorking(t, termAlive) {
  return termAlive && t.st === 'run' && !t.idleMin ? L('«{0}» sta lavorando adesso: aspetta che finisca il turno (o fermalo), poi riprova.', t.title) : null;
}

// L'agente della task è aperto in un'altra finestra di VS Code (un segno di un altro processo, ancora vivo).
async function agentElsewhere(wt, taskId) { return (await agentMarks(wt, taskId).catch(() => [])).some(j => j.pid !== process.pid); }
module.exports = { MAX, NS, list, create, listWithChanges, restore, removeAll, agentWorking, sessionWorking, sessionWorkingIn, agentDir, markAgent, parseBody, midway, agentElsewhere };
