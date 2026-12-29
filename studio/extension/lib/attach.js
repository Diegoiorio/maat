'use strict';
// Allegati: screenshot e file che accompagnano una specifica o una modifica chiesta dopo la prova.
// Stanno sempre sotto .maat/ (escluso da git: non entrano mai nei commit) e si scrivono con le stesse protezioni dei
// metadati (lib/studio.js: mai attraverso un collegamento simbolico). Claude li riceve come elenco di percorsi nella
// specifica e li apre con il suo strumento di lettura (le immagini le vede).
//   bozza:            <principale>/.maat/studio/drafts/<id>/attachments/
//   modifica in arrivo:<principale>/.maat/studio/change-staging/<task>/
//   task:             <worktree>/.maat/studio/attachments/          (dalla specifica)
//                     <worktree>/.maat/studio/changes/<n>/          (dalla modifica n)
const fs = require('fs');
const path = require('path');
const S = require('./studio');

const MAX_FILE = 20 * 1024 * 1024; // un file
const MAX_COUNT = 20;              // file in una cartella di allegati
const THUMB_MAX = 1536 * 1024;     // anteprima nel pannello solo per immagini fino a questa dimensione
const IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };

class AttachError extends Error { constructor(msg) { super(msg); this.code = 'EATTACH'; } }

// Un nome di file sicuro: solo l'ultima parte, senza caratteri vietati su Windows né di controllo, mai «.» o «..»,
// non nascosto, al massimo 100 caratteri (l'estensione resta).
function safeName(name) {
  let n = String(name == null ? '' : name).split(/[\\/]/).pop();
  n = n.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').replace(/\s+/g, ' ').trim(); // eslint-disable-line no-control-regex
  n = n.replace(/^\.+/, '').replace(/[. ]+$/, '');
  if (!n) n = 'allegato';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = '_' + n;
  if (n.length > 100) { const e = path.extname(n).slice(0, 12); n = n.slice(0, 100 - e.length) + e; }
  return n;
}
// Il nome libero in una cartella: «foto.png», poi «foto (2).png», «foto (3).png»… (senza distinguere maiuscole: Windows)
function uniqueName(dir, name, taken = []) {
  const used = new Set([...list(dir).map(x => x.name.toLowerCase()), ...taken.map(x => String(x).toLowerCase())]);
  if (!used.has(name.toLowerCase())) return name;
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  // entro 100 caratteri anche con « (n)»: si accorcia la parte prima dell'estensione
  for (let i = 2; ; i++) { const suf = ` (${i})${ext}`; const c = `${stem.slice(0, Math.max(1, 100 - suf.length)).replace(/[. ]+$/, '')}${suf}`; if (!used.has(c.toLowerCase())) return c; }
}
const ext = name => path.extname(String(name)).slice(1).toLowerCase();
const isImage = name => !!IMAGE[ext(name)];

// I file di una cartella di allegati, in ordine di aggiunta (poi di nome). Cartella assente: nessuno.
function list(dir) {
  let names; try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const name of names) {
    if (name.endsWith('.tmp')) continue;
    let st; try { st = fs.lstatSync(path.join(dir, name)); } catch { continue; }
    if (!st.isFile()) continue;
    out.push({ name, size: st.size, image: isImage(name), at: st.mtimeMs });
  }
  return out.sort((a, b) => a.at - b.at || a.name.localeCompare(b.name)).map(({ at, ...x }) => x); // eslint-disable-line no-unused-vars
}
// Con l'anteprima (data URL) per le immagini piccole: per il pannello, che non legge file del disco.
const THUMBS_TOTAL = 6 * 1024 * 1024; // anteprime in un messaggio, in tutto: oltre, le altre immagini con l'icona
function listWithThumbs(dir) {
  let total = 0;
  return list(dir).map(x => {
    if (!x.image || x.size > THUMB_MAX || total + x.size > THUMBS_TOTAL) return x;
    try { const thumb = `data:${IMAGE[ext(x.name)]};base64,${fs.readFileSync(path.join(dir, x.name)).toString('base64')}`; total += x.size; return { ...x, thumb }; } catch { return x; }
  });
}

// Aggiunge un file (Buffer). Ritorna il nome usato (può cambiare: caratteri vietati, nome già presente).
function add(dir, name, buf) {
  if (!Buffer.isBuffer(buf)) throw new AttachError('invalid data');
  if (buf.length > MAX_FILE) throw new AttachError(tooBig(name));
  if (list(dir).length >= MAX_COUNT) throw new AttachError(tooMany());
  const n = uniqueName(dir, safeName(name));
  S.writeMeta(path.join(dir, n), buf);
  return n;
}
// Copia un file del disco (dal selettore di VS Code o trascinato da Esplora risorse).
function addFile(dir, file) {
  let st; try { st = fs.statSync(file); } catch { throw new AttachError(notFound(file)); }
  if (!st.isFile()) throw new AttachError(notFound(file));
  if (st.size > MAX_FILE) throw new AttachError(tooBig(path.basename(file)));
  return add(dir, path.basename(file), fs.readFileSync(file));
}
// Solo un nome dell'elenco (un file della cartella, mai un percorso).
function remove(dir, name) {
  const n = String(name || '');
  if (!n || /[\\/]/.test(n) || n === '.' || n === '..' || !list(dir).some(x => x.name === n)) return false;
  S.removeMeta(path.join(dir, n));
  return true;
}
function clear(dir) { S.removeMeta(dir, { recursive: true }); }
// Copia tutti gli allegati di src in dst (dst nuova o vuota). Ritorna i nomi copiati; un file sparito si salta.
function copyAll(src, dst) {
  const names = [];
  for (const x of list(src)) {
    try { S.writeMeta(path.join(dst, x.name), fs.readFileSync(path.join(src, x.name))); names.push(x.name); } catch { /* sparito o non leggibile */ }
  }
  return names;
}

// La sezione della richiesta per Claude: i percorsi relativi alla sua cartella di lavoro.
function section(relDir, names) {
  if (!names || !names.length) return '';
  const rel = relDir.replace(/\\/g, '/').replace(/\/+$/, '');
  return ['## Allegati', '',
    'Chi ha scritto la richiesta ha allegato questi file (screenshot, documenti). Aprili con lo strumento di lettura dei file prima di cominciare: le immagini si vedono. Quando il testo dice «(allegato: nome)» o «(attachment: name)», si riferisce al file con quel nome. Sono fuori da git: non vanno committati né spostati.', '',
    ...names.map(n => `- \`${rel}/${n}\``), ''].join('\n');
}
// Toglie da un testo una sezione «## Allegati» (quella che Claude può aver ricopiato nella specifica, con i percorsi
// della bozza): la task riceve la sua, con i percorsi giusti.
function stripSection(md) {
  return String(md || '').replace(/\n## Allegati\n[\s\S]*?(?=\n## |\n# |$)/, '\n').replace(/\n{3,}/g, '\n\n');
}

const { L } = require('../media/i18n');
function tooBig(name) { return L('«{0}» è troppo grande: un allegato può essere al massimo di {1} MB.', name, MAX_FILE / 1024 / 1024); }
function tooMany() { return L('Al massimo {0} allegati: togline uno per aggiungerne altri.', MAX_COUNT); }
function notFound(file) { return L('Il file {0} non si trova o non è un file.', path.basename(String(file))); }

module.exports = { MAX_FILE, MAX_COUNT, THUMB_MAX, AttachError, safeName, uniqueName, isImage, list, listWithThumbs, add, addFile, remove, clear, copyAll, section, stripSection };
