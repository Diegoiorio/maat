'use strict';
require('./lang-it');
// Worktree leggibile anche dal git di WSL (segnalazione dell'utente, 0.19.4): creato da git per Windows, il suo file .git
// diceva «gitdir: C:/…», che in WSL non esiste; i test lanciati lì (anche dall'agente) che chiedono qualcosa a git davano
// rosso senza colpa della task. Ora il file .git ha un percorso relativo, valido per tutti e due.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const G = require('../lib/git');
const ROOT = path.join(__dirname, '..');

const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
function repoWithWorktree() {
  // il percorso vero: su macOS la cartella temporanea è un collegamento (/var → /private/var) e git scrive quello vero
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-gitrel-')));
  const repo = path.join(top, 'repo'), wt = path.join(top, 'repo-task');
  fs.mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'a');
  sh(repo, 'worktree', 'add', '-q', '-b', 'maat/x', wt);
  return { top, repo, wt };
}

test('GR-1 il file .git del worktree diventa relativo e git funziona ancora, dal worktree e dal repository', () => {
  const { top, repo, wt } = repoWithWorktree();
  try {
    assert.match(fs.readFileSync(path.join(wt, '.git'), 'utf8'), /^gitdir: (?:\/|[A-Za-z]:\/)/, 'prima: percorso assoluto (C:/… con git per Windows)');
    assert.strictEqual(G.relativeGitFile(wt, { always: true }), true);
    assert.strictEqual(fs.readFileSync(path.join(wt, '.git'), 'utf8'), 'gitdir: ../repo/.git/worktrees/repo-task\n');
    assert.strictEqual(fs.realpathSync(sh(wt, 'rev-parse', '--show-toplevel')), fs.realpathSync(wt));
    assert.strictEqual(sh(wt, 'rev-parse', '--abbrev-ref', 'HEAD'), 'maat/x');
    fs.writeFileSync(path.join(wt, 'f.txt'), 'x');
    assert.match(sh(wt, 'status', '--porcelain'), /\?\? f\.txt/);
    assert.match(sh(repo, 'worktree', 'list', '--porcelain'), /branch refs\/heads\/maat\/x/);
    assert.strictEqual(G.relativeGitFile(wt, { always: true }), false, 'già relativo: non si riscrive');
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
});

test('GR-2 non tocca niente se la cartella di git non esiste, se .git è una cartella, o fuori da Windows senza always', () => {
  const { top, repo, wt } = repoWithWorktree();
  try {
    const before = fs.readFileSync(path.join(wt, '.git'), 'utf8');
    if (process.platform !== 'win32') assert.strictEqual(G.relativeGitFile(wt), false);
    assert.strictEqual(fs.readFileSync(path.join(wt, '.git'), 'utf8'), before);
    assert.strictEqual(G.relativeGitFile(repo, { always: true }), false, 'il repository principale ha la cartella .git');
    fs.writeFileSync(path.join(wt, '.git'), 'gitdir: /non/esiste/worktrees/x\n');
    assert.strictEqual(G.relativeGitFile(wt, { always: true }), false);
    assert.strictEqual(fs.readFileSync(path.join(wt, '.git'), 'utf8'), 'gitdir: /non/esiste/worktrees/x\n');
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
});

test('GR-3 si applica dove nascono i worktree delle task e, una volta per sessione, a quelli già esistenti', () => {
  const act = fs.readFileSync(path.join(ROOT, 'lib/actions.js'), 'utf8');
  assert.match(act, /\['worktree', 'add', '-b', task\.branch, wt, startPoint\]\);\r?\n\s*G\.relativeGitFile\(wt\);/);
  assert.match(act, /\['worktree', 'add', t\.worktree, t\.branch\]\);\r?\n\s*G\.relativeGitFile\(t\.worktree\);/);
  const ext = fs.readFileSync(path.join(ROOT, 'extension.js'), 'utf8');
  assert.match(ext, /!gitFileFixed\.has\(t\.worktree\)\) \{ gitFileFixed\.add\(t\.worktree\); G\.relativeGitFile\(t\.worktree\); \}/);
});
