'use strict';
// Percorsi dentro una riga di comando della shell: i comandi dei test girano con `shell: true` (lib/studio.js
// runCommand), quindi in cmd.exe su Windows e in /bin/sh su Linux e macOS. Una cartella con spazi, apostrofi, &, (, #,
// $ o lettere accentate deve arrivare intera al programma, senza aggiungere comandi né espandere variabili.
// · sh: fra apostrofi, e ogni apostrofo diventa '\'' (dentro gli apostrofi niente si espande);
// · cmd.exe: fra virgolette (& | < > ( ) ^ ' # $ e gli spazi restano lettera); il % chiude e riapre le virgolette
//   ed è preceduto da ^ ("a"^%"b"), così %NOME% non diventa mai una variabile. Le virgolette non possono stare in un
//   nome di file di Windows.
// Pure: la piattaforma si passa per provarle tutte da qualsiasi sistema.

const SAFE_SH = /^[\w./@:+=,-]+$/;
const SAFE_CMD = /^[\w./\\@:+-]+$/; // in cmd.exe = , ; sono separatori

function quote(s, platform = process.platform) {
  s = String(s);
  if (/[\0\r\n]/.test(s)) throw new Error('control character in a shell argument');
  if (platform === 'win32') {
    if (s && SAFE_CMD.test(s)) return s;
    if (s.includes('"')) throw new Error('double quote in a Windows path');
    return `"${s.replace(/%/g, '"^%"')}"`;
  }
  if (s && SAFE_SH.test(s)) return s;
  return `'${s.replace(/'/g, "'\\''")}'`;
}

// Una cartella relativa che comincia con «-» sembrerebbe un'opzione a cd di sh e a npm («cd -app»): «./-app».
// In cmd.exe «cd -app» va già bene: lì resta com'era (stessi comandi salvati di prima).
const dirArg = (rel, platform = process.platform) => (platform !== 'win32' && /^-/.test(String(rel)) ? `./${rel}` : String(rel));

// «cd <cartella> && <comando>», con la cartella protetta.
const inDir = (rel, command, platform = process.platform) => (command && rel ? `cd ${quote(dirArg(rel, platform), platform)} && ${command}` : command);

// Una parola della shell a partire da i: pezzi senza virgolette, '…', "…" (con \" \\ \$ \` di sh) e, solo per cmd.exe
// (platform 'win32'), ^x. In sh ^ è una lettera. Restituisce { value, end } oppure null se la parola è vuota o ha
// virgolette non chiuse.
function readWord(s, i, platform = process.platform) {
  const caret = platform === 'win32';
  let v = '', any = false;
  while (i < s.length && !/[\s&|;<>]/.test(s[i])) {
    const ch = s[i];
    if (ch === "'") { const j = s.indexOf("'", i + 1); if (j < 0) return null; v += s.slice(i + 1, j); i = j + 1; any = true; continue; }
    if (ch === '"') {
      let j = i + 1;
      for (; j < s.length && s[j] !== '"'; j++) { if (s[j] === '\\' && /["\\$`]/.test(s[j + 1] || '')) j++; v += s[j]; }
      if (j >= s.length) return null;
      i = j + 1; any = true; continue;
    }
    if ((ch === '\\' || (caret && ch === '^')) && i + 1 < s.length && !/\s/.test(s[i + 1]) && (ch === '^' || /['"\\$`&|;<>()# ]/.test(s[i + 1]))) { v += s[i + 1]; i += 2; any = true; continue; }
    v += ch; i++; any = true;
  }
  return any ? { value: v, end: i } : null;
}

// «cd <cartella> && <resto>» → { rel, rest }, null se il comando non comincia così.
function parseCd(command, platform = process.platform) {
  const c = String(command || '').trim();
  const m = /^cd(?:\s+\/d)?\s+/i.exec(c);
  if (!m) return null;
  const w = readWord(c, m[0].length, platform);
  if (!w) return null;
  const after = /^\s*&&\s*/.exec(c.slice(w.end));
  if (!after) return null;
  return { rel: w.value, rest: c.slice(w.end + after[0].length) };
}

module.exports = { quote, inDir, dirArg, parseCd, readWord };
