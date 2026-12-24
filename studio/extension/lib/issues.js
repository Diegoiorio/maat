'use strict';
// Issue di GitHub: elenca quelle aperte di un progetto, per farne una task o una specifica, e trova le pull request
// collegate (linkedPulls). Solo lettura, niente sincronizzazione.
// Prima la CLI `gh` (se c'è ed è autenticata), poi l'API REST pubblica. Il token, se serve, viene soltanto
// dall'helper di credenziali di git, solo per api.github.com, e non si scrive mai da nessuna parte.
// Per i test: MAAT_STUDIO_GH = un gh finto (o 'off' per saltarlo), MAAT_STUDIO_GH_API = un'URL base al posto
// di https://api.github.com (con un'URL sostituita il token non si chiede mai).
const { execFile } = require('./proc'); // anche un gh .cmd/.bat su Windows
const G = require('./git');
const { L } = require('../media/i18n');

const API = 'https://api.github.com';
const LIMIT = 50;

// owner/repo da un'URL di remote GitHub (https, ssh, scp-like); null se non è GitHub.
function parseRemote(url) {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[^@/\s]+@)?github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(String(url || '').trim());
  return m ? { owner: m[1], repo: m[2] } : null;
}

async function remoteRepo(repo, remote) {
  const remotes = remote ? [remote] : (await G.out(repo, ['remote']).catch(() => '')).split(/\r?\n/).filter(Boolean);
  for (const r of remotes) {
    const url = await G.out(repo, ['remote', 'get-url', r]).catch(() => '');
    const gh = parseRemote(url);
    if (gh) return { ...gh, remote: r };
  }
  return null;
}

const labelNames = ls => (Array.isArray(ls) ? ls : []).map(l => (typeof l === 'string' ? l : l && l.name)).filter(Boolean);
const norm = i => ({ number: i.number, title: String(i.title || '').trim(), body: String(i.body || '').trim(), labels: labelNames(i.labels), url: i.url || i.html_url || '' });

function viaGh(cwd, slug) {
  const exe = process.env.MAAT_STUDIO_GH || 'gh';
  if (exe === 'off') return Promise.resolve(null);
  return new Promise(resolve => {
    execFile(exe, ['issue', 'list', '--repo', slug, '--state', 'open', '--json', 'number,title,body,labels,url', '--limit', String(LIMIT)], { cwd, windowsHide: true, timeout: 30000, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: '1' } }, (err, stdout) => {
      if (err) return resolve(null); // gh assente, non autenticato o in errore: si prova l'API
      try { const j = JSON.parse(stdout); resolve(Array.isArray(j) ? j.map(norm) : null); } catch { resolve(null); }
    });
  });
}

// Il token di github.com dall'helper di credenziali di git, senza chiedere niente a nessuno. Mai registrato.
function gitToken(cwd) {
  return new Promise(resolve => {
    const child = execFile('git', ['credential', 'fill'], { cwd, windowsHide: true, timeout: 10000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } }, (err, stdout) => {
      if (err) return resolve(null);
      const m = /^password=(.+)$/m.exec(String(stdout));
      resolve(m ? m[1].trim() : null);
    });
    child.stdin.on('error', () => {});
    child.stdin.end('protocol=https\nhost=github.com\n\n');
  });
}

function getJson(url, token) {
  const mod = url.startsWith('http://') ? require('http') : require('https');
  const headers = { 'User-Agent': 'maat-studio', Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  return new Promise((resolve, reject) => {
    const req = mod.get(url, { headers, timeout: 20000 }, res => {
      let b = ''; res.setEncoding('utf8');
      res.on('data', c => { b += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch { /* non JSON */ } resolve({ status: res.statusCode, json: j, remaining: res.headers['x-ratelimit-remaining'] }); });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

// GET di un percorso dell'API REST (senza la base), con gli errori tradotti in un messaggio da mostrare.
async function restGet(cwd, gh, apiPath) {
  const base = (process.env.MAAT_STUDIO_GH_API || API).replace(/\/+$/, '');
  const token = base === API ? await gitToken(cwd) : null; // il token va solo a GitHub
  let r;
  try { r = await getJson(`${base}/${apiPath}`, token); }
  catch (e) { throw new Error(L('GitHub non risponde ({0}). Controlla la connessione, oppure installa e autentica la CLI gh.', e.message)); }
  if (r.status === 404) throw new Error(L('{0}/{1} non si trova su GitHub, o è privato: autentica la CLI gh (gh auth login) oppure accedi a GitHub con git.', gh.owner, gh.repo));
  if (r.status === 401) throw new Error(L('GitHub ha rifiutato le credenziali salvate in git: autentica la CLI gh (gh auth login).'));
  if (r.status === 403 || r.status === 429) throw new Error(r.remaining === '0' ? L('Limite di richieste a GitHub raggiunto: riprova più tardi, oppure autentica la CLI gh.') : L('GitHub ha negato l\'accesso alle Issue di {0}/{1}.', gh.owner, gh.repo));
  if (r.status !== 200 || !Array.isArray(r.json)) throw new Error(L('Risposta inattesa da GitHub (stato {0}).', r.status));
  return r.json;
}

const repoPath = gh => `repos/${encodeURIComponent(gh.owner)}/${encodeURIComponent(gh.repo)}`;

async function viaApi(cwd, gh) {
  const list = await restGet(cwd, gh, `${repoPath(gh)}/issues?state=open&per_page=${LIMIT}`);
  return list.filter(i => i && !i.pull_request).map(norm); // l'API mette anche le pull request fra le Issue
}

// Lo stesso percorso con `gh api` (le credenziali di gh); null se gh manca, non è autenticato o sbaglia.
function ghApi(cwd, apiPath) {
  const exe = process.env.MAAT_STUDIO_GH || 'gh';
  if (exe === 'off') return Promise.resolve(null);
  return new Promise(resolve => {
    execFile(exe, ['api', apiPath], { cwd, windowsHide: true, timeout: 30000, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: '1' } }, (err, stdout) => {
      if (err) return resolve(null);
      try { const j = JSON.parse(stdout); resolve(Array.isArray(j) ? j : null); } catch { resolve(null); }
    });
  });
}
async function getList(cwd, gh, apiPath) {
  const j = await ghApi(cwd, apiPath);
  return j ? { list: j, via: 'gh' } : { list: await restGet(cwd, gh, apiPath), via: 'api' };
}

const prState = (state, mergedAt) => (mergedAt ? 'merged' : state === 'closed' ? 'closed' : 'open');

// Le pull request collegate: quelle che citano l'Issue (eventi «cross-referenced» della sua timeline) e, se il
// ramo della task è pubblicato sul remote, quelle che hanno quel ramo come head. Solo lettura, a richiesta.
// { prs: [{ number, title, url, state: 'open'|'closed'|'merged', how: 'issue'|'branch' }], via, published }
async function linkedPulls(repo, { issue, branch, remote } = {}) {
  const gh = await remoteRepo(repo, remote);
  if (!gh) throw new Error(L('Il progetto non ha un repository remoto su GitHub.'));
  const prs = new Map();
  let via = null;
  const add = pr => { if (pr.url && !prs.has(pr.url)) prs.set(pr.url, pr); };
  if (Number.isInteger(issue) && issue > 0) {
    const r = await getList(repo, gh, `${repoPath(gh)}/issues/${issue}/timeline?per_page=100`);
    via = r.via;
    for (const e of r.list) {
      const s = e && e.event === 'cross-referenced' && e.source && e.source.issue;
      if (s && s.pull_request) add({ number: s.number, title: String(s.title || ''), url: s.html_url || '', state: prState(s.state, s.pull_request.merged_at), how: 'issue' });
    }
  }
  const published = !!branch && await G.out(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/${gh.remote}/${branch}`]).then(() => true, () => false);
  if (published) {
    const r = await getList(repo, gh, `${repoPath(gh)}/pulls?state=all&head=${encodeURIComponent(`${gh.owner}:${branch}`)}`);
    via = via || r.via;
    for (const p of r.list) if (p) add({ number: p.number, title: String(p.title || ''), url: p.html_url || '', state: prState(p.state, p.merged_at), how: 'branch' });
  }
  return { prs: [...prs.values()].sort((a, b) => b.number - a.number), via, published, owner: gh.owner, repo: gh.repo };
}

// { issues, via: 'gh'|'api', owner, repo }; errore con un messaggio da mostrare se non si riesce.
async function listIssues(repo, { remote } = {}) {
  const gh = await remoteRepo(repo, remote);
  if (!gh) throw new Error(L('Il progetto non ha un repository remoto su GitHub.'));
  const slug = `${gh.owner}/${gh.repo}`;
  const fromGh = await viaGh(repo, slug);
  if (fromGh) return { issues: fromGh, via: 'gh', ...gh };
  return { issues: await viaApi(repo, gh), via: 'api', ...gh };
}

// La richiesta della task: titolo e corpo dell'Issue, con il riferimento.
function issueRequest(i) {
  return [i.title, i.body, `GitHub issue #${i.number}${i.url ? ` (${i.url})` : ''}`].filter(Boolean).join('\n\n');
}

module.exports = { parseRemote, remoteRepo, listIssues, issueRequest, linkedPulls, LIMIT };
