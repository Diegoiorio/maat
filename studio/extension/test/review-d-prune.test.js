'use strict';
require('./lang-it');
// REVIEW D: C.cleanStale (0.19.4) chiude con «git worktree prune» su TUTTO il repository, a ogni avvio e per ogni
// progetto. Potare non riguarda solo le cartelle temporanee di Maat: anche il worktree di una task la cui cartella
// in quel momento non si vede (disco esterno o di rete non montato, worktree creato da WSL con un percorso /mnt/…
// e visto dal git di Windows) perde la sua voce in .git/worktrees. Quando la cartella torna, git non la riconosce più.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const C = require('../lib/combine');
const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('REVIEW-D: cleanStale non deve potare la voce git del worktree di una task momentaneamente non raggiungibile', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'review-d-prune-')));
  const repo = path.join(root, 'r');
  fs.mkdirSync(repo); sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 't@example.com'); sh(repo, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  // il worktree di una task (non temporaneo, non di Maat «insieme/unione»), con una modifica non salvata
  const wt = path.join(root, 'r-worktrees', 'coupon');
  sh(repo, 'worktree', 'add', '-q', '-b', 'maat/coupon', wt, 'main');
  fs.writeFileSync(path.join(wt, 'lavoro.txt'), 'non ancora in un commit\n');
  // la sua cartella in questo momento non si vede (disco non montato): la si sposta via
  const away = path.join(root, 'smontato');
  fs.renameSync(path.join(root, 'r-worktrees'), away);
  await C.cleanStale(repo);
  fs.renameSync(away, path.join(root, 'r-worktrees')); // il disco torna
  let ok = true, err = '';
  try { sh(wt, 'status', '--porcelain'); } catch (e) { ok = false; err = String(e.stderr || e.message).trim(); }
  assert.ok(ok, `il worktree della task non è più riconosciuto da git dopo cleanStale: ${err}`);
  assert.ok(sh(repo, 'worktree', 'list').includes('coupon'), 'la voce del worktree della task è sparita da git worktree list');
});
