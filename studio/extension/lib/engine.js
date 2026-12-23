'use strict';
// Il motore che lavora nei terminali delle task e delle specifiche: Claude Code (predefinito) oppure Codex.
// Qui stanno solo le differenze fra i due; il resto di Maat Studio (git, worktree, pannello, unioni) è lo stesso.
// Puro: nessun processo avviato, per i test.
const fs = require('fs');
const path = require('path');
const { L } = require('../media/i18n');

const MAAT_REPO = 'Diegoiorio/maat';
const win = () => process.platform === 'win32';

const ENGINES = {
  claude: {
    id: 'claude', label: 'Claude Code', short: 'Claude', ext: 'anthropic.claude-code', setting: 'claudePath',
    account: 'claude.ai', get loginTitle() { return L('Accesso a Claude'); }, maatMin: '2.1.0', voice: true,
    bin: () => (win() ? ['claude.exe', 'claude'] : ['claude']),
  },
  codex: {
    id: 'codex', label: 'Codex', short: 'Codex', ext: 'openai.chatgpt', setting: 'codexPath',
    account: 'ChatGPT', get loginTitle() { return L('Accesso a ChatGPT'); }, maatMin: '2.2.0', voice: false, // Maat per Codex dalla 2.2.0
    bin: () => (win() ? ['codex.exe'] : ['codex']),
  },
};
const engine = id => ENGINES[id] || ENGINES.claude;

// Il programma nell'estensione VS Code del motore, anche appena installata (prima che la finestra si ricarichi).
// Claude Code lo tiene in resources/native-binary; per Codex il posto non è documentato: si cerca per nome, poco a fondo.
function findBin(dir, names, depth) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) if (e.isFile() && names.includes(e.name)) return path.join(dir, e.name);
  if (depth <= 0) return null;
  for (const e of entries) {
    if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const hit = findBin(path.join(dir, e.name), names, depth - 1);
    if (hit) return hit;
  }
  return null;
}
function bundledBinary(id, extDir) {
  const e = engine(id);
  let names = [];
  try { names = fs.readdirSync(extDir).filter(n => n.toLowerCase().startsWith(e.ext + '-')).sort().reverse(); } catch { return null; }
  for (const n of names) {
    const root = path.join(extDir, n);
    const hit = id === 'claude' ? findBin(path.join(root, 'resources', 'native-binary'), e.bin(), 0) : findBin(root, e.bin(), 4);
    if (hit) return hit;
  }
  return null;
}

// I comandi di Maat: in Claude Code sono /maat:change, /maat:spec, /maat:review; in Codex sono skill del plugin,
// che si chiamano per nome (e con $nome, la menzione di una skill nella CLI di Codex).
function prompt(id, text) {
  if (id !== 'codex') return text;
  const m = /^\/maat:(change|spec|review)\b\s*([\s\S]*)$/.exec(text);
  if (!m) return text;
  const what = m[2].trim();
  return `Usa la skill «${m[1]}» del plugin Maat ($${m[1]})${what ? ` con questa richiesta: ${what}` : ' sulle modifiche di questa cartella.'}`;
}

// Avvio e ripresa. Le task hanno ognuna il proprio worktree: «l'ultima sessione della cartella» è quella giusta.
function taskArgs(id, args) { return id === 'codex' ? args.map(a => prompt('codex', a)) : args; }
// sessionId: la sessione esatta della task. Claude Code: scelta all'avvio (--resume); senza, l'ultima della cartella
// (task vecchie). Codex: quella della task (lib/codex.js); senza, null: mai «--last», che è l'ultima di Codex in
// assoluto, magari di un altro progetto (chi riprende chiede all'utente quale sessione aprire).
function resumeArgs(id, say, sessionId = null) {
  const extra = say ? [say] : [];
  if (id === 'codex') return sessionId ? ['resume', sessionId, ...extra] : null;
  return sessionId ? ['--resume', sessionId, ...extra] : ['--continue', ...extra];
}
// Le bozze girano nella cartella principale: Claude Code ha una sessione per bozza (--session-id); Codex non permette
// di sceglierla all'avvio: la si ritrova dopo (codexId, la prima sessione dopo l'avvio che nomina la bozza); senza, null.
function draftArgs(id, { rel, sessionId, resume, say, codexId = null }) {
  const extra = say ? [say] : [];
  if (id === 'codex') return resume ? (codexId ? ['resume', codexId, ...extra] : null) : [prompt('codex', `/maat:spec ${rel}`)];
  if (resume) return sessionId ? ['--resume', sessionId, ...extra] : ['--continue', ...extra];
  return sessionId ? ['--session-id', sessionId, `/maat:spec ${rel}`] : [`/maat:spec ${rel}`];
}

// Accesso.
const authArgs = id => (id === 'codex' ? ['login', 'status'] : ['auth', 'status', '--json']);
const loginArgs = id => (id === 'codex' ? ['login'] : ['auth', 'login', '--claudeai']);
// r: { ok, code, out, err } di runClaude. Ritorna { known, loggedIn, method }.
function parseAuth(id, r) {
  if (id === 'codex') {
    const text = `${r.out}\n${r.err}`;
    if (/not logged in|logged out|no credentials/i.test(text)) return { known: true, loggedIn: false, method: '' };
    if (r.code === 0 && /logged in/i.test(text)) return { known: true, loggedIn: true, method: /chatgpt/i.test(text) ? 'chatgpt' : /api key/i.test(text) ? 'apikey' : '' };
    if (r.code > 0) return { known: true, loggedIn: false, method: '' }; // risponde, ma non dice di avere un accesso
    return { known: false };
  }
  // JSON su una riga (versioni vecchie) o su più righe (dalla 2.1.3xx): l'intero testo, poi l'ultima riga, poi il blocco {…}
  const out = String(r.out || '').trim();
  const tries = [out, out.split('\n').pop(), (out.match(/\{[\s\S]*\}/) || [''])[0]];
  for (const t of tries) { try { const j = JSON.parse(t); if (j && typeof j === 'object' && 'loggedIn' in j) return { known: true, loggedIn: !!j.loggedIn, method: j.authMethod || '' }; } catch { /* prossimo */ } }
  const m = out.match(/"loggedIn"\s*:\s*(true|false)/);
  if (m) { const am = out.match(/"authMethod"\s*:\s*"([^"]*)"/); return { known: true, loggedIn: m[1] === 'true', method: am ? am[1] : '' }; }
  if (/not logged in|please run .*login/i.test(`${out}\n${r.err || ''}`)) return { known: true, loggedIn: false, method: '' };
  return { known: false };
}

// Installare Maat «per te».
function installMaat(id, claudeSource) {
  const min = engine(id).maatMin;
  if (id === 'codex') return [['plugin', 'marketplace', 'add', MAAT_REPO, '--ref', `v${min}`, '--json'], ['plugin', 'add', 'maat@maat', '--json']];
  return [['plugin', 'marketplace', 'add', claudeSource, '--scope', 'user', '--json'], ['plugin', 'install', 'maat@maat', '--scope', 'user', '--json']];
}
// replace: c'è già un marketplace «maat» che punta altrove (solo Claude Code): va tolto prima di aggiungere quello giusto.
const REMOVE_MAAT = ['plugin', 'marketplace', 'remove', 'maat'];
const installCopy = (id, claudeSource, replace = false) => [...(replace && id === 'claude' ? [REMOVE_MAAT] : []), ...installMaat(id, claudeSource)].map(a => `${id} ${a.filter(x => x !== '--json').join(' ')}`);

// Maat installato in Codex: dall'elenco dei plugin (codex plugin list --json). Il formato non è documentato nei dettagli:
// si cerca un oggetto «maat» con una versione, o in mancanza una riga di testo «maat … 2.2.0».
const listArgs = () => ['plugin', 'list', '--json'];
function parseMaatList(out) {
  let found = null;
  const walk = v => {
    if (found || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach(walk);
    const name = String(v.name || v.id || v.plugin || '');
    if (/^maat(@|$)/i.test(name) && v.enabled !== false) {
      const ver = v.version || (v.manifest && v.manifest.version);
      if (ver) { found = { version: String(ver), scope: 'user' }; return; }
    }
    Object.values(v).forEach(walk);
  };
  try { walk(JSON.parse(out)); } catch {
    const m = /\bmaat(?:@\S+)?\b[^\n]*?\bv?(\d+\.\d+\.\d+)/i.exec(out || '');
    if (m) found = { version: m[1], scope: 'user' };
  }
  return found || {};
}

module.exports = { ENGINES, engine, bundledBinary, prompt, taskArgs, resumeArgs, draftArgs, authArgs, loginArgs, parseAuth, installMaat, installCopy, REMOVE_MAAT, listArgs, parseMaatList, MAAT_REPO };
