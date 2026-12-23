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

test('senza i messaggi (trascritto letto in coda): prima volta nel giorno dell\'ultima attività (stimato), poi la crescita nel giorno della nuova attività, mai due volte', () => {
  const data = { sessions: {} };
  const p = (t, at = D(20)) => ({ tasks: [{ id: 'a', title: 'Coupon', live: live('s1', t, at) }], drafts: [] });
  assert.strictEqual(US.absorb(data, US.sessionsOf(p(1000)), D(23)), true);
  assert.deepStrictEqual(data.sessions.s1.days, { '2026-12-20': 1000 });
  assert.deepStrictEqual(data.sessions.s1.approx, { '2026-12-20|': 1 }, 'prima vista senza ora d\'inizio: stimata');
  // stesso totale (un'altra finestra, o nessun lavoro): niente da salvare, niente contato due volte
  assert.strictEqual(US.absorb(data, US.sessionsOf(p(1000)), D(23)), false);
  US.absorb(data, US.sessionsOf(p(1500, D(23, 9))), D(23));
  assert.deepStrictEqual(data.sessions.s1.days, { '2026-12-20': 1000, '2026-12-23': 500 });
  assert.ok(data.sessions.s1.approx['2026-12-23|'], 'fra l\'ultima attività del 20 e quella del 23: giorno non certo');
  US.absorb(data, US.sessionsOf(p(1600, D(23, 10))), D(23, 11));
  assert.deepStrictEqual(data.sessions.s1.days, { '2026-12-20': 1000, '2026-12-23': 600 });
  // un trascritto riletto solo in coda (totale più basso) non toglie nulla
  US.absorb(data, US.sessionsOf(p(900, D(23, 10))), D(23, 11));
  assert.strictEqual(data.sessions.s1.total, 1600);
  assert.strictEqual(data.sessions.s1.cacheWrite, 4);
  const s = US.summarize(data, { now: D(23, 18) });
  assert.deepStrictEqual([s.today, s.week, s.total, s.approx.today, s.approx.total], [600, 1600, 1600, true, true]);
});

test('con i messaggi: ogni token nel giorno e nel modello del suo messaggio, esatto, anche riletto da due finestre', () => {
  const data = { sessions: {} };
  const lv = (split, total, extra = {}) => ({ tasks: [{ id: 'a', title: 'Coupon', live: { id: 's1', lastAt: D(23, 9), started: D(20), model: 'claude-opus-5-5', tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total }, split, ...extra } }], drafts: [] });
  const split = { '2026-12-20|claude-opus-5-5': 700, '2026-12-22|claude-haiku-5-5': 100, '2026-12-23|claude-opus-5-5': 200 };
  US.absorb(data, US.sessionsOf(lv(split, 1000)), D(23, 10));
  assert.deepStrictEqual(data.sessions.s1.days, { '2026-12-20': 700, '2026-12-22': 100, '2026-12-23': 200 }, 'non tutto nel giorno dell\'ultima attività');
  assert.deepStrictEqual(data.sessions.s1.approx, {});
  assert.strictEqual(US.absorb(data, US.sessionsOf(lv(split, 1000)), D(23, 10)), false, 'riletto: nulla di nuovo');
  const s = US.summarize(data, { now: D(23, 18) });
  assert.deepStrictEqual([s.today, s.week, s.total], [200, 1000, 1000]);
  assert.deepStrictEqual(s.approx, { today: false, week: false, total: false });
  assert.deepStrictEqual(s.models.map(r => [r.key, r.today, r.total]), [['claude-opus-5-5', 200, 900], ['claude-haiku-5-5', 0, 100]], 'per modello del messaggio');
  // un riepilogo di una versione precedente (tutto nel giorno dell'ultima attività) si corregge con i messaggi
  const old = { sessions: { s1: { key: 't:a', title: 'Coupon', total: 1000, lastAt: D(23, 9), model: 'claude-opus-5-5', days: { '2026-12-23': 1000 } } } };
  US.absorb(old, US.sessionsOf(lv(split, 1000)), D(23, 10));
  assert.deepStrictEqual(old.sessions.s1.days, { '2026-12-20': 700, '2026-12-22': 100, '2026-12-23': 200 });
  // trascritto letto solo in coda: i messaggi non bastano, si torna alla crescita stimata
  US.absorb(data, US.sessionsOf(lv({ '2026-12-23|claude-opus-5-5': 50 }, 1050, { partial: true, lastAt: D(23, 11) })), D(23, 12));
  assert.deepStrictEqual(data.sessions.s1.days, { '2026-12-20': 700, '2026-12-22': 100, '2026-12-23': 250 });
  assert.strictEqual(US.summarize(data, { now: D(23, 18) }).total, 1050);
});

test('le sessioni vecchie escono dal file ma i loro token restano, per mese, task, motore e modello', () => {
  const now = D(23);
  const data = { sessions: {
    // 200 giorni fa, di una versione precedente: giorni già tolti, resta solo il totale
    vecchia: { key: 't:v', title: 'Vecchia', total: 900, lastAt: now - 200 * 86400000, engine: 'codex', model: 'gpt-5-codex', days: {} },
    // 150 giorni fa, con le parti
    media: { key: 't:m', title: 'Media', total: 300, lastAt: now - 150 * 86400000, engine: 'claude', model: 'claude-opus-5-5', parts: { '2026-07-20|claude-opus-5-5': 200, '2026-07-21|claude-haiku-5-5': 100 }, approx: {}, days: {} },
    viva: { key: 't:m', title: 'Media v2', total: 40, lastAt: D(22), parts: { '2026-12-22|claude-opus-5-5': 40 }, approx: {}, days: { '2026-12-22': 40 } },
  } };
  const before = US.summarize(data, { now });
  assert.strictEqual(US.absorb(data, [], now), true);
  assert.deepStrictEqual(Object.keys(data.sessions), ['viva']);
  const after = US.summarize(data, { now });
  assert.strictEqual(after.total, 1240, 'i totali non calano');
  assert.strictEqual(after.total, before.total);
  assert.strictEqual(after.archived, 1200);
  assert.deepStrictEqual(after.tasks.map(r => [r.key, r.title, r.total]), [['t:m', 'Media v2', 340], ['t:v', 'Vecchia', 900]]);
  assert.deepStrictEqual(after.models.map(r => [r.key, r.total]).sort(), [['claude-haiku-5-5', 100], ['claude-opus-5-5', 240], ['gpt-5-codex', 900]]);
  assert.deepStrictEqual(after.engines.map(r => [r.key, r.total]), [['claude', 340], ['codex', 900]]);
  assert.strictEqual(after.months['2026-07'], 300);
  assert.strictEqual(after.months['2026-12'], 40);
  assert.ok(after.tasks.find(r => r.key === 't:v').approx.total, 'il mese della vecchia è stimato');
  assert.ok(!after.tasks.find(r => r.key === 't:m').approx.total);
  // e restano anche alle letture successive, dopo il salvataggio
  const again = JSON.parse(JSON.stringify(data));
  US.absorb(again, [], now + 86400000);
  assert.strictEqual(US.summarize(again, { now }).total, 1240);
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
  assert.deepStrictEqual(lv.split, { '2026-12-23|claude-opus-5-5': 2450 }, 'giorno e modello del messaggio');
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

// Una sessione archiviata (ferma da più di 120 giorni) che viene riletta o ripresa: il già archiviato non si conta mai
// una seconda volta.
const OLD = D(23) - 150 * 86400000;
const oldSplit = { [`${US.dayKey(OLD)}|claude-opus-5-5`]: 800, [`${US.dayKey(OLD + 86400000)}|claude-haiku-5-5`]: 200 };
const proj = (total, lastAt, extra = {}) => ({ tasks: [{ id: 'a', title: 'Coupon', live: { id: 's1', lastAt, started: OLD, model: 'claude-opus-5-5', tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total }, ...extra } }], drafts: [] });

test('sessione archiviata e riletta identica: i totali non cambiano, anche riletta più volte', () => {
  const data = { sessions: {} };
  US.absorb(data, US.sessionsOf(proj(1000, OLD + 86400000, { split: oldSplit })), D(23));
  assert.deepStrictEqual(Object.keys(data.sessions), [], 'ferma da 150 giorni: subito nell\'archivio');
  assert.deepStrictEqual(data.archivedTotals, { s1: 1000 });
  assert.strictEqual(US.summarize(data, { now: D(23) }).total, 1000);
  for (let i = 0; i < 3; i++) {
    assert.strictEqual(US.absorb(data, US.sessionsOf(proj(1000, OLD + 86400000, { split: oldSplit })), D(23) + i * 3600000), false, 'riletta: nulla da salvare');
    // anche letta solo in coda (totale più basso)
    assert.strictEqual(US.absorb(data, US.sessionsOf(proj(300, OLD + 86400000, { partial: true })), D(23)), false);
  }
  const s = US.summarize(data, { now: D(23) });
  assert.deepStrictEqual([s.total, s.archived, s.sessions], [1000, 1000, 0]);
  assert.deepStrictEqual(s.models.map(r => [r.key, r.total]), [['claude-opus-5-5', 800], ['claude-haiku-5-5', 200]]);
});

test('sessione archiviata che riprende: si conta solo la crescita, una volta, e torna nell\'archivio senza doppioni', () => {
  const data = { sessions: {} };
  US.absorb(data, US.sessionsOf(proj(1000, OLD + 86400000, { split: oldSplit })), D(23));
  // ripresa oggi: il trascritto (letto tutto) ha 1500 token, 1000 già archiviati
  const grown = { ...oldSplit, '2026-12-23|claude-opus-5-5': 500 };
  assert.strictEqual(US.absorb(data, US.sessionsOf(proj(1500, D(23, 9), { split: grown })), D(23, 10)), true);
  assert.deepStrictEqual(data.sessions.s1.days, { '2026-12-23': 500 }, 'solo la crescita, nel giorno dell\'attività');
  let s = US.summarize(data, { now: D(23, 18) });
  assert.deepStrictEqual([s.total, s.today, s.week], [1500, 500, 500]);
  // riletta ancora (un'altra finestra): nessun doppio
  assert.strictEqual(US.absorb(data, US.sessionsOf(proj(1500, D(23, 9), { split: grown })), D(23, 11)), false);
  US.absorb(data, US.sessionsOf(proj(1600, D(23, 12))), D(23, 13));
  s = US.summarize(data, { now: D(23, 18) });
  assert.deepStrictEqual([s.total, s.today], [1600, 600]);
  // ferma di nuovo da più di 120 giorni: torna nell'archivio con il totale nuovo, i totali non cambiano
  const later = D(23) + 130 * 86400000;
  US.absorb(data, [], later);
  assert.deepStrictEqual(Object.keys(data.sessions), []);
  assert.deepStrictEqual(data.archivedTotals, { s1: 1600 });
  assert.strictEqual(US.summarize(data, { now: later }).total, 1600);
  assert.strictEqual(US.absorb(data, US.sessionsOf(proj(1600, D(23, 12))), later), false, 'riletta dopo il secondo archivio: nulla');
  assert.strictEqual(US.summarize(data, { now: later }).total, 1600);
});

test('due finestre che rileggono una sessione archiviata dallo stesso file: contata una volta', async () => {
  const repo = path.join(root, 'archivio');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  const p = proj(1000, OLD + 86400000, { split: oldSplit });
  for (let i = 0; i < 4; i++) assert.strictEqual((await US.track(repo, p, { now: D(23) + i })).total, 1000, 'finestra ' + (i % 2 ? 'B' : 'A'));
  const grown = proj(1300, D(23, 9));
  for (let i = 0; i < 4; i++) assert.strictEqual((await US.track(repo, grown, { now: D(23, 10) + i })).total, 1300);
  const f = JSON.parse(fs.readFileSync(path.join(repo, '.git', 'maat-studio', 'usage.json'), 'utf8'));
  assert.deepStrictEqual(f.archivedTotals, { s1: 1000 });
  assert.strictEqual(f.sessions.s1.base, 1000);
});

test('usage.json di una versione precedente, senza «archivedTotals»: funziona e da lì ricorda le sessioni archiviate', () => {
  const data = {
    sessions: { s9: { key: 't:b', title: 'B', total: 50, lastAt: OLD, model: 'claude-opus-5-5', parts: { [`${US.dayKey(OLD).slice(0, 7)}|claude-opus-5-5`]: 50 }, approx: {}, days: {} } },
    archive: { ['2026-01\tt:v\tclaude\tclaude-opus-5-5']: { n: 70 } },
    titles: { 't:v': 'Vecchia' },
  };
  assert.strictEqual(US.summarize(data, { now: D(23) }).total, 120);
  assert.strictEqual(US.absorb(data, US.sessionsOf(proj(1000, D(23, 9))), D(23, 10)), true);
  assert.deepStrictEqual(data.archivedTotals, { s9: 50 });
  assert.strictEqual(US.summarize(data, { now: D(23, 18) }).total, 1120);
  assert.strictEqual(US.absorb(data, US.sessionsOf(proj(1000, D(23, 9))), D(23, 11)), false);
});
// Archivi delle versioni precedenti alla 0.14.2 (senza «archivedTotals»): possibili doppi conteggi segnalati, mai
// corretti a stima.
const legacyFile = () => ({
  sessions: {},
  archive: { ['2026-01\tt:v\tclaude\tclaude-opus-5-5']: { n: 70 }, ['2026-02\tt:w\tcodex\tgpt-5-codex']: { n: 30, approx: 1 } },
  titles: { 't:v': 'Vecchia', 't:w': 'Altra' },
});
const recent = (id, total, at) => ({ tasks: [{ id: 'n', title: 'Nuova', live: { id, lastAt: at, started: at, model: 'claude-opus-5-5', tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total }, split: { [`${US.dayKey(at)}|claude-opus-5-5`]: total } } }], drafts: [] });

test('archivio vecchio senza «archivedTotals»: il riepilogo segnala il possibile doppio, i numeri non cambiano', () => {
  const data = legacyFile();
  const plain = US.summarize(data, { now: D(23) });
  assert.deepStrictEqual([plain.total, plain.archived], [100, 100]);
  assert.strictEqual(plain.dup.total, true, 'anche prima di passare da absorb');
  assert.strictEqual(US.absorb(data, [], D(23)), true, 'la marcatura si salva');
  assert.strictEqual(data.legacyArchive, true);
  assert.ok(Object.values(data.archive).every(e => e.dup === 1));
  const s = US.summarize(data, { now: D(23) });
  assert.deepStrictEqual([s.total, s.archived, s.today, s.week], [100, 100, 0, 0], 'nessun numero tolto o aggiunto');
  assert.deepStrictEqual(s.dup, { today: false, week: false, total: true });
  assert.deepStrictEqual(s.tasks.map(r => [r.key, r.total, r.dup.total]).sort(), [['t:v', 70, true], ['t:w', 30, true]]);
  assert.ok(s.models.every(r => r.dup.total) && s.engines.every(r => r.dup.total));
  assert.strictEqual(s.tasks.find(r => r.key === 't:v').approx.total, false, '«dup» non è «approx»');
  assert.strictEqual(US.absorb(data, [], D(23) + 3600000), false, 'già segnato: nulla da salvare');
});

test('archivio vecchio: il segnale resta dopo una nuova archiviazione, che invece non è segnata', () => {
  const data = legacyFile();
  US.absorb(data, [], D(23));
  // una sessione nota da prima (già nel file) si ferma da più di 120 giorni: nasce «archivedTotals»
  data.sessions.s5 = { key: 't:z', title: 'Zeta', total: 40, lastAt: OLD, engine: 'claude', model: 'claude-opus-5-5', parts: { [`${US.dayKey(OLD).slice(0, 7)}|claude-opus-5-5`]: 40 }, approx: {}, days: {} };
  US.absorb(data, [], D(23));
  assert.deepStrictEqual(data.archivedTotals, { s5: 40 });
  const again = JSON.parse(JSON.stringify(data)); // riletto dal file
  US.absorb(again, [], D(24));
  const s = US.summarize(again, { now: D(24) });
  assert.strictEqual(s.total, 140);
  assert.strictEqual(s.dup.total, true, 'il segnale resta anche con «archivedTotals»');
  assert.deepStrictEqual(s.tasks.map(r => [r.key, r.dup.total]).sort(), [['t:v', true], ['t:w', true], ['t:z', false]]);
});

test('usage.json nuovo (con «archivedTotals», o senza archivio): nessun segnale di doppio', () => {
  const data = { sessions: {} };
  US.absorb(data, US.sessionsOf(proj(1000, OLD + 86400000, { split: oldSplit })), D(23));
  US.absorb(data, US.sessionsOf(recent('s2', 300, D(23, 9))), D(23, 10));
  US.absorb(data, US.sessionsOf(proj(1000, OLD + 86400000)), D(23, 11));
  assert.strictEqual(data.legacyArchive, undefined);
  let s = US.summarize(data, { now: D(23, 18) });
  assert.deepStrictEqual([s.total, s.dup.total], [1300, false]);
  assert.ok(s.tasks.every(r => !r.dup.total));
  const empty = { sessions: {} };
  US.absorb(empty, US.sessionsOf(proj(500, D(23, 9))), D(23, 10));
  s = US.summarize(empty, { now: D(23, 18) });
  assert.deepStrictEqual([s.total, s.dup.total, empty.legacyArchive], [500, false, undefined]);
  // un archivio vuoto senza «archivedTotals» non è un archivio vecchio
  const none = { sessions: {}, archive: {} };
  US.absorb(none, US.sessionsOf(proj(500, D(23, 9))), D(23, 10));
  assert.deepStrictEqual([US.summarize(none, { now: D(23, 18) }).dup.total, none.legacyArchive], [false, undefined]);
});

test('archivio vecchio e sessione riletta mai vista: contata come sempre e segnata; una sessione nuova no', () => {
  const data = legacyFile();
  // cominciata 150 giorni fa, non è fra le attive né in «archivedTotals»: forse era già nell'archivio vecchio
  US.absorb(data, US.sessionsOf(proj(1000, D(23, 9))), D(23, 10));
  assert.strictEqual(data.sessions.s1.dup, 1);
  // cominciata oggi: non può essere stata archiviata
  US.absorb(data, US.sessionsOf(recent('s2', 300, D(23, 9))), D(23, 10));
  assert.strictEqual(data.sessions.s2.dup, undefined);
  const s = US.summarize(data, { now: D(23, 18) });
  assert.strictEqual(s.total, 1400, 'contata, nessun numero tolto');
  assert.deepStrictEqual(s.tasks.map(r => [r.key, r.total, r.dup.total]).sort(), [['t:a', 1000, true], ['t:n', 300, false], ['t:v', 70, true], ['t:w', 30, true]]);
  assert.strictEqual(s.dup.today, true, 'la sessione segnata ha token oggi');
  // e il segno la segue nell'archivio, quando si ferma di nuovo
  const later = D(23) + 130 * 86400000;
  US.absorb(data, [], later);
  const a = US.summarize(data, { now: later });
  assert.strictEqual(a.total, 1400);
  assert.deepStrictEqual(a.tasks.map(r => [r.key, r.dup.total]).sort(), [['t:a', true], ['t:n', false], ['t:v', true], ['t:w', true]]);
});
