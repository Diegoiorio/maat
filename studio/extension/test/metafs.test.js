'use strict';
require('./lang-it');
// I metadati di Maat (.maat/ nei worktree, maat-studio/ nella cartella git) non si scrivono né si cancellano mai
// attraverso un collegamento simbolico o una junction (lib/studio.js, guardMeta). File e collegamenti veri, in cartelle
// temporanee. Su Windows i collegamenti simbolici chiedono privilegi: lì si prova la junction.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../lib/studio');

const WIN = process.platform === 'win32';
function tmp() { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maat-studio-meta-'))); }
function linkDir(target, at) { fs.symlinkSync(target, at, WIN ? 'junction' : 'dir'); }
const unsafe = e => e && e.code === 'EUNSAFEMETA';

test('answers.md collegato a un file fuori dal worktree: niente scrittura, il file esterno resta com\'era', { skip: WIN && 'collegamento a file: serve il privilegio su Windows' }, () => {
  const root = tmp(), wt = path.join(root, 'wt'), outside = path.join(root, 'fuori.txt');
  fs.mkdirSync(path.join(wt, '.maat', 'studio'), { recursive: true });
  fs.writeFileSync(outside, 'dati dell\'utente\n');
  const answers = path.join(wt, '.maat', 'studio', 'answers.md');
  fs.symlinkSync(outside, answers);
  fs.writeFileSync(path.join(wt, '.maat', 'status.json'), JSON.stringify({ state: 'waiting', questions: [{ id: 'q1' }] }));
  assert.throws(() => S.writeAnswers({ answersPath: answers, statusPath: path.join(wt, '.maat', 'status.json'), cwd: wt, md: '# risposte' }), unsafe);
  assert.strictEqual(fs.readFileSync(outside, 'utf8'), 'dati dell\'utente\n');
  // lo stato non è stato toccato: le domande restano
  assert.ok(JSON.parse(fs.readFileSync(path.join(wt, '.maat', 'status.json'), 'utf8')).questions);
});

test('.maat collegato a una cartella esterna: scrittura, creazione di cartelle e cancellazione rifiutate', () => {
  const root = tmp(), wt = path.join(root, 'wt'), ext = path.join(root, 'esterna');
  fs.mkdirSync(wt); fs.mkdirSync(ext);
  fs.writeFileSync(path.join(ext, 'status.json'), 'non mio');
  linkDir(ext, path.join(wt, '.maat'));
  assert.throws(() => S.writeJson(path.join(wt, '.maat', 'status.json'), { state: 'running' }), unsafe);
  assert.strictEqual(fs.readFileSync(path.join(ext, 'status.json'), 'utf8'), 'non mio');
  assert.throws(() => S.writeMeta(path.join(wt, '.maat', 'studio', 'spec.md'), 'x'), unsafe);
  assert.ok(!fs.existsSync(path.join(ext, 'studio')), 'nessuna cartella creata nel bersaglio');
  assert.throws(() => S.removeMeta(path.join(wt, '.maat', 'status.json')), unsafe);
  // le risposte (con il loro lucchetto): niente nel bersaglio, nemmeno la cartella del lucchetto
  assert.throws(() => S.writeAnswers({ answersPath: path.join(wt, '.maat', 'answers.md'), statusPath: path.join(wt, '.maat', 'status.json'), cwd: wt, md: 'x' }), unsafe);
  assert.throws(() => S.markAnswered(path.join(wt, '.maat', 'status.json'), 'non mio', path.join(wt, '.maat', 'answers.md')), unsafe);
  assert.deepStrictEqual(fs.readdirSync(ext), ['status.json'], 'nessun lucchetto creato fuori');
  assert.ok(fs.existsSync(path.join(ext, 'status.json')), 'il file esterno non è cancellato');
  assert.throws(() => S.checkMetaDirs(wt), unsafe, 'l\'agente non parte in questo worktree');
  assert.deepStrictEqual(fs.readdirSync(ext).sort(), ['status.json']);
});

test('.maat/studio collegato fuori: la cancellazione ricorsiva di una bozza non tocca il bersaglio', async () => {
  const root = tmp(), wt = path.join(root, 'wt'), ext = path.join(root, 'esterna');
  fs.mkdirSync(path.join(wt, '.maat'), { recursive: true });
  fs.mkdirSync(path.join(ext, 'drafts', 'd1'), { recursive: true });
  fs.writeFileSync(path.join(ext, 'drafts', 'd1', 'importante.txt'), 'x');
  linkDir(ext, path.join(wt, '.maat', 'studio'));
  assert.throws(() => S.removeMeta(S.draftWorkDir(wt, 'd1'), { recursive: true }), unsafe);
  assert.ok(fs.existsSync(path.join(ext, 'drafts', 'd1', 'importante.txt')));
  assert.throws(() => S.writeMeta(path.join(wt, '.maat', 'studio', 'cp-hook.json'), '{}'), unsafe);
  assert.ok(!fs.existsSync(path.join(ext, 'cp-hook.json')));
});

test('collegamento non valido (verso un file che non c\'è): nessun file creato nel bersaglio', { skip: WIN && 'collegamento a file: serve il privilegio su Windows' }, () => {
  const root = tmp(), wt = path.join(root, 'wt'), target = path.join(root, 'nuovo-fuori.json');
  fs.mkdirSync(path.join(wt, '.maat'), { recursive: true });
  fs.symlinkSync(target, path.join(wt, '.maat', 'status.json'));
  assert.throws(() => S.writeJson(path.join(wt, '.maat', 'status.json'), { a: 1 }), unsafe);
  assert.ok(!fs.existsSync(target));
  // catena: un collegamento a un collegamento
  const hop = path.join(root, 'hop');
  fs.symlinkSync(target, hop);
  fs.unlinkSync(path.join(wt, '.maat', 'status.json'));
  fs.symlinkSync(hop, path.join(wt, '.maat', 'status.json'));
  assert.throws(() => S.writeJson(path.join(wt, '.maat', 'status.json'), { a: 1 }), unsafe);
  assert.ok(!fs.existsSync(target));
});

test('uso legittimo: metadati normali, progetto raggiunto attraverso un collegamento, collegamenti dell\'utente nel repository', () => {
  const root = tmp(), real = path.join(root, 'progetto'), via = path.join(root, 'scorciatoia');
  fs.mkdirSync(path.join(real, 'src'), { recursive: true });
  linkDir(real, via); // il percorso del progetto sopra .maat può essere un collegamento: scelta dell'utente
  S.writeJson(path.join(via, '.maat', 'status.json'), { state: 'running' });
  S.writeMeta(path.join(via, '.maat', 'studio', 'answers.md'), 'ok');
  assert.strictEqual(fs.readFileSync(path.join(real, '.maat', 'studio', 'answers.md'), 'utf8'), 'ok');
  // un file del progetto che è un collegamento non riguarda i metadati
  linkDir(path.join(real, 'src'), path.join(real, 'src-link'));
  S.checkMetaDirs(via);
  S.removeMeta(path.join(via, '.maat', 'studio', 'answers.md'));
  assert.ok(!fs.existsSync(path.join(real, '.maat', 'studio', 'answers.md')));
  // nessun file temporaneo rimasto
  assert.deepStrictEqual(fs.readdirSync(path.join(real, '.maat')).filter(f => f.endsWith('.tmp')), []);
  // percorsi fuori dai metadati: nessun controllo (impostazioni dell'estensione, cartelle temporanee)
  S.writeJson(path.join(root, 'altro', 'x.json'), { a: 1 });
});

test('cartella maat-studio nella cartella git comune collegata fuori: il registro delle bozze non ci scrive', () => {
  const root = tmp(), git = path.join(root, 'repo.git'), ext = path.join(root, 'esterna');
  fs.mkdirSync(git); fs.mkdirSync(ext);
  linkDir(ext, path.join(git, 'maat-studio'));
  assert.throws(() => S.writeJson(path.join(git, 'maat-studio', 'drafts', 'd1.json'), { id: 'd1' }), unsafe);
  assert.deepStrictEqual(fs.readdirSync(ext), []);
});

test('registri in coda (cp-hook.jsonl, activity.jsonl): niente righe attraverso un hardlink o un collegamento', () => {
  const root = tmp(), wt = path.join(root, 'task'), out = path.join(root, 'fuori.txt');
  fs.mkdirSync(path.join(wt, '.maat', 'studio'), { recursive: true });
  fs.writeFileSync(out, 'ORIGINALE\n');
  const log = path.join(wt, '.maat', 'studio', 'cp-hook.jsonl');
  fs.linkSync(out, log); // un hardlink: stesso contenuto, due nomi (si crea anche su Windows senza privilegi)
  assert.throws(() => S.appendMeta(log, '{"x":1}\n'), unsafe);
  assert.strictEqual(fs.readFileSync(out, 'utf8'), 'ORIGINALE\n');
  // anche l'aggancio del punto di ripristino: la riga non arriva al file esterno
  const CP = require('../lib/cp-hook');
  assert.throws(() => CP.append(wt, { id: 'x' }), unsafe);
  CP.record(wt, { id: 'y', state: 'trying' }); // non lancia mai: l'aggancio non blocca il messaggio
  assert.strictEqual(fs.readFileSync(out, 'utf8'), 'ORIGINALE\n');
  fs.unlinkSync(log);
  S.appendMeta(log, '{"x":1}\n'); S.appendMeta(log, '{"x":2}\n');
  assert.strictEqual(fs.readFileSync(log, 'utf8'), '{"x":1}\n{"x":2}\n', 'un registro normale cresce');
  // .maat collegato fuori: rifiutato anche in coda
  const wt2 = path.join(root, 'task2'), ext = path.join(root, 'esterna'); fs.mkdirSync(wt2); fs.mkdirSync(ext);
  linkDir(ext, path.join(wt2, '.maat'));
  assert.throws(() => S.appendMeta(path.join(wt2, '.maat', 'studio', 'cp-hook.jsonl'), 'x\n'), unsafe);
  assert.deepStrictEqual(fs.readdirSync(ext), []);
});
