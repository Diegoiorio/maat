'use strict';
// «Apri la pull request»: invia il ramo della task al remote e apre su GitHub una pull request verso il ramo di
// partenza, con la descrizione preparata da Maat Studio (lib/review.js, prDescription). Una PR già aperta per quel ramo
// si riusa, mai un doppione.
// Ogni chiamata di rete passa da una sola funzione (deps.request): i test ne mettono una finta, mai la rete.
// Il token: GH_TOKEN/GITHUB_TOKEN, l'helper di credenziali di git, oppure `gh auth token`; va solo a api.github.com,
// non si registra e non compare nei messaggi (redact). Con un'URL dell'API sostituita (MAAT_STUDIO_GH_API, per i
// test) le credenziali vere non si chiedono mai.
const { execFile } = require('./proc'); // anche un gh .cmd/.bat su Windows
const path = require('path');
const G = require('./git');
const S = require('./studio');
const GI = require('./issues');
const { L, LE } = require('../media/i18n');

const API = 'https://api.github.com';
const apiBase = () => (process.env.MAAT_STUDIO_GH_API || API).replace(/\/+$/, '');

class PrError extends Error { constructor(code, message, fix = '') { super(fix ? `${message} ${fix}` : message); this.code = code; this.fix = fix; this.user = true; } }

// Toglie dai testi il token e le credenziali scritte nelle URL (https://utente:segreto@host).
function redact(s, token) {
  let x = String(s == null ? '' : s).replace(/(https?:\/\/)[^\s/@]+@/gi, '$1***@');
  if (token && token.length >= 4) x = x.split(token).join('***');
  return x.replace(/\b(gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,})\b/g, '***');
}

// ---------- rete (una sola funzione) ----------
function httpRequest(method, url, { headers = {}, body } = {}) {
  const mod = url.startsWith('http://') ? require('http') : require('https');
  const data = body == null ? null : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = mod.request(url, { method, headers: { ...headers, ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) }, timeout: 30000 }, res => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', c => { b += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch { /* non JSON */ } resolve({ status: res.statusCode, json: j, headers: res.headers }); });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

// ---------- credenziali ----------
function run(exe, args, { cwd, input, env } = {}) {
  return new Promise(resolve => {
    let child;
    try {
      child = execFile(exe, args, { cwd, windowsHide: true, timeout: 15000, env: { ...process.env, ...(env || {}) } }, (err, stdout) => resolve(err ? null : String(stdout || '')));
    } catch { return resolve(null); }
    if (child.stdin) { child.stdin.on('error', () => {}); child.stdin.end(input || ''); }
  });
}
async function findToken(cwd) {
  if (apiBase() !== API) return process.env.MAAT_STUDIO_GH_TOKEN || null; // API finta: mai le credenziali vere
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN']) if (process.env[k]) return process.env[k].trim();
  const cred = await run('git', ['credential', 'fill'], { cwd, input: 'protocol=https\nhost=github.com\n\n', env: { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
  const m = cred && /^password=(.+)$/m.exec(cred);
  if (m) return m[1].trim();
  const exe = process.env.MAAT_STUDIO_GH || 'gh';
  if (exe === 'off') return null;
  const t = await run(exe, ['auth', 'token'], { cwd, env: { GH_PROMPT_DISABLED: '1' } });
  return t && t.trim() ? t.trim() : null;
}

// ---------- remote ----------
// { owner, repo, remote, url } del remote GitHub del progetto; errori chiari se non c'è un remote o non è GitHub.
async function target(repo, remote) {
  const names = (await G.out(repo, ['remote']).catch(() => '')).split(/\r?\n/).filter(Boolean);
  if (!names.length || (remote && !names.includes(remote))) throw new PrError('no-remote', L('Il progetto non ha un repository remoto.'), L('Collegalo a GitHub (per esempio «Pubblica ramo» nel Controllo del codice sorgente di VS Code), poi riprova.'));
  const gh = await GI.remoteRepo(repo, remote || undefined);
  if (!gh) throw new PrError('not-github', L('Il remote del progetto non è su GitHub.'), L('Le pull request si aprono solo su github.com: per GitLab o altri servizi apri la richiesta dal loro sito.'));
  return gh;
}

// ---------- push ----------
function pushError(stderr, token) {
  const s = String(stderr || '');
  if (/protected branch|GH006|pre-receive hook declined/i.test(s)) return new PrError('protected', L('Il remote ha rifiutato l\'invio: il ramo è protetto.'), L('Rinomina il ramo della task o chiedi a chi amministra il repository di togliere la protezione.'));
  if (/non-fast-forward|fetch first|\[rejected\]/i.test(s)) return new PrError('rejected', L('Il remote ha rifiutato l\'invio: il ramo lì ha commit che qui non ci sono.'), L('Porta prima quei commit nella task (git pull nel suo worktree), poi riprova.'));
  if (/Authentication failed|could not read Username|terminal prompts disabled|Permission denied|403|401/i.test(s)) return new PrError('auth', L('Il remote non accetta le credenziali di git.'), L('Accedi a GitHub con git (o con gh auth login) e riprova.'));
  if (/Could not resolve host|unable to access|Connection (refused|timed out)|timed out/i.test(s)) return new PrError('network', L('Il remote non risponde.'), L('Controlla la connessione e riprova.'));
  const tail = redact(s, token).trim().split(/\r?\n/).filter(Boolean).slice(-3).join(' ');
  return new PrError('push', L('Invio del ramo non riuscito: {0}', tail || '?'));
}
async function push(cwd, remote, branch) {
  const r = await G.git(cwd, ['push', '--porcelain', '-u', remote, `refs/heads/${branch}:refs/heads/${branch}`], { allowFail: true, env: { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } });
  if (r.code !== 0) throw pushError(`${r.stderr || ''}\n${r.stdout || ''}`);
  return true;
}

// ---------- API ----------
const repoPath = gh => `repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}`;
function headers(token) {
  const h = { 'User-Agent': 'maat-studio', Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}
const prOf = j => ({ number: j.number, url: j.html_url || '', title: String(j.title || ''), draft: !!j.draft, state: j.merged_at ? 'merged' : j.state === 'closed' ? 'closed' : 'open' });
const ghMessage = j => [j && j.message, ...((j && Array.isArray(j.errors) ? j.errors : []).map(e => (e && (e.message || e.code)) || ''))].filter(Boolean).join(' · ');

function apiError(r, gh, base, token) {
  const msg = redact(ghMessage(r.json), token);
  if (r.status === 401) return new PrError('auth', L('GitHub ha rifiutato le credenziali.'), L('Rinnova l\'accesso (gh auth login, o il token salvato in git) e riprova.'));
  if (r.status === 403 || r.status === 429) {
    if (r.headers && r.headers['x-ratelimit-remaining'] === '0') return new PrError('rate', L('Limite di richieste a GitHub raggiunto.'), L('Riprova più tardi.'));
    return new PrError('forbidden', L('GitHub nega il permesso di aprire pull request su {0}/{1}.', gh.owner, gh.repo), L('Serve un accesso con il permesso di scrittura sulle pull request (token con «repo» o «Pull requests: write»).'));
  }
  if (r.status === 404) return new PrError('not-found', L('{0}/{1} non si trova su GitHub, o le credenziali non lo vedono.', gh.owner, gh.repo), L('Controlla il remote e di avere accesso al repository.'));
  if (r.status === 422) {
    if (/no commits between/i.test(msg)) return new PrError('empty', L('Nessuna differenza fra il ramo della task e {0}: non c\'è niente da proporre.', base));
    if (/base/i.test(msg) && /invalid|not found|does not exist/i.test(msg)) return new PrError('base', L('Il ramo di partenza «{0}» non esiste su GitHub.', base), L('Invialo prima (Invia nel pannello del progetto), poi riprova.'));
    if (/already exists/i.test(msg)) return new PrError('exists', L('Su GitHub c\'è già una pull request per questo ramo.'));
    return new PrError('invalid', L('GitHub non accetta la pull request: {0}', msg || '422'));
  }
  return new PrError('unexpected', L('Risposta inattesa da GitHub (stato {0}){1}', r.status, msg ? `: ${msg}` : '.'));
}

async function call(deps, method, apiPath, token, gh, base, body) {
  let r;
  try { r = await deps.request(method, `${apiBase()}/${apiPath}`, { headers: headers(token), body }); }
  catch (e) { throw new PrError('network', L('GitHub non risponde ({0}).', redact(e.message, token)), L('Controlla la connessione e riprova.')); }
  return r;
}

// La PR aperta che ha questo ramo come head, se c'è.
async function findOpen(deps, gh, branch, token, base) {
  const r = await call(deps, 'GET', `${repoPath(gh)}/pulls?state=open&head=${encodeURIComponent(`${gh.owner}:${branch}`)}&per_page=10`, token, gh, base);
  if (r.status !== 200 || !Array.isArray(r.json)) throw apiError(r, gh, base, token);
  const hit = r.json.find(p => p && p.head && p.head.ref === branch) || r.json[0];
  return hit ? prOf(hit) : null;
}

// Il corpo della PR: la descrizione, con «Refs #n» se la task viene da un'Issue (una volta sola).
function prBody(description, issue) {
  const md = String(description || '').trim();
  const n = issue && Number(issue.number);
  return n > 0 && !new RegExp(`\\bRefs #${n}\\b`).test(md) ? `${md}\n\nRefs #${n}\n` : `${md}\n`;
}

// t: { title, branch, base, worktree, issue }. o: { remote, draft, body, commitDirty: bool }.
// deps: { request, token, log }. Restituisce { pr, reused, gh }.
async function openPullRequest(repo, t, o = {}, deps = {}) {
  const d = { request: httpRequest, token: findToken, log: () => {}, ...deps };
  if (!t.branch) throw new PrError('no-branch', L('La task non ha un ramo da proporre.'));
  const base = t.base;
  const gh = await target(repo, o.remote);
  const token = await d.token(repo);
  if (!token) throw new PrError('no-credentials', L('Non trovo credenziali per GitHub.'), L('Accedi con gh auth login, oppure salva un token in git (helper di credenziali), poi riprova.'));
  try {
    const cwd = t.worktree || repo;
    if (o.commitDirty && t.worktree) {
      await G.git(t.worktree, ['add', '-A']);
      await G.git(t.worktree, ['commit', '-m', t.title, ...(t.request ? ['-m', `Richiesta: ${t.request}`] : []), ...(t.issue && t.issue.number ? ['-m', `Refs #${t.issue.number}`] : [])]);
    }
    d.log(L('Invio il ramo {0} a {1}', t.branch, gh.remote));
    await push(cwd, gh.remote, t.branch).catch(e => { throw e instanceof PrError ? e : pushError(e.message, token); });
    const existing = await findOpen(d, gh, t.branch, token, base);
    if (existing) { d.log(L('Pull request già aperta: #{0}', existing.number)); return { pr: existing, reused: true, gh }; }
    const body = { title: t.title, head: t.branch, base, body: prBody(o.body, t.issue), draft: !!o.draft, maintainer_can_modify: true };
    const r = await call(d, 'POST', `${repoPath(gh)}/pulls`, token, gh, base, body);
    if (r.status === 201 && r.json && r.json.number) { d.log(L('Pull request aperta: #{0}', r.json.number)); return { pr: prOf(r.json), reused: false, gh }; }
    const err = apiError(r, gh, base, token);
    if (err.code === 'exists') { const again = await findOpen(d, gh, t.branch, token, base); if (again) return { pr: again, reused: true, gh }; }
    throw err;
  } catch (e) {
    if (e instanceof PrError) { e.message = redact(e.message, token); throw e; }
    throw new PrError('unexpected', redact(e.message, token));
  }
}

// ---------- in VS Code ----------
// Ultima PR aperta per ogni task, nella cartella di Maat Studio (per il pannello, anche dopo un riavvio).
async function prFile(repo, taskId) { return path.join(await S.home(repo), 'pulls', `${taskId}.json`); }
async function lastPr(repo, taskId) { return S.readJson(await prFile(repo, taskId), null); }
async function attach(p) { for (const t of p.tasks || []) t.pr = await lastPr(p.repo, t.id).catch(() => null); }

// deps: { vscode, post, busy, refresh, out, setLinks(repo, taskId, prs), description(p, t), isDirty(wt), request?, token? }
function host(deps) {
  const { vscode, post } = deps;
  const log = s => deps.out && deps.out.appendLine(s);

  async function open(p, t) {
    if (t.merged || t.st === 'merged') throw new PrError('merged', L('«{0}» è già unita: la pull request non serve più.', t.title));
    const sy = p.sync || {};
    const gh = await target(p.repo, sy.remote || undefined);
    const dirty = t.worktree ? await deps.isDirty(t.worktree).catch(() => false) : false;
    const settings = await S.loadSettings(p.repo);
    let draft = !!settings.prDraft;
    if (!settings.prNoConfirm) {
      const B_OPEN = L('Apri la pull request'), B_DRAFT = L('Apri come bozza'), B_ALWAYS = L('Apri e non chiedere più per questo progetto');
      const detail = L('Invio il ramo {0} al remote «{1}» ({2}/{3} su GitHub) e apro una pull request verso {4}, con la descrizione preparata da Maat Studio.', t.branch, gh.remote, gh.owner, gh.repo, t.base) +
        (dirty ? ` ${L('Le modifiche non ancora in un commit vengono prima salvate in un commit sul ramo.')}` : '') +
        `\n\n${L('Esce da questo computer: chi ha accesso al repository lo vedrà.')}`;
      const pick = await vscode.window.showWarningMessage(L('Aprire la pull request di «{0}»?', t.title), { modal: true, detail }, B_OPEN, B_DRAFT, B_ALWAYS);
      if (!pick) return null;
      draft = pick === B_DRAFT;
      if (pick === B_ALWAYS) { const s = await S.loadSettings(p.repo); s.prNoConfirm = true; s.prDraft = false; await S.saveSettings(p.repo, s); }
    }
    const body = deps.description(p, t);
    const r = await deps.busy(L('Apro la pull request…'), () => openPullRequest(p.repo, t, { remote: gh.remote, draft, body, commitDirty: dirty }, { log, ...(deps.request ? { request: deps.request } : {}), ...(deps.token ? { token: deps.token } : {}) }));
    S.writeJson(await prFile(p.repo, t.id), { ...r.pr, at: Date.now() });
    deps.setLinks(p.repo, t.id, [{ number: r.pr.number, title: r.pr.title, url: r.pr.url, state: r.pr.state, how: 'branch' }]);
    await S.logEvent(p.repo, { type: 'push', task: t.id, title: t.title, ...(r.reused ? LE('Pull request #{0} aggiornata', r.pr.number) : LE('Pull request #{0} aperta', r.pr.number)) });
    if (/^https:\/\/github\.com\//.test(r.pr.url)) await vscode.env.openExternal(vscode.Uri.parse(r.pr.url));
    const text = r.reused ? L('Ramo inviato: la pull request #{0} era già aperta e ora ha le ultime modifiche.', r.pr.number) : r.pr.draft ? L('Pull request #{0} aperta come bozza.', r.pr.number) : L('Pull request #{0} aperta.', r.pr.number);
    post({ type: 'toast', text, ms: 7000 });
    if (settings.prNoConfirm) {
      const B_ASK = L('Chiedi di nuovo la prossima volta');
      vscode.window.showInformationMessage(L('{0} Aperta senza chiedere, come scelto per questo progetto.', text), B_ASK).then(async b => {
        if (b !== B_ASK) return;
        const s = await S.loadSettings(p.repo); delete s.prNoConfirm; delete s.prDraft; await S.saveSettings(p.repo, s);
      }, () => {});
    }
    await deps.refresh();
    return r;
  }

  // gli errori previsti diventano avvisi con la correzione (UserError), non errori interni
  const guarded = async (p, t) => {
    try { return await open(p, t); } catch (e) { if (e instanceof PrError && deps.UserError) { const u = new deps.UserError(e.message); u.code = e.code; throw u; } throw e; }
  };
  return { open: guarded };
}

module.exports = { PrError, redact, httpRequest, findToken, target, push, openPullRequest, prBody, findOpen, apiError, lastPr, attach, host, API };
