'use strict';
// La voce nei campi: quale microfono usare, come registrare, come trascrivere. Niente dipendenze: solo Node e i programmi
// del sistema (PowerShell su Windows; sox, arecord o ffmpeg altrove).
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { L } = require('../media/i18n');

const DICTATION = {
  browser: { get label() { return L('Dal vivo'); }, get long() { return L('la finestrella «Microfono di Maat» (Chrome o Edge): il testo compare mentre parli'); } },
  claude: { label: 'Claude', get long() { return L('il microfono di Claude Code (account claude.ai)'); } },
  openai: { label: 'OpenAI', get long() { return L('la trascrizione di OpenAI (gpt-transcribe, con la tua chiave API)'); } },
  windows: { label: 'Windows', get long() { return L('la dettatura di Windows (Win+H)'); } },
  vscode: { label: 'VS Code', get long() { return L('la dettatura di VS Code, in un editor accanto'); } },
};

// Quale microfono usare. setting: auto | claude | openai | windows | vscode.
// In automatico segue il motore di default: Claude → microfono di Claude; Codex → OpenAI. Se quello non si può usare,
// la riserva è la dettatura di Windows (su Windows) o quella di VS Code (altrove).
// claudeOk: true / false / null (non ancora noto: si prova). openaiKey: c'è una chiave.
// browserOk: c'è Chrome o Edge per la finestrella dal vivo, che in automatico ha la precedenza (si vede il testo mentre si parla).
function pickDictation({ setting = 'auto', engine = 'claude', claudeOk = null, openaiKey = false, browserOk = false, platform = process.platform } = {}) {
  const spare = platform === 'win32' ? 'windows' : 'vscode';
  const why = (id, w) => ({ id, label: DICTATION[id].label, why: w, spare });
  if (setting === 'windows' && platform !== 'win32') return why('vscode', L('la dettatura di Windows c\'è solo su Windows'));
  if (setting === 'claude') return claudeOk === false ? why(spare, L('il microfono di Claude non è pronto (serve Claude Code con l\'account claude.ai)')) : why('claude', L('scelto da te'));
  if (setting === 'openai') return why('openai', openaiKey ? L('scelto da te') : L('scelto da te: manca la chiave API'));
  if (setting === 'browser') return browserOk ? why('browser', L('scelto da te')) : why(spare, L('serve Chrome o Edge per la finestrella'));
  if (setting === 'windows' || setting === 'vscode') return why(setting, L('scelto da te'));
  if (browserOk) return why('browser', L('in automatico: il testo compare mentre parli'));
  if (engine === 'codex') return openaiKey ? why('openai', L('segue il motore: Codex → OpenAI')) : why(spare, L('segue Codex, ma manca la chiave API di OpenAI: uso la riserva'));
  return claudeOk === false ? why(spare, L('il microfono di Claude non è pronto: uso la riserva')) : why('claude', L('segue il motore: Claude'));
}

// ---------- Windows: un aiutante PowerShell sempre pronto (registra e preme Win+H senza ritardi) ----------
const WIN_HELPER = [
  '$ErrorActionPreference = "Continue"',
  'Add-Type -Namespace MaatVoce -Name W -MemberDefinition @"',
  '[DllImport("winmm.dll", CharSet = CharSet.Unicode)] public static extern int mciSendString(string c, System.Text.StringBuilder r, int l, IntPtr h);',
  '[DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);',
  '[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);',
  '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);',
  '[DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);',
  '"@',
  'function Say($t) { [Console]::Out.WriteLine($t); [Console]::Out.Flush() }',
  'function Mci($c) { $sb = New-Object System.Text.StringBuilder 256; return [MaatVoce.W]::mciSendString($c, $sb, 256, [IntPtr]::Zero) }',
  'function WinH { [MaatVoce.W]::keybd_event(0x5B,0,0,[UIntPtr]::Zero); [MaatVoce.W]::keybd_event(0x48,0,0,[UIntPtr]::Zero); [MaatVoce.W]::keybd_event(0x48,0,2,[UIntPtr]::Zero); [MaatVoce.W]::keybd_event(0x5B,0,2,[UIntPtr]::Zero) }',
  'Say "READY"',
  'while ($true) {',
  '  $l = [Console]::In.ReadLine()',
  '  if ($l -eq $null -or $l -eq "quit") { [void](Mci "close maat"); break }',
  '  if ($l -eq "winh") { WinH; Say "OK winh"; continue }',
  // la finestrella «Microfono di Maat» in primo piano (top, topmove: anche in basso a destra) o di nuovo normale (untop);
  // la finestra appena aperta può arrivare dopo qualche istante: si cerca per 8 s
  '  if ($l -match "^(top|topmove|untop) (.+)$") {',
  '    $op = $Matches[1]; $t = $Matches[2]; $w = [IntPtr]::Zero',
  '    for ($i = 0; $i -lt 80 -and $w -eq [IntPtr]::Zero; $i++) { $w = [MaatVoce.W]::FindWindow([NullString]::Value, $t); if ($w -eq [IntPtr]::Zero) { Start-Sleep -Milliseconds 100 } }',
  '    if ($w -eq [IntPtr]::Zero) { Say "ERR top window not found"; continue }',
  '    $z = if ($op -eq "untop") { [IntPtr](-2) } else { [IntPtr](-1) }',
  '    if ($op -eq "topmove") { $x = [MaatVoce.W]::GetSystemMetrics(0) - 480; $y = [MaatVoce.W]::GetSystemMetrics(1) - 400; [void][MaatVoce.W]::SetWindowPos($w, $z, $x, $y, 0, 0, 0x0051) }',
  '    else { [void][MaatVoce.W]::SetWindowPos($w, $z, 0, 0, 0, 0, 0x0053) }',
  '    Say "OK $op"; continue',
  '  }',
  '  if ($l -eq "rec") {',
  '    [void](Mci "close maat")',
  '    $e = Mci "open new type waveaudio alias maat"',
  '    if ($e -ne 0) { Say "ERR open $e"; continue }',
  '    [void](Mci "set maat time format ms bitspersample 16 channels 1 samplespersec 16000 bytespersec 32000 alignment 2")',
  '    $e = Mci "record maat"',
  '    if ($e -ne 0) { Say "ERR record $e"; [void](Mci "close maat"); continue }',
  '    Say "REC"; continue',
  '  }',
  '  if ($l.StartsWith("save ")) {',
  '    $f = $l.Substring(5)',
  '    [void](Mci "stop maat")',
  '    $e = Mci ("save maat `"" + $f + "`"")',
  '    [void](Mci "close maat")',
  '    if ($e -ne 0) { Say "ERR save $e" } else { Say "SAVED" }',
  '    continue',
  '  }',
  '  if ($l -eq "cancel") { [void](Mci "stop maat"); [void](Mci "close maat"); Say "CANCELLED"; continue }',
  '}',
  '',
].join('\r\n');

// Un processo che parla a righe: send(cmd) e poi aspetta la prima riga che risponde (OK/REC/SAVED/ERR…).
function lineProcess(cmd, args, opts = {}) {
  const child = cp.spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...opts });
  let buf = '', waiters = [], lines = [], dead = null;
  const onLine = l => { const w = waiters.shift(); if (w) w.res(l); else lines.push(l); };
  child.stdout.on('data', d => { buf += d.toString('utf8'); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1); if (l) onLine(l); } });
  child.stderr.on('data', () => {});
  const die = e => { dead = e || new Error(L('il processo è uscito')); for (const w of waiters.splice(0)) w.rej(dead); };
  child.on('error', die); child.on('exit', c => die(new Error(L('il processo è uscito ({0})', c))));
  const next = (ms = 15000) => lines.length ? Promise.resolve(lines.shift()) : dead ? Promise.reject(dead) : new Promise((res, rej) => {
    const w = { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } };
    const t = setTimeout(() => { waiters = waiters.filter(x => x !== w); rej(new Error(L('nessuna risposta in tempo'))); }, ms);
    waiters.push(w);
  });
  return {
    child, next,
    alive: () => !dead,
    async ask(line, ms) { if (dead) throw dead; child.stdin.write(line + '\n'); return next(ms); },
    kill() { try { child.stdin.end('quit\n'); } catch { /* già chiuso */ } setTimeout(() => { try { child.kill(); } catch { /* già uscito */ } }, 1500); },
  };
}

let helper = null;
async function winHelper(dir) {
  if (helper && helper.alive()) return helper;
  fs.mkdirSync(dir, { recursive: true });
  const ps1 = path.join(dir, 'aiutante-voce.ps1');
  fs.writeFileSync(ps1, '\uFEFF' + WIN_HELPER);
  const h = lineProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1]);
  const first = await h.next(20000);
  if (first !== 'READY') { h.kill(); throw new Error(L('l\'aiutante della voce non è partito ({0})', first)); }
  helper = h;
  return h;
}
function stopHelper() { if (helper) { helper.kill(); helper = null; } }

// ---------- Registrare un file WAV (16 kHz, mono) ----------
// Restituisce { stop(): Promise<file>, cancel() }. Su Windows con l'aiutante; altrove con sox, arecord o ffmpeg.
// MAAT_STUDIO_REC_CMD (per le prove): un comando che riceve il file come ultimo argomento e si ferma con SIGINT.
function whichSync(cmd) {
  const dirs = String(process.env.PATH || '').split(path.delimiter);
  return dirs.some(d => { try { return fs.statSync(path.join(d, cmd)).isFile(); } catch { return false; } });
}
function unixRecorder(out) {
  if (process.env.MAAT_STUDIO_REC_CMD) return { cmd: process.env.MAAT_STUDIO_REC_CMD, args: [out] };
  if (whichSync('sox')) return { cmd: 'sox', args: ['-q', '-d', '-r', '16000', '-c', '1', '-b', '16', out] };
  if (process.platform === 'linux' && whichSync('arecord')) return { cmd: 'arecord', args: ['-q', '-f', 'S16_LE', '-r', '16000', '-c', '1', out] };
  if (whichSync('ffmpeg')) return { cmd: 'ffmpeg', args: ['-loglevel', 'quiet', '-y', '-f', process.platform === 'darwin' ? 'avfoundation' : 'pulse', '-i', process.platform === 'darwin' ? ':0' : 'default', '-ac', '1', '-ar', '16000', out] };
  return null;
}
const MIN_WAV = 44 + 3200; // intestazione + un decimo di secondo

async function record(out, { dir } = {}) {
  try { fs.unlinkSync(out); } catch { /* non c'era */ }
  if (process.platform === 'win32' && !process.env.MAAT_STUDIO_REC_CMD) {
    const h = await winHelper(dir || path.dirname(out));
    const r = await h.ask('rec', 8000);
    if (r !== 'REC') throw new Error(L('il microfono non si apre ({0}): controlla in Impostazioni → Privacy → Microfono che le app desktop possano usarlo', r));
    return {
      async stop() { const s = await h.ask('save ' + out, 15000); if (s !== 'SAVED') throw new Error(L('registrazione non salvata ({0})', s)); return checkWav(out); },
      cancel() { h.ask('cancel', 5000).catch(() => {}); },
    };
  }
  const r = unixRecorder(out);
  if (!r) throw new Error(L('per registrare serve sox (oppure arecord o ffmpeg): installalo e riprova'));
  const child = cp.spawn(r.cmd, r.args, { stdio: 'ignore' });
  let failed = null;
  const exited = new Promise(res => { child.on('exit', res); child.on('error', e => { failed = e; res(); }); });
  await new Promise(res => setTimeout(res, 150));
  if (failed) throw new Error(L('il registratore ({0}) non parte: {1}', path.basename(r.cmd), failed.code || failed.message));
  if (child.exitCode !== null) throw new Error(L('il registratore ({0}) si è fermato subito: c\'è un microfono?', path.basename(r.cmd)));
  return {
    async stop() { child.kill('SIGINT'); await Promise.race([exited, new Promise(res => setTimeout(res, 4000))]); return checkWav(out); },
    cancel() { child.kill('SIGKILL'); },
  };
}
function checkWav(out) {
  let st; try { st = fs.statSync(out); } catch { throw new Error(L('la registrazione non c\'è')); }
  if (st.size < MIN_WAV) throw new Error(L('registrazione vuota: il microfono non ha mandato audio'));
  return out;
}

// ---------- Trascrivere con OpenAI ----------
const OPENAI_URL = 'https://api.openai.com/v1/audio/transcriptions';
async function transcribeOpenAI(file, key, { url = process.env.MAAT_STUDIO_OPENAI_URL || OPENAI_URL, model = 'gpt-transcribe', languages = [], prompt = '', fetchImpl = globalThis.fetch } = {}) {
  if (!key) throw new Error(L('manca la chiave API di OpenAI'));
  if (typeof fetchImpl !== 'function') throw new Error(L('questa versione di VS Code non ha fetch: aggiorna VS Code'));
  const send = async withLang => {
    const fd = new FormData();
    fd.append('file', new Blob([fs.readFileSync(file)], { type: 'audio/wav' }), 'voce.wav');
    fd.append('model', model);
    if (withLang) for (const l of languages) fd.append('languages[]', l);
    if (prompt) fd.append('prompt', prompt);
    return fetchImpl(url, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd, signal: AbortSignal.timeout(60000) });
  };
  let res = await send(languages.length > 0);
  // se il campo delle lingue non piace, si riprova senza: la lingua la riconosce da sé
  if (res.status === 400 && languages.length) res = await send(false);
  const raw = await res.text();
  let j = null; try { j = JSON.parse(raw); } catch { /* non è JSON */ }
  if (!res.ok) {
    const msg = j && j.error && j.error.message ? j.error.message : raw.slice(0, 200);
    if (res.status === 401) throw new Error(L('la chiave API di OpenAI non è valida'));
    if (res.status === 429) throw new Error(L('OpenAI rifiuta per limiti o credito: {0}', msg));
    throw new Error(L('OpenAI ha risposto {0}: {1}', res.status, msg));
  }
  const text = j && typeof j.text === 'string' ? j.text : raw;
  return text.trim();
}

module.exports = { DICTATION, pickDictation, record, transcribeOpenAI, winHelper, stopHelper, lineProcess, WIN_HELPER, OPENAI_URL };
