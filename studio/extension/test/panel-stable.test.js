'use strict';
require('./lang-it');
// Il pannello non deve cambiare da solo quello che l'utente ha aperto o scelto (segnalazione dell'utente, 0.19.4): il
// riquadro «Ultime righe dell'uscita» si richiudeva dopo circa un minuto, perché ogni ridisegno (anche solo «3 min fa» che
// diventa «4 min fa») ricreava i <details> chiusi. Stesse famiglie: la scheda del dettaglio persa per un momento in cui non
// c'è, e una scelta di fine operazione che portava via chi nel frattempo era passato ad altro.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { panelVm: panel } = require('./helpers');
const ROOT = path.join(__dirname, '..');

// <details> finti: titolo, stato aperto, task che li contiene; la zona li elenca come querySelectorAll
function zoneWith(id, specs) {
  const owners = {};
  const ds = specs.map(([title, open, task]) => {
    const d = { tagName: 'DETAILS', open: !!open, querySelector: () => ({ textContent: title }) };
    d.closest = sel => (sel === '[data-task]' && task ? (owners[task] = owners[task] || { dataset: { task } }) : null);
    return d;
  });
  return { id, querySelectorAll: sel => (sel === 'details' ? ds : []), ds };
}

test('PS-1 un riquadro aperto a mano resta aperto dopo il ridisegno, anche se cambiano i numeri del titolo', () => {
  const P = panel();
  const z1 = zoneWith('detail', [["Ultime righe dell'uscita", true, null], ['Inviati di recente · 3', false, null]]);
  P.ctx.__z = z1; P.run('selTask = "t1"');
  // il clic dell'utente: registrato con la sua chiave
  P.run('detOpen.set(detKey(__z.ds[0], __z), true); detOpen.set(detKey(__z.ds[1], __z), true)');
  // il ridisegno: riquadri nuovi, chiusi come li disegna la vista, numeri cambiati
  const z2 = zoneWith('detail', [["Ultime righe dell'uscita", false, null], ['Inviati di recente · 4', false, null]]);
  P.ctx.__z = z2; P.run('restoreDetails(__z)');
  assert.deepStrictEqual(z2.ds.map(d => d.open), [true, true]);
  // chiuso a mano un riquadro che la vista apre da sé (Registro): resta chiuso
  const z3 = zoneWith('detail', [['Registro', true, null]]); P.ctx.__z = z3;
  P.run('detOpen.set(detKey(__z.ds[0], __z), false)');
  const z4 = zoneWith('detail', [['Registro', true, null]]); P.ctx.__z = z4; P.run('restoreDetails(__z)');
  assert.strictEqual(z4.ds[0].open, false);
});

test('PS-2 la scelta vale per la sua task: un\'altra task non eredita il riquadro aperto', () => {
  const P = panel();
  const z = zoneWith('detail', [["Ultime righe dell'uscita", false, null]]);
  P.ctx.__z = z; P.run('selTask = "t1"; detOpen.set(detKey(__z.ds[0], __z), true); selTask = "t2"; restoreDetails(__z)');
  assert.strictEqual(z.ds[0].open, false);
  P.run('selTask = "t1"; restoreDetails(__z)');
  assert.strictEqual(z.ds[0].open, true);
  // nel Flusso la task è quella della corsia ([data-task])
  const f = zoneWith('main', [["Ultime righe dell'uscita", false, 'a'], ["Ultime righe dell'uscita", false, 'b']]);
  P.ctx.__f = f; P.run('detOpen.set(detKey(__f.ds[1], __f), true); restoreDetails(__f)');
  assert.deepStrictEqual(f.ds.map(d => d.open), [false, true]);
});

test('PS-3 setHTML rimette i riquadri dopo ogni ridisegno e ricorda lo scorrimento dell\'uscita aperta', () => {
  const core = fs.readFileSync(path.join(ROOT, 'media/panel/core.js'), 'utf8');
  assert.match(core, /el\.innerHTML = html; el\.__h = html;\r?\n\s*restoreDetails\(el\);/);
  assert.match(core, /const SCROLLERS = '[^']*details\[open\] > pre'/);
  assert.match(core, /closest\('summary'\)/, 'si registra solo il clic dell\'utente sul titolo');
});

test('PS-4 la scheda scelta non si perde quando per un momento non c\'è', () => {
  const P = panel();
  const task = fs.readFileSync(path.join(ROOT, 'media/panel/task.js'), 'utf8');
  const dv = task.slice(task.indexOf('function detailView()'), task.indexOf('function ghLine('));
  assert.ok(!/dtab = 'summary'/.test(dv), 'detailView non riscrive la scelta dell\'utente');
  assert.match(dv, /let tab = dtab;/);
  assert.ok(P.run('typeof detailView') === 'function');
});

test('PS-5 una scelta di fine operazione non porta via chi nel frattempo è passato ad altro', () => {
  const P = panel();
  const msgs = fs.readFileSync(path.join(ROOT, 'media/panel/messages.js'), 'utf8');
  assert.match(msgs, /m\.select\.soft && \(view === 'studio' \|\| typing\(\) \|\| movedOn\(\)\)/);
  P.run('view = "flow"; actAt = Date.now(); actNav = selSig(); gestureAt = actAt - 100; view = "merge"');
  assert.strictEqual(P.run('movedOn()'), false, 'il gesto che ha lanciato l\'azione non conta');
  P.run('gestureAt = actAt + 1000');
  assert.strictEqual(P.run('movedOn()'), false, 'subito dopo non conta');
  P.run('gestureAt = actAt + 9000');
  assert.strictEqual(P.run('movedOn()'), true, 'un clic altrove dopo l\'azione: la vista resta');
});

test('PS-6 pagina della task (#main): la scelta vale per la sua task', () => {
  const P = panel();
  const z = zoneWith('main', [['Registro', true, null]]);
  P.ctx.__z = z; P.run('view = "task"; selTask = "a"; detOpen.set(detKey(__z.ds[0], __z), false); selTask = "b"; restoreDetails(__z)');
  assert.strictEqual(z.ds[0].open, true, 'la task B non eredita il Registro chiuso su A');
});

test('PS-7 solo un clic che ha cambiato pagina o task, poco dopo l\'azione, ferma la scelta di fine operazione', () => {
  const P = panel();
  P.run('view = "flow"; selTask = "a"; actAt = Date.now() - 5000; actNav = selSig(); gestureAt = Date.now()');
  assert.strictEqual(P.run('movedOn()'), false, 'clic che non ha spostato niente');
  P.run('view = "merge"');
  assert.strictEqual(P.run('movedOn()'), true, 'è passato ad altra pagina');
  P.run('actAt = Date.now() - 20 * 60000; gestureAt = Date.now()');
  assert.strictEqual(P.run('movedOn()'), false, 'nessuna azione recente: un comando dall\'editor naviga come prima');
});

test('PS-8 (revisione E) nel Flusso la scelta vale per il suo progetto: un altro progetto non eredita il riquadro aperto', () => {
  const P = panel();
  const z = zoneWith('main', [["Ultime righe dell'uscita", false, null]]);
  P.ctx.__z = z; P.run('view = "flow"; selTask = null; selProject = "/progetto-a"; detOpen.set(detKey(__z.ds[0], __z), true); selProject = "/progetto-b"; restoreDetails(__z)');
  assert.strictEqual(z.ds[0].open, false, 'aperto nel progetto B per una scelta fatta nel progetto A');
  P.run('selProject = "/progetto-a"; restoreDetails(__z)');
  assert.strictEqual(z.ds[0].open, true);
});
