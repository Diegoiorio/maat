'use strict';
// La voce nei campi: quale microfono usare, come registrare, come trascrivere. Niente dipendenze: solo Node e i programmi
// del sistema (PowerShell su Windows; sox, arecord o ffmpeg altrove).
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const DICTATION = {
  claude: { label: 'Claude', long: 'il microfono di Claude Code (account claude.ai)' },
  openai: { label: 'OpenAI', long: 'la trascrizione di OpenAI (gpt-transcribe, con la tua chiave API)' },
  windows: { label: 'Windows', long: 'la dettatura di Windows (Win+H)' },
  vscode: { label: 'VS Code', long: 'la dettatura di VS Code, in un editor accanto' },
};

// Quale microfono usare. setting: auto | claude | openai | windows | vscode.
// In automatico segue il motore di default: Claude → microfono di Claude; Codex → OpenAI. Se quello non si può usare,
// la riserva è la dettatura di Windows (su Windows) o quella di VS Code (altrove).
// claudeOk: true / false / null (non ancora noto: si prova). openaiKey: c'è una chiave.
function pickDictation({ setting = 'auto', engine = 'claude', claudeOk = null, openaiKey = false, platform = process.platform } = {}) {
  const spare = platform === 'win32' ? 'windows' : 'vscode';
  const why = (id, w) => ({ id, label: DICTATION[id].label, why: w, spare });
  if (setting === 'windows' && platform !== 'win32') return why('vscode', 'la dettatura di Windows c\'è solo su Windows');
  if (setting === 'claude') return claudeOk === false ? why(spare, 'il microfono di Claude non è pronto (serve Claude Code con l\'account claude.ai)') : why('claude', 'scelto da te');
  if (setting === 'openai') return why('openai', openaiKey ? 'scelto da te' : 'scelto da te: manca la chiave API');
  if (setting === 'windows' || setting === 'vscode') return why(setting, 'scelto da te');
  if (engine === 'codex') return openaiKey ? why('openai', 'segue il motore: Codex → OpenAI') : why(spare, 'segue Codex, ma manca la chiave API di OpenAI: uso la riserva');
  return claudeOk === false ? why(spare, 'il microfono di Claude non è pronto: uso la riserva') : why('claude', 'segue il motore: Claude');
}

// ---------- Windows: un aiutante PowerShell sempre pronto (registra e preme Win+H senza ritardi) ----------
const WIN_HELPER = [
  '$ErrorActionPreference = "Continue"',
  'Add-Type -Namespace MaatVoce -Name W -MemberDefinition @"',
  '[DllImport("winmm.dll", CharSet = CharSet.Unicode)] public static extern int mciSendString(string c, System.Text.StringBuilder r, int l, IntPtr h);',
  '[DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);',
  '"@',
  'function Say($t) { [Console]::Out.WriteLine($t); [Console]::Out.Flush() }',
  'function Mci($c) { $sb = New-Object System.Text.StringBuilder 256; return [MaatVoce.W]::mciSendString($c, $sb, 256, [IntPtr]::Zero) }',
  'function WinH { [MaatVoce.W]::keybd_event(0x5B,0,0,[UIntPtr]::Zero); [MaatVoce.W]::keybd_event(0x48,0,0,[UIntPtr]::Zero); [MaatVoce.W]::keybd_event(0x48,0,2,[UIntPtr]::Zero); [MaatVoce.W]::keybd_event(0x5B,0,2,[UIntPtr]::Zero) }',
  'Say "READY"',
  'while ($true) {',
  '  $l = [Console]::In.ReadLine()',
  '  if ($l -eq $null -or $l -eq "quit") { [void](Mci "close maat"); break }',
  '  if ($l -eq "winh") { WinH; Say "OK winh"; continue }',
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
  const die = e => { dead = e || new Error('il processo è uscito'); for (const w of waiters.splice(0)) w.rej(dead); };
  child.on('error', die); child.on('exit', c => die(new Error(`il processo è uscito (${c})`)));
  const next = (ms = 15000) => lines.length ? Promise.resolve(lines.shift()) : dead ? Promise.reject(dead) : new Promise((res, rej) => {
    const w = { res: v => { clearTimeout(t); res(v); }, rej: e => { clearTimeout(t); rej(e); } };
    const t = setTimeout(() => { waiters = waiters.filter(x => x !== w); rej(new Error('nessuna risposta in tempo')); }, ms);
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
  if (first !== 'READY') { h.kill(); throw new Error(`l'aiutante della voce non è partito (${first})`); }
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
    if (r !== 'REC') throw new Error(`il microfono non si apre (${r}): controlla in Impostazioni → Privacy → Microfono che le app desktop possano usarlo`);
    return {
      async stop() { const s = await h.ask('save ' + out, 15000); if (s !== 'SAVED') throw new Error(`registrazione non salvata (${s})`); return checkWav(out); },
      cancel() { h.ask('cancel', 5000).catch(() => {}); },
    };
  }
  const r = unixRecorder(out);
  if (!r) throw new Error('per registrare serve sox (oppure arecord o ffmpeg): installalo e riprova');
  const child = cp.spawn(r.cmd, r.args, { stdio: 'ignore' });
  let failed = null;
  const exited = new Promise(res => { child.on('exit', res); child.on('error', e => { failed = e; res(); }); });
  await new Promise(res => setTimeout(res, 150));
  if (failed) throw new Error(`il registratore (${path.basename(r.cmd)}) non parte: ${failed.code || failed.message}`);
  if (child.exitCode !== null) throw new Error(`il registratore (${path.basename(r.cmd)}) si è fermato subito: c'è un microfono?`);
  return {
    async stop() { child.kill('SIGINT'); await Promise.race([exited, new Promise(res => setTimeout(res, 4000))]); return checkWav(out); },
    cancel() { child.kill('SIGKILL'); },
  };
}
function checkWav(out) {
  let st; try { st = fs.statSync(out); } catch { throw new Error('la registrazione non c\'è'); }
  if (st.size < MIN_WAV) throw new Error('registrazione vuota: il microfono non ha mandato audio');
  return out;
}

// ---------- Trascrivere con OpenAI ----------
const OPENAI_URL = 'https://api.openai.com/v1/audio/transcriptions';
async function transcribeOpenAI(file, key, { url = process.env.MAAT_STUDIO_OPENAI_URL || OPENAI_URL, model = 'gpt-transcribe', languages = [], prompt = '', fetchImpl = globalThis.fetch } = {}) {
  if (!key) throw new Error('manca la chiave API di OpenAI');
  if (typeof fetchImpl !== 'function') throw new Error('questa versione di VS Code non ha fetch: aggiorna VS Code');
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
    if (res.status === 401) throw new Error('la chiave API di OpenAI non è valida');
    if (res.status === 429) throw new Error(`OpenAI rifiuta per limiti o credito: ${msg}`);
    throw new Error(`OpenAI ha risposto ${res.status}: ${msg}`);
  }
  const text = j && typeof j.text === 'string' ? j.text : raw;
  return text.trim();
}

module.exports = { DICTATION, pickDictation, record, transcribeOpenAI, winHelper, stopHelper, lineProcess, WIN_HELPER, OPENAI_URL };
