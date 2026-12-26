'use strict';
// Pubblicazione su DEV e in produzione: i comandi che si riconoscono dai file del progetto, da proporre quando non sono
// impostati (il dialogo «Pubblicazione» nel pannello). Solo proposte: nessuno parte senza che tu lo salvi.
// Si leggono pochi file della cartella principale (package.json, Makefile, le cartelle degli script, i file di
// configurazione di Vercel, Netlify, Fly, Firebase); nessun comando viene eseguito.
const fs = require('fs');
const path = require('path');
const { L } = require('../media/i18n');

const DEV_RE = /^(dev|develop|development|staging|stage|test|testing|preview|qa|beta)$/i;
const PROD_RE = /^(prod|production|live|release|main)$/i;
const MAX = 5;

// l'ambiente dal nome: «deploy:staging» → dev, «deploy-prod» → prod, «deploy» → tutti e due (meno probabile)
function envOf(suffix) {
  if (!suffix) return 'both';
  if (DEV_RE.test(suffix)) return 'dev';
  if (PROD_RE.test(suffix)) return 'prod';
  return null;
}
const read = f => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const exists = f => { try { return fs.existsSync(f); } catch { return false; } };
// un nome sicuro da mettere in una riga di comando senza virgolette
const SAFE = /^[\w.:@/+-]+$/;

function detect(dir) {
  const out = { dev: [], prod: [] };
  const add = (env, cmd, why, rank) => {
    // un nome generico («deploy», «release»…) non dice l'ambiente: proposto per tutti e due, ma segnato (STUDIO-05)
    for (const e of env === 'both' ? ['dev', 'prod'] : [env]) if (!out[e].some(x => x.cmd === cmd)) out[e].push({ cmd, why, rank: env === 'both' ? rank + 1 : rank, ...(env === 'both' ? { ambiguous: true } : {}) });
  };
  if (!dir) return out;
  // script di npm / pnpm / yarn
  const pj = read(path.join(dir, 'package.json'));
  if (pj) {
    let scripts = null;
    try { const j = JSON.parse(pj); scripts = j && typeof j.scripts === 'object' ? j.scripts : null; } catch { /* non leggibile */ }
    const runner = exists(path.join(dir, 'pnpm-lock.yaml')) ? 'pnpm run' : exists(path.join(dir, 'yarn.lock')) ? 'yarn' : 'npm run';
    for (const name of Object.keys(scripts || {})) {
      const m = /^(deploy|release|publish|ship)(?:[:_-](.+))?$/i.exec(name);
      if (!m || !SAFE.test(name)) continue;
      const env = envOf(m[2]);
      if (env) add(env, `${runner} ${name}`, L('script «{0}» in package.json', name), m[1].toLowerCase() === 'deploy' ? 0 : 2);
    }
  }
  // Makefile
  const mk = read(path.join(dir, 'Makefile')) || read(path.join(dir, 'makefile'));
  if (mk) {
    for (const m of mk.matchAll(/^(deploy|release)(?:[_-]([\w]+))?\s*:(?!=)/gim)) {
      const name = m[0].replace(/\s*:$/, '');
      const env = envOf(m[2]);
      if (env && SAFE.test(name)) add(env, `make ${name}`, L('obiettivo «{0}» nel Makefile', name), 1);
    }
  }
  // script di rilascio nelle cartelle solite
  for (const d of ['', 'script', 'scripts', 'bin', 'deploy', 'tools']) {
    let names = [];
    try { names = fs.readdirSync(path.join(dir, d)); } catch { continue; }
    for (const n of names) {
      const m = /^(deploy|release)(?:[_-]([\w]+))?\.(sh|ps1|py|js)$/i.exec(n);
      if (!m) continue;
      const rel = d ? `${d}/${n}` : n;
      if (!SAFE.test(rel)) continue;
      const env = envOf(m[2]);
      if (!env) continue;
      const ext = m[3].toLowerCase();
      const cmd = ext === 'sh' ? `bash ${rel}` : ext === 'ps1' ? `powershell -NoProfile -ExecutionPolicy Bypass -File ${rel}` : ext === 'py' ? `python ${rel}` : `node ${rel}`;
      add(env, cmd, L('script {0}', rel), 1);
    }
  }
  // piattaforme note
  if (exists(path.join(dir, 'vercel.json')) || exists(path.join(dir, '.vercel'))) {
    add('dev', 'npx vercel deploy --yes', L('progetto Vercel: anteprima'), 3);
    add('prod', 'npx vercel deploy --prod --yes', L('progetto Vercel: produzione'), 3);
  }
  if (exists(path.join(dir, 'netlify.toml'))) {
    add('dev', 'npx netlify deploy', L('progetto Netlify: anteprima'), 3);
    add('prod', 'npx netlify deploy --prod', L('progetto Netlify: produzione'), 3);
  }
  if (exists(path.join(dir, 'fly.toml'))) add('prod', 'fly deploy', L('progetto Fly.io'), 3);
  if (exists(path.join(dir, 'firebase.json'))) add('prod', 'npx firebase deploy', L('progetto Firebase'), 3);
  for (const e of ['dev', 'prod']) out[e] = out[e].sort((a, b) => a.rank - b.rank).slice(0, MAX).map(({ cmd, why, ambiguous }) => ({ cmd, why, ...(ambiguous ? { ambiguous: true } : {}) }));
  return out;
}

// La richiesta per «Fallo preparare a Claude»: una task che studia come si pubblica il progetto, chiede quello che non
// può sapere e scrive uno script che poi il dialogo riconosce (script/deploy-dev.sh, script/deploy-prod.sh).
function claudeRequest(env) {
  const name = env === 'prod' ? 'prod' : 'dev';
  return L('Prepara la pubblicazione {0} di questo progetto. Guarda come si pubblica oggi (documentazione, file di configurazione, script, CI) e scrivi uno script script/deploy-{1}.sh che la faccia da solo, senza tastiera, dalla cartella principale del progetto: riceve MAAT_DEPLOY_ENV e MAAT_COMMIT, esce con un codice diverso da 0 se qualcosa non va, e non contiene segreti (li legge da variabili d\'ambiente o file non tracciati, che indichi tu). Quello che non puoi sapere dai file (server, credenziali, indirizzo dell\'ambiente) chiedimelo prima di scrivere. Non eseguire lo script: la pubblicazione la lancio io da Maat Studio.', env === 'prod' ? L('in produzione') : L('su DEV'), name);
}

module.exports = { detect, claudeRequest, envOf };
