'use strict';
// MAAT-03: l'impronta leggera dell'ambiente in cui gira una prova dei test. Una prova salvata (di riferimento,
// d'integrazione, insieme, la corsa dei test di una task) vale per l'albero git e le suite, ma anche per quello che git
// non porta e che i test usano: le dipendenze installate (node_modules, .venv, venv, vendor, .tox: le prove combinate
// le collegano dal repository, lib/combine.js) e gli interpreti e strumenti trovati nel PATH. L'impronta si calcola al
// momento dell'uso, solo nei punti che decidono (mai a ogni aggiornamento del pannello), con sole letture di metadati:
// - node_modules: i file di stato dei gestori (.package-lock.json, .yarn-state.yml, .yarn-integrity, .modules.yaml,
//   .pnpm/lock.yaml); per ogni pacchetto di primo livello (anche @scope/nome) la sua cartella e le voci al suo primo
//   livello (package.json, index.js, lib/…): mtime, ctime, dimensione, inode. Il ctime non si può rimettere a posto a mano
//   e cambia a ogni scrittura: anche npm, che fissa l'mtime dei file estratti al 1985, lo cambia; un file di ingresso
//   riscritto con lo stesso contenuto e la stessa dimensione si vede lo stesso.
// - .venv, venv: pyvenv.cfg, l'interprete dell'ambiente, e in site-packages le voci di primo livello (cartelle
//   *.dist-info, file .pth e moduli) e, per ogni pacchetto, i file al suo primo livello (__init__.py…).
// - .tox: ogni ambiente (.tox/<env> con pyvenv.cfg) come un venv. tmp/, log/ e .pkg/, che tox rifà a ogni corsa, non
//   si leggono (revisione 3, D1); il pacchetto del progetto, che tox reinstalla a ogni corsa, è una voce volatile.
// - vendor: le voci dei primi due livelli.
// - anche fuori dalla radice (revisione 3, D2): le stesse cartelle nelle sottocartelle del progetto, al più SCAN_DEPTH
//   livelli sotto la radice (app/node_modules, packages/x/.venv, modules/app/apps/web/node_modules), al più SCAN_DIRS
//   cartelle visitate, senza entrare in quelle di sorgenti, build o dipendenze (SCAN_SKIP); vendor solo accanto a un
//   composer.json. Le prove combinate (lib/combine.js) collegano solo le cartelle della radice.
// - strumenti: il primo comando di ogni suite e quelli che sicuramente usa (npm ⇒ node, pytest ⇒ python; un comando
//   sconosciuto come make o uno script ⇒ tutti quelli di TOOLS), il primo trovato nel PATH, con i metadati del file vero
//   (dopo i collegamenti); sistema e architettura.
// L'impronta è fatta di voci (un file di stato, un pacchetto, una voce di site-packages, uno strumento). Quello che una
// suite cambia da sé a ogni corsa appartiene alla corsa, non all'ambiente (revisione 3, cicli 2, 3 e 4): le voci cambiate
// durante due corse di fila della stessa suite sono volatili confermate (settle; se ne salvano solo le chiavi, hash, con
// la scadenza per voce) e i confronti dopo non le guardano. Così tox che reinstalla il pacchetto del progetto, pip
// install -e ., prisma generate, npm ci nel comando dei test non bloccano (la prima volta: subito una corsa in più per
// le prove di riferimento e d'integrazione, lib/attribution.js runSettled; un giro di test in più, tutte le suite, per
// le task; la prova insieme successiva). Un cambiamento fuori dalla corsa, durante (non confermato) o fra la prova e la decisione, la invalida
// (compare); se la voce cambia anche durante la corsa successiva, è presa per volatile (limite).
// Limiti dichiarati: le cartelle di dipendenze più in basso di SCAN_DEPTH o dentro le cartelle saltate, o oltre il
// tetto delle cartelle visitate, non sono controllate; oltre MAX_ENTRIES letture l'ambiente è «non verificabile» (nei
// punti che decidono la prova non vale e l'unione automatica si ferma dopo le ripetizioni, con l'avviso); una voce che
// una suite cambia a ogni corsa (confermata volatile) non è controllata (cambiata anche da fuori, non si vede); Yarn Plug'n'Play
// (.pnp.cjs, .yarn/cache, .yarn/unplugged) non è visto. Di un collegamento che il sistema non sa seguire (su Windows, quelli
// di Linux di una .venv creata in WSL) si vede solo il collegamento (bersaglio scritto e metadati), non ciò a cui punta: un
// aggiornamento di /usr/bin/python3 dentro WSL non cambia l'impronta letta da Windows. Un file modificato più in profondità (node_modules/x/lib/a.js
// riscritto lasciando com'era la cartella lib/) non si vede; le cartelle con il punto (node_modules/.cache, .vite, .bin) sono escluse apposta, perché
// i test stessi ci scrivono; gli ambienti fuori dal repository (virtualenv di poetry o di uv in una cache, pacchetti
// globali), le variabili d'ambiente, i servizi remoti, i database e i container non sono visti da Maat. Per questo le
// prove salvate scadono comunque (lib/attribution.js). Nel file della prova vanno solo impronte (hash) e, come chiavi delle
// parti, i nomi delle cartelle di dipendenze dentro il progetto (app/node_modules: per dire quale è cambiata); mai
// percorsi assoluti, valori o variabili d'ambiente.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

// v2: voci volatili (revisione 3, ciclo 2): le prove salvate con la v1 non si riusano
const ENV_V = 2;
// Cartelle di dipendenze che i test si aspettano e che git non porta (lib/combine.js le collega nelle prove combinate).
const DEP_DIRS = ['node_modules', '.venv', 'venv', 'vendor', '.tox'];
const TOOLS = ['node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'python', 'python3', 'pip', 'pip3', 'pytest', 'uv', 'poetry', 'pipenv', 'tox', 'go', 'cargo', 'rustc', 'java', 'mvn', 'gradle', 'php', 'composer', 'ruby', 'bundle', 'rake', 'dotnet', 'make', 'sh', 'bash'];
const NM_MARKERS = ['.package-lock.json', '.yarn-state.yml', '.yarn-integrity', '.modules.yaml', '.pnpm/lock.yaml'];
// oltre queste letture l'impronta non è «leggera»: ambiente non verificabile (nei punti che decidono si rifà la prova)
const MAX_ENTRIES = Number(process.env.MAAT_STUDIO_ENV_MAX_ENTRIES) || 80000;

const h = s => crypto.createHash('sha1').update(s).digest('hex');
class TooBig extends Error {}

function counter() {
  let n = 0;
  return () => { if (++n > MAX_ENTRIES) throw new TooBig('too many entries'); };
}
// I metadati di un file o di una cartella (seguendo i collegamenti), o «-» se non c'è.
async function meta(p, tick) {
  tick();
  try {
    const s = await fsp.stat(p);
    return `${s.isDirectory() ? 'd' : 'f'}:${Math.round(s.mtimeMs)}:${Math.round(s.ctimeMs)}:${s.isDirectory() ? 0 : s.size}:${s.ino}`;
  } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return '-';
    const l = await unfollowable(p); if (l) return l;
    throw e;
  }
}
// Un collegamento che questo sistema non sa seguire: su Windows, i collegamenti di Linux di un ambiente creato in WSL
// (.venv/bin/python3 -> /usr/bin/python3, lib64 -> lib) danno EACCES a stat e realpath. Conta il collegamento stesso: il suo
// bersaglio e i suoi metadati (cambia se lo si rifà). -> null se non è un collegamento, o se stat lo segue (un collegamento a
// una cartella vera che non si legge, pnpm o npm link), o per un errore passeggero (EMFILE, EIO…): lì resta l'errore
// (ambiente non verificabile).
const NOFOLLOW = new Set(['EACCES', 'EPERM', 'ELOOP', 'EINVAL', 'UNKNOWN']);
async function unfollowable(p) {
  try { await fsp.stat(p); return null; } catch (e) { if (!e || !NOFOLLOW.has(e.code)) return null; }
  let s, to;
  try { s = await fsp.lstat(p); if (!s.isSymbolicLink()) return null; to = await fsp.readlink(p); } catch { return null; }
  return `l:${to}:${Math.round(s.mtimeMs)}:${Math.round(s.ctimeMs)}:${s.ino}`;
}
async function list(dir, tick) {
  tick();
  try { return (await fsp.readdir(dir, { withFileTypes: true })).map(e => e.name).sort(); }
  catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return null;
    // un collegamento a una cartella che non si sa seguire: il suo contenuto non si vede (il collegamento lo contano meta e,
    // per una cartella di dipendenze, fingerprintAll)
    if (await unfollowable(dir)) return null;
    throw e;
  }
}
// a gruppi: tante letture insieme, ma non migliaia di file aperti
async function each(items, fn, width = 64) {
  const out = [];
  for (let i = 0; i < items.length; i += width) out.push(...await Promise.all(items.slice(i, i + width).map(fn)));
  return out;
}
const visible = n => !n.startsWith('.');

// Le voci al primo livello di una cartella (escluse quelle col punto e, se si vuole, le sottocartelle).
async function shallow(dir, tick, { filesOnly = false, skip = () => false } = {}) {
  const names = await list(dir, tick);
  if (!names) return ['-'];
  const lines = await each(names.filter(n => visible(n) && !skip(n)), async n => `${n}=${await meta(path.join(dir, n), tick)}`);
  return filesOnly ? lines.filter(l => !/=d:/.test(l)) : lines;
}

// Ogni funzione di lettura di una cartella di dipendenze → le sue voci { nome: impronta } (i file di stato, ogni
// pacchetto…), o null se la cartella non c'è. Per voce, così una prova può escludere quelle che la sua corsa ha cambiato.
const item = s => h(s).slice(0, 16);
async function nodeModules(dir, tick) {
  const top = await list(dir, tick);
  if (!top) return null;
  const items = {};
  for (const m of NM_MARKERS) items[m] = item(await meta(path.join(dir, ...m.split('/')), tick));
  const pkgs = [];
  for (const n of top.filter(visible)) {
    if (n.startsWith('@')) { for (const s of (await list(path.join(dir, n), tick)) || []) if (visible(s)) pkgs.push(`${n}/${s}`); }
    else pkgs.push(n);
  }
  await each(pkgs, async n => {
    const p = path.join(dir, ...n.split('/'));
    items[n] = item([await meta(p, tick), ...(await shallow(p, tick))].join('\n'));
  }, 16);
  return items;
}

async function pyEnv(dir, tick) {
  const top = await list(dir, tick);
  if (!top) return null;
  const items = {};
  for (const f of ['pyvenv.cfg', 'bin/python', 'bin/python3', 'Scripts/python.exe']) items[f] = item(await meta(path.join(dir, ...f.split('/')), tick));
  const sites = [];
  for (const lib of ['lib', 'lib64', 'Lib']) {
    // lib64 -> lib di una .venv di WSL letta da Windows: non si segue, ma il collegamento conta (solo lì: le impronte
    // già salvate degli altri ambienti restano uguali)
    const l = await unfollowable(path.join(dir, lib)); if (l) items[lib] = item(l);
    const inner = await list(path.join(dir, lib), tick);
    if (!inner) continue;
    if (inner.includes('site-packages')) sites.push(path.join(dir, lib, 'site-packages'));
    for (const v of inner.filter(x => /^python\d/.test(x))) sites.push(path.join(dir, lib, v, 'site-packages'));
  }
  for (const sp of sites) {
    const names = await list(sp, tick);
    if (!names) continue;
    const rel = path.relative(dir, sp).split(path.sep).join('/');
    await each(names.filter(n => visible(n) && n !== '__pycache__'), async n => {
      const p = path.join(sp, n), m = await meta(p, tick);
      // le cartelle dei pacchetti: non la cartella (Python ci crea __pycache__ alla prima importazione), i suoi file
      items[`${rel}/${n}`] = item(!m.startsWith('d:') || /\.(?:dist-info|egg-info|data)$/.test(n) ? m : ['d', ...(await shallow(p, tick, { filesOnly: true }))].join('\n'));
    }, 16);
  }
  return items;
}

// .tox: solo gli ambienti veri (con pyvenv.cfg), ognuno come un venv; tmp/, log/ e le cartelle col punto (.pkg) che
// tox ricrea a ogni corsa non entrano. Nessun ambiente = come assente (la prima corsa che crea solo tmp/ e log/ non cambia
// niente).
async function toxEnvs(dir, tick) {
  const top = await list(dir, tick);
  if (!top) return null;
  const items = {};
  for (const n of top.filter(visible)) {
    const p = path.join(dir, n);
    if ((await meta(path.join(p, 'pyvenv.cfg'), tick)) === '-') continue;
    for (const [k, v] of Object.entries((await pyEnv(p, tick)) || {})) items[`${n}/${k}`] = v;
  }
  return Object.keys(items).length ? items : null;
}

async function generic(dir, tick) {
  const top = await list(dir, tick);
  if (!top) return null;
  const items = {};
  await each(top.filter(visible), async n => {
    const p = path.join(dir, n), m = await meta(p, tick);
    items[n] = item(m.startsWith('d:') ? [m, ...(await shallow(p, tick))].join('\n') : m);
  }, 16);
  return items;
}

// Il primo eseguibile con quel nome nel PATH (con PATHEXT su Windows), come lo troverebbe la shell dei test.
function pathDirs() { return String(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean); }
function exts() { return process.platform === 'win32' ? ['', ...String(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean).map(x => x.toLowerCase())] : ['']; }
// L'elenco dei nomi di una cartella del PATH, tenuto in memoria finché la cartella non cambia (mtime e ctime della
// cartella cambiano quando vi si aggiunge, toglie o rinomina un file): System32 e simili non si rileggono ogni volta.
// I file trovati si leggono sempre (meta), quindi un eseguibile aggiornato sul posto si vede comunque.
const listings = new Map();
async function listing(d, key, tick) {
  tick();
  const s = await fsp.stat(d);
  const stamp = `${s.mtimeMs}:${s.ctimeMs}:${s.ino}`;
  const c = listings.get(d);
  if (c && c.stamp === stamp) return c.set;
  tick();
  const set = new Set((await fsp.readdir(d)).map(key));
  if (listings.size > 200) listings.clear();
  listings.set(d, { stamp, set });
  return set;
}
// Una lettura per cartella del PATH (non una prova per nome, estensione e cartella: con un PATH lungo, o su un disco
// lento, sarebbero migliaia), poi i metadati dei soli file trovati.
async function tools(names, dirs, tick) {
  const win = process.platform === 'win32';
  const key = s => (win ? s.toLowerCase() : s);
  const want = new Map(names.map(n => [n, null]));
  for (const d of dirs) {
    if (![...want.values()].some(v => v === null)) break;
    let entries;
    try { entries = await listing(d, key, tick); } catch { continue; } // cartella assente: come la shell
    for (const [n, v] of want) {
      if (v !== null) continue;
      for (const x of exts()) {
        if (!entries.has(key(n + x))) continue;
        const p = path.join(d, n + x);
        const m = await meta(p, tick);
        if (m === '-' || m.startsWith('d:')) continue;
        let real = p; try { real = await fsp.realpath(p); } catch { /* com'è */ }
        want.set(n, `${n}=${h(real)}:${m}`);
        break;
      }
    }
  }
  return names.map(n => want.get(n) || `${n}=-`);
}
// Gli strumenti da guardare per queste suite: i loro primi comandi e quelli che sicuramente usano (npm ⇒ node, pytest ⇒
// python). Un comando che non si conosce (make, sh, uno script) può usare di tutto: allora tutti quelli di TOOLS. Così
// una suite «npm test» non legge, a ogni impronta, le cartelle del PATH per trenta strumenti che non usa (su Windows, o
// in WSL con il PATH di Windows, ogni cartella costa: la notifica dei test rossi la aspettava, revisione 3, ciclo 2).
const FAMILIES = [
  [['node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno'], ['node']],
  [['python', 'python3', 'pip', 'pip3', 'pytest', 'uv', 'poetry', 'pipenv', 'tox'], ['python', 'python3']],
  [['go'], []], [['cargo', 'rustc'], ['rustc']], [['java', 'mvn', 'gradle'], ['java']], [['php', 'composer'], ['php']],
  [['ruby', 'bundle', 'rake'], ['ruby']], [['dotnet'], []],
];
const NEUTRAL = new Set(['cd', 'export', 'set', 'echo', 'true', 'env']); // «cd web && npm test»
function toolsFor(commands) {
  const cmd = commandTools(commands).filter(n => !NEUTRAL.has(n));
  const fam = n => FAMILIES.find(([members]) => members.includes(n));
  if (!cmd.length || cmd.some(n => !fam(n))) return [...new Set([...TOOLS, ...cmd])].sort();
  return [...new Set(cmd.flatMap(n => [n, ...fam(n)[1]]))].sort();
}
// I primi comandi delle suite («npm test», «pytest -q», «X=1 make check» ⇒ npm, pytest, make).
function commandTools(commands) {
  const out = new Set();
  for (const c of commands || []) {
    for (const part of String(c).split(/&&|\|\||[;|]/)) {
      const words = part.trim().split(/\s+/).filter(w => !/^[A-Za-z_]\w*=/.test(w));
      const w = words[0];
      if (w && /^[\w.+-]+$/.test(w)) out.add(w);
    }
  }
  return [...out];
}

// Le cartelle di dipendenze nelle sottocartelle del progetto (revisione 3, D2): «app/node_modules»,
// «packages/x/.venv»… Una visita in ampiezza (la cartella delle dipendenze al più SCAN_DEPTH livelli sotto la radice), al più SCAN_DIRS cartelle, che non entra nelle
// cartelle col punto, di dipendenze, di build o di sorgenti (dove non si installano dipendenze). → [percorsi relativi]
const SCAN_DEPTH = 5, SCAN_DIRS = Number(process.env.MAAT_STUDIO_ENV_SCAN_DIRS) || 400;
const SUB_DEPS = ['node_modules', '.venv', 'venv', '.tox'];
const SCAN_SKIP = new Set(['node_modules', 'venv', 'vendor', 'dist', 'build', 'out', 'target', 'coverage', '__pycache__', 'site-packages', 'bin', 'obj', 'tmp', 'temp', 'logs', 'src', 'lib', 'test', 'tests', '__tests__', 'spec', 'docs', 'doc', 'assets', 'public', 'static', 'fixtures', '__fixtures__', 'migrations', 'locales', 'images', 'img', 'styles', 'css', 'components', 'pages']);
async function subDeps(root, tick) {
  const found = [];
  let queue = [''], visited = 0;
  for (let depth = 1; depth <= SCAN_DEPTH && queue.length; depth++) {
    const next = [];
    for (const rel of queue) {
      if (visited++ >= SCAN_DIRS) return found;
      let ents;
      try { tick(); ents = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { continue; }
      for (const e of ents) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (rel && (SUB_DEPS.includes(e.name) || (e.name === 'vendor' && ents.some(x => x.name === 'composer.json')))) found.push(r);
        if (e.isDirectory() && visible(e.name) && !SCAN_SKIP.has(e.name)) next.push(r);
      }
    }
    queue = next.sort();
  }
  return found.sort();
}

const depFn = d => { const b = d.split('/').pop(); return b === 'node_modules' ? nodeModules : b === '.venv' || b === 'venv' ? pyEnv : b === '.tox' ? toxEnvs : generic; };

// → { ok: true, v, digest, parts: { runtime, tools, node_modules, .venv, app/node_modules… }, items } o { ok: false, why }.
// parts e digest sono hash; items (le voci di ogni parte, solo in memoria: mai salvate) servono a escludere le voci
// volatili di una prova (settle, compare). Sempre letta adesso: nessuna impronta riusata a tempo (una modifica fatta a
// mano nel frattempo non si vedrebbe).
async function fingerprint(dir, { commands = [] } = {}) {
  return (await fingerprintAll([dir], { commands }))[0];
}
// Più cartelle nella stessa decisione (la task e il repository): una cartella di dipendenze raggiunta da entrambe (la
// task la collega dal repository) e gli strumenti si leggono una volta sola. → [impronta per cartella]
async function fingerprintAll(dirs, { commands = [] } = {}) {
  // revisione 3 (ciclo 15): quando è cominciata la lettura (readAt, mai in un JSON): settle conferma una voce in attesa
  // solo con una corsa la cui impronta iniziale è stata letta dopo che l'attesa è stata registrata
  const readAt = Date.now();
  const names = toolsFor(commands);
  const seen = new Map();
  let toolItems = null;
  const out = [];
  for (const dir of dirs) {
    const tick = counter();
    try {
      const items = { runtime: { os: item(`${process.platform}\n${process.arch}`) } };
      if (!toolItems) { toolItems = {}; for (const l of await tools(names, pathDirs(), tick)) { const i = l.indexOf('='); toolItems[l.slice(0, i)] = item(l.slice(i + 1)); } }
      items.tools = toolItems;
      for (const d of [...DEP_DIRS, ...await subDeps(dir, tick)]) {
        const abs = path.join(dir, ...d.split('/'));
        let real = abs; try { real = await fsp.realpath(abs); } catch { /* assente */ }
        const k = `${depFn(d).name}\n${real}`;
        if (!seen.has(k)) {
          let x = await depFn(d)(abs, tick);
          // la cartella di dipendenze è essa stessa un collegamento che non si sa seguire: conta il collegamento, non
          // «assente» (rifatto verso un'altra cartella, o tolto, l'impronta cambia)
          if (!x) { const l = await unfollowable(abs); if (l) x = { '@link': item(l) }; }
          seen.set(k, x);
        }
        const x = seen.get(k);
        // le cartelle delle sottocartelle compaiono solo se ci sono (una nuova cambia l'impronta, una tolta anche)
        if (x || DEP_DIRS.includes(d)) items[d] = x;
      }
      const fp = withParts({ ok: true, v: ENV_V, items }, []);
      Object.defineProperty(fp, 'readAt', { value: readAt, enumerable: false });
      out.push(fp);
    } catch (e) {
      out.push({ ok: false, why: e instanceof TooBig ? 'too-big' : 'unreadable' });
    }
  }
  return out;
}

// La chiave salvata di una voce volatile: un hash (parte e nome), mai il percorso in chiaro.
const vkey = (part, name) => h(`${part}\n${name}`).slice(0, 12);
// parts e digest di un'impronta senza le voci volatili: una parte senza voci rimaste è «absent» (le sottocartelle
// così sparite non compaiono, come quelle assenti).
function stableParts(items, vol) {
  const parts = {};
  for (const part of Object.keys(items).sort()) {
    const x = items[part];
    const rest = x ? Object.keys(x).filter(n => !vol.has(vkey(part, n))).sort() : [];
    if (!rest.length) { if (DEP_DIRS.includes(part) || part === 'tools' || part === 'runtime') parts[part] = 'absent'; continue; }
    parts[part] = h(rest.map(n => `${n}=${x[n]}`).join('\n')).slice(0, 16);
  }
  return parts;
}
function withParts(fp, volatile) {
  const parts = stableParts(fp.items, new Set(volatile));
  Object.defineProperty(fp, 'items', { value: fp.items, enumerable: false }); // mai in un JSON
  return Object.assign(fp, { parts, digest: h(JSON.stringify(parts)).slice(0, 24) });
}

// Quello che si salva con una prova: solo hash (parts, digest; le chiavi delle voci volatili, hash anch'esse).
// volAt: per ogni voce volatile [istante in cui una corsa l'ha cambiata l'ultima volta, prima di questa prova; parte]
function brief(fp) { return fp && fp.ok ? { v: fp.v, digest: fp.digest, parts: { ...fp.parts }, ...(fp.volatile && fp.volatile.length ? { volatile: [...fp.volatile], volAt: { ...(fp.volAt || {}) } } : {}) } : null; }

// Le chiavi (hash) delle voci diverse fra due impronte.
function changedKeys(env0, env1) {
  const out = new Set();
  for (const part of new Set([...Object.keys(env0.items), ...Object.keys(env1.items)])) {
    const a = env0.items[part] || {}, b = env1.items[part] || {};
    for (const n of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[n] !== b[n]) out.add(vkey(part, n));
  }
  return out;
}
// Il brief di un'impronta senza le voci vol (volatili per la prova); vat: voce → istante dell'ultimo cambiamento in una
// corsa (senza: adesso).
function briefWithout(fp, vol, vat = {}) {
  const volatile = [...vol].sort();
  const parts = stableParts(fp.items, vol);
  const partOf = {};
  for (const part of Object.keys(fp.items)) for (const n of Object.keys(fp.items[part] || {})) { const k = vkey(part, n); if (vol.has(k)) partOf[k] = part; }
  const now = Date.now();
  const volAt = Object.fromEntries(volatile.map(k => [k, [Number(vat[k]) || now, partOf[k] || '?']]));
  return brief({ ok: true, v: ENV_V, parts, digest: h(JSON.stringify(parts)).slice(0, 24), volatile, volAt });
}

// Voci volatili CONFERMATE (revisione 3, ciclo 3). Quello che una suite cambia da sé a ogni corsa (tox che reinstalla il
// pacchetto del progetto, pip install -e ., prisma generate, npm ci nel comando dei test) appartiene alla corsa, non
// all'ambiente. Ma una voce cambiata durante UNA corsa può averla cambiata anche qualcun altro nel frattempo (npm in un
// terminale, un'altra finestra): la prima volta la corsa non vale (come un ambiente cambiato durante la corsa) e la voce
// resta «in attesa»; se alla corsa successiva della stessa suite (o della stessa prova) cambiano ancora le stesse voci, è
// la suite a cambiarle: volatili confermate, ricordate per il repository e la suite (solo hash, VOL_MAX_MS, ENV_V) e
// escluse dai confronti; se non cambiano più, erano un cambiamento da fuori e la nuova corsa vale con l'ambiente nuovo.
// Solo le voci CONFERMATE si escludono, e valgono oltre la corsa che le ha viste cambiare (revisione 3, cicli 4 e 5). Una
// voce IN ATTESA non esclude mai niente: la corsa che la vede non vale. Nel giro dei test di una task, le voci cambiate
// durante una suite la cui corsa vale (dunque confermate) si tolgono anche dalle altre suite dello stesso giro, alla fine
// del giro e in qualunque ordine (widen, in extension.js runTests); una corsa che non vale non toglie niente alle altre.
// Ogni voce confermata scade VOL_MAX_MS dopo l'ultima volta che l'ha cambiata una corsa
// (non dopo l'ultima corsa): se la suite smette di cambiarla, torna controllata.
const VOL_MAX_MS = 7 * 24 * 3600 * 1000;
const skey = k => h(String(k)).slice(0, 12);
const HKEY = /^[0-9a-f]{12}$/;
const fresh7 = at => { const age = Date.now() - Number(at); return age >= 0 && age <= VOL_MAX_MS; };
// → { [chiave della suite]: { confirmed: { voce: at }, pending: [voci], at } }; scadute e malformate tolte
function readVol(file) {
  let j = null; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* niente */ }
  const out = {};
  if (!j || j.v !== ENV_V || j.f !== 2 || !j.suites || typeof j.suites !== 'object') return out;
  for (const [k, e] of Object.entries(j.suites)) {
    if (!e || typeof e !== 'object') continue;
    const confirmed = {};
    if (e.confirmed && typeof e.confirmed === 'object' && !Array.isArray(e.confirmed)) for (const [x, at] of Object.entries(e.confirmed)) if (HKEY.test(x) && fresh7(at)) confirmed[x] = Number(at);
    const pending = fresh7(e.at) && Array.isArray(e.pending) ? e.pending.filter(x => HKEY.test(x)) : [];
    if (Object.keys(confirmed).length || pending.length) out[k] = { confirmed, pending, at: Number(e.at) || 0 };
  }
  return out;
}
function writeVol(file, suites) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
    fs.writeFileSync(tmp, JSON.stringify({ v: ENV_V, f: 2, suites }));
    fs.renameSync(tmp, file);
  } catch { /* senza memoria: la volta dopo la conferma si rifà */ }
}
// L'ambiente di una corsa (o di una prova) dalle impronte prima (env0) e dopo (env1). file: dove si ricordano le voci
// (accanto alle prove); own: la suite (o l'insieme delle suite) di questa corsa; all: le suite le cui voci CONFERMATE
// valgono anche qui. → { env: brief con volatile | null (non vale), moved: [voci in attesa], seen: [voci cambiate
// durante la corsa] }. Lettura e scrittura della memoria sono sincrone (nessuna attesa in mezzo).
function settle(file, own, all, env0, env1) {
  if (!(env0 && env0.ok && env0.items && env1 && env1.ok && env1.items)) return { env: null, moved: [], seen: [] };
  const changed = changedKeys(env0, env1);
  const st = readVol(file);
  const ok = skey(own), keys = [...new Set([own, ...(all || [])].map(skey))];
  const confirmed = new Set(keys.flatMap(k => (st[k] ? Object.keys(st[k].confirmed) : [])));
  const mine = st[ok] || { confirmed: {}, pending: [], at: 0 };
  const now = Date.now();
  let dirty = false;
  // una voce confermata cambiata di nuovo durante una corsa: riconfermata, la sua scadenza riparte
  for (const k of keys) for (const x of changed) if (st[k] && x in st[k].confirmed) { st[k].confirmed[x] = now; dirty = true; }
  const fresh = [...changed].filter(k => !confirmed.has(k)).sort();
  let valid = true;
  // revisione 3 (ciclo 15): conferma solo una corsa la cui impronta iniziale è stata letta DOPO che l'attesa è stata
  // registrata: due corse sovrapposte (la chiave è della suite o della prova, comune a più task e prove) che vedono lo
  // stesso cambiamento da fuori non si confermano a vicenda; la seconda non vale, come la prima
  const after = Number(env0.readAt) >= mine.at;
  if (!fresh.length) { if (mine.pending.length) { mine.pending = []; dirty = true; } }
  else if (after && fresh.every(k => mine.pending.includes(k))) { for (const x of fresh) mine.confirmed[x] = now; mine.pending = []; dirty = true; }
  // ciclo 16: le stesse voci già in attesa, viste da una corsa cominciata prima: non conferma e non vale, ma l'attesa resta
  // quella registrata (mine.at invariato), così la prossima corsa cominciata dopo la conferma; riscriverla a ogni corsa
  // sovrapposta (due task della stessa suite tox) lasciava le catene sfasate, senza conferma mai
  else if (fresh.every(k => mine.pending.includes(k))) valid = false;
  else { mine.pending = fresh; mine.at = now; valid = false; dirty = true; }
  if (dirty) {
    if (Object.keys(mine.confirmed).length || mine.pending.length) st[ok] = mine; else delete st[ok];
    writeVol(file, st);
  }
  if (!valid) return { env: null, moved: mine.pending, seen: [...changed] };
  const vat = {};
  for (const k of keys) if (st[k]) for (const [x, at] of Object.entries(st[k].confirmed)) vat[x] = Math.max(vat[x] || 0, at);
  for (const x of fresh) vat[x] = now;
  return { env: briefWithout(env1, new Set([...confirmed, ...fresh]), vat), moved: [], seen: [...changed] };
}
// Il brief di una corsa valida (env, da settle) con in più le voci extra volatili (quelle cambiate durante le altre suite
// dello stesso giro); fp: la sua impronta di fine corsa (env1). Senza voci nuove, env com'è.
function widen(env, fp, extra) {
  if (!env || !fp || !fp.items) return env;
  const vol = new Set([...(env.volatile || []), ...(extra || [])]);
  if (vol.size === (env.volatile || []).length) return env;
  const vat = Object.fromEntries(Object.entries(env.volAt || {}).map(([k, v]) => [k, Array.isArray(v) ? v[0] : 0]));
  return briefWithout(fp, vol, vat);
}

// La prova salvata (saved = brief) vale ancora per l'ambiente di adesso (now = fingerprint)? Le voci volatili della
// prova non contano; tutto il resto sì (cambiato fuori dalla corsa, fra la prova e la decisione = la prova non vale).
// → { ok, reason: unverifiable | missing | changed, changed: [parti] }
function compare(saved, now) {
  if (!now || !now.ok) return { ok: false, reason: 'unverifiable', changed: [] };
  if (!saved || typeof saved !== 'object' || saved.v !== ENV_V || typeof saved.digest !== 'string') return { ok: false, reason: 'missing', changed: [] };
  const vol = Array.isArray(saved.volatile) ? saved.volatile : [];
  // revisione 3 (ciclo 15): una voce volatile vale per questa prova solo VOL_MAX_MS dopo l'ultima volta che una corsa
  // l'aveva cambiata (prima della prova); poi va controllata di nuovo, ma la prova non ne ha il valore: non vale più
  const va = saved.volAt && typeof saved.volAt === 'object' ? saved.volAt : {};
  const gone = vol.filter(x => !(Array.isArray(va[x]) && fresh7(va[x][0])));
  if (gone.length) return { ok: false, reason: 'changed', changed: [...new Set(gone.map(x => (Array.isArray(va[x]) && typeof va[x][1] === 'string' ? va[x][1] : '?')))] };
  const np = vol.length && now.items ? stableParts(now.items, new Set(vol)) : now.parts;
  if (saved.digest === h(JSON.stringify(np)).slice(0, 24)) return { ok: true, changed: [] };
  const sp = saved.parts && typeof saved.parts === 'object' ? saved.parts : {};
  const changed = Object.keys({ ...sp, ...np }).filter(k => sp[k] !== np[k]);
  return { ok: false, reason: 'changed', changed: changed.length ? changed : ['?'] };
}

module.exports = { fingerprint, fingerprintAll, brief, settle, widen, compare, commandTools, DEP_DIRS, ENV_V, SCAN_DEPTH, SCAN_DIRS, MAX_ENTRIES };
