// Crea un repository di prova con task in stati diversi e genera anteprima/index.html con il pannello vero.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { execFileSync } = require('child_process');
const EXT = path.join(__dirname, '..', 'extension');
const M = require(path.join(EXT, 'lib/model')), A = require(path.join(EXT, 'lib/actions'));
const sh = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' });
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maat-demo-'));
  const repo = path.join(root, 'negozio-online');
  sh(root, 'init', '-q', '-b', 'main', repo);
  sh(repo, 'config', 'user.email', 'demo@example.com'); sh(repo, 'config', 'user.name', 'Demo');
  const w = (dir, f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
  w(repo, 'src/cart/total.ts', 'export function total(items) {\n  return items.reduce((s, x) => s + x.price, 0);\n}\n');
  w(repo, 'src/cart/Cart.vue', '<template><div>Carrello</div></template>\n');
  w(repo, 'src/admin/Orders.vue', '<template><div>Ordini</div></template>\n');
  w(repo, 'src/checkout/payment.ts', 'export const pay = () => {};\n');
  sh(repo, 'add', '-A'); sh(repo, 'commit', '-q', '-m', 'inizio');
  const mk = r => A.createTask(repo, { request: r });
  const coupon = await mk('Sconti con codice coupon');
  const csv = await mk('Esportazione ordini in CSV');
  const paypal = await mk('Pagamento con PayPal');
  const iva = await mk('Totale carrello con IVA');
  const storico = await A.createTask(repo, { request: 'Storico ordini nel profilo', waitForId: csv.id });
  // coupon: in revisione, tocca total.ts e Cart.vue
  w(coupon.worktree, 'src/cart/total.ts', 'export function total(items, coupon) {\n  const t = items.reduce((s, x) => s + x.price, 0);\n  return coupon ? t * 0.9 : t;\n}\n');
  w(coupon.worktree, 'src/cart/Cart.vue', '<template><div>Carrello e coupon</div></template>\n');
  w(coupon.worktree, 'src/cart/coupon.ts', 'export const valid = c => /^[A-Z0-9]{6}$/.test(c);\n');
  A.writeStatus(coupon.worktree, { step: 'review', state: 'running', note: 'Il revisore sta leggendo coupon.ts (2 di 4 file)' });
  // csv: fatta
  w(csv.worktree, 'src/admin/exportCsv.ts', 'export const toCsv = rows => rows.map(r => r.join(";")).join("\\n");\n');
  w(csv.worktree, 'src/admin/Orders.vue', '<template><div>Ordini <button>CSV</button></div></template>\n');
  w(csv.worktree, '.maat/2026-12-22-export-csv.md', '# Esportazione ordini in CSV\n');
  // paypal: aspetta una scelta, file previsti
  A.writeStatus(paypal.worktree, { step: 'plan', state: 'waiting', delicate: 'pagamenti', note: 'Piano scritto, una scelta aperta',
    question: 'PayPal permette rimborsi parziali. Li gestiamo già in questa modifica o solo il pagamento?',
    options: [{ label: 'Solo il pagamento, rimborsi dopo', detail: 'modifica più piccola, 4 file', recommended: true }, { label: 'Pagamento e rimborsi parziali', detail: '7 file, tocca anche la pagina ordini' }],
    files: ['src/checkout/payment.ts', 'src/checkout/paypal.ts', 'src/cart/total.ts'] });
  // iva: prova reale, tocca total.ts sulle stesse righe del coupon
  w(iva.worktree, 'src/cart/total.ts', 'export function total(items) {\n  const t = items.reduce((s, x) => s + x.price, 0);\n  return Math.round(t * 1.22 * 100) / 100;\n}\n');
  w(iva.worktree, 'src/cart/Cart.vue', '<template><div>Carrello (IVA inclusa)</div></template>\n');
  A.writeStatus(iva.worktree, { step: 'try', state: 'running', note: 'Prova reale nel browser: carrello con 3 articoli', preview: 'http://localhost:5173/carrello' });
  const alive = new Set([coupon.id, paypal.id, iva.id, csv.id]);
  const p = await M.collectProject(repo, { alive });
  const data = { projects: [p, { repo: path.join(root, 'app-prenotazioni'), name: 'app-prenotazioni', base: 'main', tasks: [], links: [], order: [], sim: {} }], busy: null };
  const extJs = fs.readFileSync(path.join(EXT, 'extension.js'), 'utf8');
  const skeleton = extJs.match(/const SKELETON = `([\s\S]*?)`;/)[1];
  const html = `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>Maat Studio — anteprima con dati veri</title>
<link rel="stylesheet" href="../extension/media/panel.css"></head><body>${skeleton}
<script>window.__DATA = ${JSON.stringify(data)};</script>
<script src="../extension/media/panel.js"></script>
<script>
const q = new URLSearchParams(location.hash.slice(1));
const d = window.__DATA; const p = d.projects[0];
const byTitle = s => (p.tasks.find(t => t.title.startsWith(s)) || {}).id;
window.postMessage({ type: 'model', data: d, select: { project: p.repo, task: byTitle(q.get('task') || 'Pagamento'), view: q.get('view') || 'flow' } }, '*');
if (q.get('modal')) setTimeout(() => { window.__maatStudio.setModal({ request: 'Il codice coupon deve poter essere usato una sola volta per cliente', mode: 'change', start: 'go', hits: [{ task: byTitle('Sconti'), title: 'Sconti con codice coupon', file: 'src/cart/coupon.ts', state: 'in revisione' }] }); }, 200);
</script></body></html>`;
  fs.writeFileSync(path.join(__dirname, 'index.html'), html);
  console.log('task:', p.tasks.map(t => `${t.title}=${t.st}`).join(' | '));
  console.log('legami:', p.links.map(l => `${l.kind}:${l.files ? l.files.join(',') : ''}`).join(' | '));
  console.log('ordine e simulazione:', p.order.map(id => `${p.tasks.find(t => t.id === id).title}=${p.sim[id].kind}`).join(' | '));
  fs.rmSync(root, { recursive: true, force: true });
})().catch(e => { console.error(e); process.exit(1); });
