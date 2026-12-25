'use strict';
// Revisione di una task: commenti sulle righe da mandare all'agente, e la descrizione della PR pronta da copiare.
// I commenti di una task stanno in un file suo nella cartella di Maat Studio (fuori dal worktree): scritti sotto
// lucchetto (S.updateJson), così due finestre di VS Code non si perdono i commenti a vicenda.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const S = require('./studio');
const { L } = require('../media/i18n');

const MAX_CODE_LINES = 40, MAX_CODE_CHARS = 4000, MAX_TEXT = 4000, KEEP_SENT = 50;

async function reviewFile(repo, taskId) { return path.join(await S.home(repo), 'reviews', `${taskId}.json`); }
const listOf = d => (d && Array.isArray(d.comments) ? d.comments : []);

async function comments(repo, taskId) { return listOf(S.readJson(await reviewFile(repo, taskId), null)); }

// Il frammento citato: al massimo MAX_CODE_LINES righe e MAX_CODE_CHARS caratteri, senza le righe vuote in coda.
function clipCode(code) {
  let lines = String(code || '').replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  const cut = lines.length > MAX_CODE_LINES;
  lines = lines.slice(0, MAX_CODE_LINES);
  let s = lines.join('\n');
  if (s.length > MAX_CODE_CHARS) s = s.slice(0, MAX_CODE_CHARS);
  return cut || s.length < lines.join('\n').length ? `${s}\n…` : s;
}

// c: { file (relativo al worktree, con /), line, endLine (da 1), text, code, side: 'work' | 'base' }. null se il testo è vuoto.
async function addComment(repo, taskId, c) {
  const text = String((c && c.text) || '').trim().slice(0, MAX_TEXT);
  const file = String((c && c.file) || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!text || !file) return null;
  const line = Math.max(1, Number(c.line) || 1), endLine = Math.max(line, Number(c.endLine) || line);
  const item = { id: S.newId('c'), at: Date.now(), file, line, endLine, side: c.side === 'base' ? 'base' : 'work', text, code: clipCode(c.code), sent: null };
  // un rilievo del secondo agente (lib/second-review.js): chi l'ha scritto, la gravità, la revisione d'origine
  // (origin: lo stato rivisto e le righe lì, per riportarle sul codice di adesso)
  if (c.by === 'reviewer') Object.assign(item, { by: 'reviewer', severity: ['high', 'medium', 'low'].includes(c.severity) ? c.severity : 'medium', engine: c.engine || null, reviewId: c.reviewId || null, ...(c.origin && c.origin.tree ? { origin: { tree: String(c.origin.tree), line, endLine } } : {}) });
  S.updateJson(await reviewFile(repo, taskId), { comments: [] }, d => { d.comments = [...listOf(d), item]; return true; });
  return item;
}

// Un commento «in consegna»: preso da un invio partito ma non ancora concluso (in questa o in un'altra finestra). Il
// segno scade dopo LEASE_MS, così una finestra chiusa a metà invio non lo blocca per sempre.
const LEASE_MS = 10 * 60 * 1000;
const leased = (c, now = Date.now()) => !!(c && c.sending && !c.sent && now - (Number(c.sendingAt) || 0) < LEASE_MS);

// Toglie un commento non ancora inviato (né in consegna). true se l'ha tolto.
async function removeComment(repo, taskId, id) {
  let done = false;
  const now = Date.now();
  S.updateJson(await reviewFile(repo, taskId), { comments: [] }, d => {
    const before = listOf(d);
    d.comments = before.filter(c => !(c.id === id && !c.sent && !leased(c, now)));
    done = d.comments.length < before.length;
    return done;
  });
  return done;
}

// La consegna in due tempi, sempre sotto lucchetto (S.updateJson: una finestra per volta, scrittura atomica).
// 1. claim: prende i commenti da inviare e li segna «in consegna» con un gettone suo. Un secondo clic, o un'altra
//    finestra, non li trova più da inviare: non partono due volte.
// 2. confirm: solo quando la riga è arrivata al terminale dell'agente (scritta in un terminale aperto, o passata come
//    primo messaggio alla sessione riaperta) diventano consegnati: sent = ora, delivery = 'terminal' | 'resume'.
//    Maat Studio non può sapere se l'agente li ha letti: «consegnato al terminale» è ciò che si verifica davvero.
//    release: invio annullato o non partito, tornano da inviare.
// I dati di prima (solo sent) restano validi: un commento con sent è consegnato.
async function claim(repo, taskId, now = Date.now()) {
  const token = S.newId('s');
  let taken = [];
  S.updateJson(await reviewFile(repo, taskId), { comments: [] }, d => {
    taken = listOf(d).filter(c => !c.sent && !leased(c, now));
    if (!taken.length) return false;
    for (const c of taken) { c.sending = token; c.sendingAt = now; }
    return true;
  });
  return { token, list: taken.map(c => { const x = { ...c }; delete x.sending; delete x.sendingAt; return x; }) };
}
async function confirm(repo, taskId, token, { how = 'terminal', now = Date.now() } = {}) {
  let n = 0;
  S.updateJson(await reviewFile(repo, taskId), { comments: [] }, d => {
    const all = listOf(d);
    for (const c of all) if (c.sending === token && !c.sent) { c.sent = now; c.delivery = how; delete c.sending; delete c.sendingAt; n++; }
    if (!n) return false;
    const sent = all.filter(c => c.sent);
    d.comments = all.filter(c => !c.sent || sent.indexOf(c) >= sent.length - KEEP_SENT);
    return true;
  });
  return n;
}
// Finché l'invio è aperto (per esempio la scelta della sessione di Codex), il segno «in consegna» si rinnova: non scade
// dopo LEASE_MS sotto un invio ancora vivo. Si scade solo se la finestra si chiude a metà. Restituisce lo stop.
function hold(repo, taskId, token, { every = Number(process.env.MAAT_STUDIO_LEASE_RENEW_MS) || LEASE_MS / 4 } = {}) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      S.updateJson(await reviewFile(repo, taskId), { comments: [] }, d => {
        let n = 0; const now = Date.now();
        for (const c of listOf(d)) if (c.sending === token && !c.sent) { c.sendingAt = now; n++; }
        return n > 0;
      });
    } catch { /* al prossimo giro */ } finally { busy = false; }
  }, every);
  if (timer.unref) timer.unref();
  return () => clearInterval(timer);
}
async function release(repo, taskId, token) {
  S.updateJson(await reviewFile(repo, taskId), { comments: [] }, d => {
    let n = 0;
    for (const c of listOf(d)) if (c.sending === token && !c.sent) { delete c.sending; delete c.sendingAt; n++; }
    return n > 0;
  });
}

// I commenti di ogni task del progetto, per il pannello (t.review).
async function attach(p) {
  for (const t of p.tasks || []) t.review = await comments(p.repo, t.id).catch(() => []);
}

const where = c => `${c.file}:${c.line}${c.endLine > c.line ? `-${c.endLine}` : ''}`;
// Recinto più lungo di ogni fila di backtick nel codice, così il codice citato non chiude il blocco.
function fence(code) { const runs = String(code).match(/`+/g) || []; return '`'.repeat(Math.max(3, ...runs.map(r => r.length + 1))); }
const lang = file => { const m = /\.([a-z0-9]+)$/i.exec(file); return m ? m[1].toLowerCase() : ''; };

// Il messaggio per l'agente, in italiano come gli altri messaggi che Maat Studio gli scrive: un punto per commento,
// con file:riga, il codice citato e la richiesta.
function compose(list, { title = '', base = '' } = {}) {
  const out = [`# Commenti di revisione${title ? ` su «${title}»` : ''}`, '',
    `Ho riletto le modifiche di questa task${base ? ` rispetto a ${base}` : ''} e ho lasciato ${list.length === 1 ? 'un commento' : `${list.length} commenti`}. ` +
    'Per ogni punto applica la richiesta, oppure spiega perché non va fatta; poi rifai i test.', ''];
  list.forEach((c, i) => {
    const rev = c.by === 'reviewer' ? ` · dal revisore, gravità ${{ high: 'alta', medium: 'media', low: 'bassa' }[c.severity] || 'media'}` : '';
    // un rilievo le cui righe sono cambiate dopo la revisione: le righe sono quelle della versione rivista
    const lost = c.unplaced ? ' (righe della versione rivista: il codice è cambiato e non si ritrovano più, cerca il codice citato)' : '';
    out.push(`## ${i + 1}. ${where(c)}${c.side === 'base' ? ` (versione di partenza${base ? `, ${base}` : ''})` : ''}${rev}${lost}`, '');
    if (c.code) { const f = fence(c.code); out.push(`${f}${lang(c.file)}`, c.code, f, ''); }
    out.push(c.text, '');
  });
  return out.join('\n');
}

// Scrive il messaggio nel worktree della task (in .maat/studio/, fuori da git e dall'impronta dei test) e restituisce
// il percorso relativo, con le barre /. Il nome è unico: data e ora al millisecondo, il processo con un contatore e un
// suffisso casuale; il file si crea in modo esclusivo (wx) e, se il nome c'è già, se ne prova un altro. Due messaggi
// nello stesso istante, anche da due finestre, non si sovrascrivono mai.
let msgSeq = 0;
function writeMessage(worktree, md, now = Date.now()) {
  const dir = path.join(worktree, '.maat', 'studio', 'reviews');
  S.guardMeta(path.join(dir, 'x.md'));
  fs.mkdirSync(dir, { recursive: true });
  S.guardMeta(path.join(dir, 'x.md'));
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').replace(/Z$/, '');
  for (let i = 0; i < 50; i++) {
    msgSeq = (msgSeq + 1) % 1679616;
    const name = `${stamp}-${process.pid.toString(36)}${msgSeq.toString(36)}-${crypto.randomBytes(3).toString('hex')}.md`;
    try { fs.writeFileSync(path.join(dir, name), md, { flag: 'wx' }); return `.maat/studio/reviews/${name}`; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  throw new Error(L('Non riesco a creare un file nuovo per i commenti in {0}.', dir));
}

// La riga da scrivere nel terminale dell'agente: una sola riga, che rimanda al file con tutti i commenti.
const sendLine = (n, rel) => `Ho lasciato ${n === 1 ? 'un commento' : `${n} commenti`} di revisione nel pannello di Maat Studio: leggi ${rel}, applica le richieste (o spiega perché no) e rifai i test.`;

// ---------- descrizione della pull request ----------
const cut = (s, n) => { const x = String(s || '').trim(); return x.length > n ? `${x.slice(0, n).trimEnd()}…` : x; };
function suiteLine(x) {
  const r = x.last || {};
  const counts = [r.passed != null ? L('{0} passati', r.passed) : '', r.failed ? L('{0} falliti', r.failed) : ''].filter(Boolean).join(', ');
  const what = !x.enabled ? L('disattivata') : x.state === 'stale' ? L('da rifare: il codice è cambiato dopo l\'ultima esecuzione')
    : !x.last ? L('non eseguita') : x.last.ok ? L('verde su questo codice') : L('rossa su questo codice');
  const icon = !x.enabled ? '–' : x.state === 'stale' ? '⚠️' : !x.last ? '○' : x.last.ok ? '✅' : '❌';
  return `- ${icon} **${x.name}**: ${what}${counts && x.last && x.state !== 'stale' ? ` (${counts})` : ''}${x.onDemand ? ` · ${L('solo a richiesta')}` : ''}${x.command ? ` · \`${x.command}\`` : ''}`;
}

// Markdown pronto da incollare in una pull request, dai dati della task (modello del pannello) e del progetto.
// Niente LLM, niente rete: solo quello che Maat Studio sa già.
function prDescription(t, p = {}) {
  const out = [`## ${t.title}`, ''];
  if (t.summary) out.push(t.summary.trim(), '');
  if (t.hasSpec && t.spec) out.push(`### ${L('Specifica')}`, '', '<details><summary>' + L('Specifica della task') + '</summary>', '', cut(t.spec, 6000), '', '</details>', '');
  else if (t.request) out.push(`### ${L('Richiesta')}`, '', cut(t.request, 3000).split('\n').map(l => `> ${l}`).join('\n'), '');
  const todo = Array.isArray(t.todo) ? t.todo : [];
  if (todo.length) out.push(`### ${L('Piano')}`, '', ...todo.map(x => `- [${x.done ? 'x' : ' '}] ${x.text}`), '');
  const files = (t.files || []).filter(f => !f.planned), st = { A: L('aggiunto'), D: L('cancellato'), M: L('modificato') };
  out.push(`### ${L('File cambiati')} (${files.length} · +${files.reduce((n, f) => n + (f.add || 0), 0)} −${files.reduce((n, f) => n + (f.del || 0), 0)})`, '');
  if (files.length) out.push('| ' + L('File') + ' | | + | − |', '|---|---|--:|--:|', ...files.map(f => `| \`${f.file.replace(/\|/g, '\\|')}\` | ${st[f.status] || st.M} | ${f.add == null ? '–' : f.add} | ${f.add == null ? '–' : f.del || 0} |`));
  else out.push(L('Nessun file cambiato.'));
  out.push('', `### ${L('Test')}`, '');
  const suites = (t.suites || []).filter(x => x.enabled || x.last);
  if (suites.some(x => x.last)) out.push(...suites.map(suiteLine));
  else out.push(L('Nessun test eseguito da Maat Studio su questa task.'));
  if (t.tests && (t.tests.passed != null || t.tests.failed != null)) out.push(`- ${L('Riportati dall\'agente: {0} passati, {1} falliti', t.tests.passed ?? '?', t.tests.failed || 0)}${t.tests.note ? ` · ${t.tests.note}` : ''}`);
  const cb = p.combined, last = cb && cb.last;
  if (last && (last.titles || []).includes(t.title) && last.titles.length > 1) {
    const others = last.titles.filter(x => x !== t.title).map(x => `«${x}»`).join(', ');
    out.push('', `### ${L('Prova insieme')}`, '', `- ${last.ok ? '✅' : '❌'} ${L('Provata insieme a {0}: test {1}.', others, last.ok ? L('verdi') : L('rossi'))}${cb.state === 'stale' ? ` ${L('Il codice è cambiato dopo: la prova va rifatta.')}` : ''}`);
  }
  if (t.issue && t.issue.number) out.push('', `### ${L('Issue collegata')}`, '', `Refs #${t.issue.number}`);
  out.push('', `---`, `_${L('Descrizione preparata da Maat Studio dal ramo {0}.', `\`${t.branch || '?'}\``)}_`, '');
  return out.join('\n');
}

module.exports = { reviewFile, comments, addComment, removeComment, claim, confirm, release, hold, leased, LEASE_MS, attach, compose, writeMessage, sendLine, prDescription, clipCode, where };
