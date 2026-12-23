'use strict';
require('./lang-it');
// Cruscotto dei token: riepilogo per task salvato, per periodo, che resta dopo l'unione. Trascritti finti in una
// cartella temporanea, mai quelli veri.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-us-')));
process.env.MAAT_STUDIO_CLAUDE_PROJECTS = path.join(root, 'projects');
const SS = require('../lib/sessions');
const US = require('../lib/usage');

const D = (d, h = 12) => new Date(2026, 11, d, h, 0).getTime();
const live = (id, total, lastAt) => ({ id, lastAt, tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, total } });

test('assorbe: prima volta nel giorno dell\'ultima attività, poi la crescita nel giorno in cui si vede, mai due volte', () => {
  const data = { sessions: {} };
  const p = t => ({ tasks: [{ id: 'a', title: 'Coupon', live: live('s1', t, D(20)) }], drafts: [] });
  assert.strictEqual(US.absorb(data, US.sessionsOf(p(1000)), D(23)), true);
  assert.deepStrictEqual(data.sessions.s1.days, { '2026-12-20': 1000 });
  // stesso totale (un'altra finestra, o nessun lavoro): niente da salvare, niente contato due volte
  assert.strictEqual(US.absorb(data, US.sessionsOf(p(1000)), D(23)), false);
  US.absorb(data, US.sessionsOf(p(1500)), D(23));
  assert.deepStrictEqual(data.sessions.s1.days, { '2026-12-20': 1000, '2026-12-23': 500 });
  // un trascritto riletto solo in coda (totale più basso) non toglie nulla
  US.absorb(data, US.sessionsOf(p(900)), D(23));
  assert.strictEqual(data.sessions.s1.total, 1500);
  assert.strictEqual(data.sessions.s1.cacheWrite, 4);
});

test('riepilogo: oggi, ultimi 7 giorni, totale; più sessioni della stessa task si sommano; ordine per settimana', () => {
  const data = { sessions: {
    s1: { key: 't:a', title: 'Coupon', total: 3000, lastAt: D(22), days: { '2026-12-23': 1000, '2026-12-17': 500, '2026-12-16': 1500 } },
    s2: { key: 't:a', title: 'Coupon v2', total: 200, lastAt: D(23), days: { '2026-12-23': 200 } },
    s3: { key: 'd:x', title: 'Bozza', total: 5000, lastAt: D(10), days: { '2026-12-10': 5000 } },
  } };
  const s = US.summarize(data, { now: D(23, 18) });
  assert.strictEqual(s.today, 1200);
  assert.strictEqual(s.week, 1700); // dal 17 al 23 compresi; il 16 no
  assert.strictEqual(s.total, 8200);
  assert.strictEqual(s.sessions, 3);
  assert.deepStrictEqual(s.tasks.map(r => [r.key, r.title, r.today, r.week, r.total]), [
    ['t:a', 'Coupon v2', 1200, 1700, 3200],
    ['d:x', 'Bozza', 0, 0, 5000],
  ]);
});

test('i conteggi troppo vecchi si tolgono', () => {
  const data = { sessions: {
    vecchia: { key: 't:v', title: 'V', total: 10, lastAt: D(23) - 200 * 86400000, days: {} },
    s1: { key: 't:a', title: 'A', total: 30, lastAt: D(22), days: { '2026-10-01': 10, '2026-12-22': 20 } },
  } };
  assert.strictEqual(US.absorb(data, [], D(23)), true);
  assert.deepStrictEqual(Object.keys(data.sessions), ['s1']);
  assert.deepStrictEqual(data.sessions.s1.days, { '2026-12-22': 20 });
});

test('dal trascritto al file: i token della task restano dopo l\'unione, quando non ha più una sessione', async () => {
  const repo = path.join(root, 'negozio');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  const cwd = path.join(root, 'negozio-coupon');
  const dir = path.join(root, 'projects', SS.encodeCwd(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const ts = new Date(D(23, 10)).toISOString();
  fs.writeFileSync(path.join(dir, 'sess-1.jsonl'), JSON.stringify({ type: 'assistant', timestamp: ts, message: { id: 'm1', model: 'claude-opus-5-5', content: [], usage: { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300 } } }) + '\n');
  SS._reset();
  const lv = SS.read(cwd);
  assert.strictEqual(lv.tokens.total, 2450);
  let s = await US.track(repo, { tasks: [{ id: 'c1', title: 'Coupon', live: lv }], drafts: [{ id: 'dr', st: 'you', free: '# Sconti\naltro', live: live('sess-2', 50, D(23, 9)) }] }, { now: D(23, 11) });
  assert.strictEqual(s.today, 2500);
  assert.deepStrictEqual(s.tasks.map(r => [r.key, r.title, r.total]), [['t:c1', 'Coupon', 2450], ['d:dr', 'Sconti', 50]]);
  const f = path.join(repo, '.git', 'maat-studio', 'usage.json');
  assert.ok(fs.existsSync(f));
  // unita: nel modello non ha più live, e il trascritto è sparito
  fs.rmSync(path.join(dir, 'sess-1.jsonl'));
  s = await US.track(repo, { tasks: [{ id: 'c1', title: 'Coupon', st: 'merged', live: null }], drafts: [] }, { now: D(24, 9) });
  assert.strictEqual(s.total, 2500);
  assert.strictEqual(s.today, 0);
  assert.strictEqual(s.week, 2500);
  assert.strictEqual(s.tasks[0].total, 2450);
});
