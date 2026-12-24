'use strict';
// «Aggiorna dal main» dal lato di VS Code: conferme, conflitti affidati all'agente, annullamento. Il lavoro su git è in
// lib/update-base.js. Le dipendenze arrivano da extension.js (create), così si prova con un VS Code finto.
const UB = require('./update-base');
const CP = require('./checkpoints');
const { L } = require('../media/i18n');

// Il testo «main è avanti di N commit», per la notifica, il pannello e il comando.
function behindText(base, n) { return n === 1 ? L('{0} è avanti di 1 commit', base) : L('{0} è avanti di {1} commit', base, n); }

function create({ vscode, post, busy, alive, findTask, say, showError }) {
  const fresh = (p, t) => findTask(p.repo, t.id).t || t;
  // l'agente sta lavorando adesso (turno in corso, terminale aperto): non si aggiorna sotto i suoi piedi
  const working = (p, t) => CP.agentWorking(fresh(p, t), !!alive(t.id));

  async function run(p, t, { commitDirty = false } = {}) {
    let res;
    try {
      res = await busy(L('Aggiorno «{0}» da {1}…', t.title, p.base), () => UB.updateFromBase(p.repo, t.id, { working: working(p, t), commitDirty }));
    } catch (e) {
      if (!e.dirty) throw e;
      const B_COMMIT = L('Salva in un commit e aggiorna');
      const pick = await vscode.window.showWarningMessage(e.message, { modal: true, detail: L('Le modifiche in corso diventano un commit del ramo della task, come prima di un\'unione; poi porto dentro {0}. Prima salvo un punto di ripristino: l\'aggiornamento si può annullare.', p.base) }, B_COMMIT);
      return pick === B_COMMIT ? run(p, t, { commitDirty: true }) : undefined;
    }
    if (res.upToDate) { post({ type: 'toast', text: L('«{0}» ha già tutti i commit di {1}', t.title, res.base) }); return res; }
    if (res.conflicts) {
      const B_AGENT = L('Affida all\'agente'), B_LEAVE = L('Lascia com\'è');
      const files = res.conflicts.slice(0, 6).join(', ') + (res.conflicts.length > 6 ? ' …' : '');
      const pick = await vscode.window.showWarningMessage(L('Aggiornare «{0}» da {1} va in conflitto in {2}. Non ho cambiato niente.', t.title, res.base, files), { modal: true, detail: L('«{0}»: mando all\'agente della task un messaggio perché faccia lui l\'unione e risolva i conflitti, file per file. «{1}»: la task resta com\'è.', B_AGENT, B_LEAVE) }, B_AGENT, B_LEAVE);
      if (pick === B_AGENT) {
        await say(p, fresh(p, t), UB.handoffMessage(res));
        post({ type: 'toast', text: L('Aggiornamento affidato all\'agente di «{0}»', t.title) });
      }
      return res;
    }
    const B_UNDO = L('Annulla l\'aggiornamento');
    const msg = L('«{0}» aggiornata da {1}: {2} commit portati dentro. I test vanno rifatti su questo codice.', t.title, res.base, res.behind) + (res.committedDirty ? ' ' + L('Le modifiche in corso sono in un commit.') : '');
    vscode.window.showInformationMessage(msg, B_UNDO).then(b => { if (b === B_UNDO) return undo(p, t); }).then(null, showError);
    return res;
  }

  async function undo(p, t) {
    const r = await busy(L('Annullo l\'aggiornamento di «{0}»…', t.title), () => UB.undoUpdate(p.repo, t.id, { working: working(p, t) }));
    post({ type: 'toast', text: r.exact ? L('Aggiornamento di «{0}» annullato: ramo e file come prima', t.title) : L('Aggiornamento di «{0}» annullato; qualche file è rimasto diverso (vedi la scheda Cronologia)', t.title), ms: 6000 });
    return r;
  }

  // Il comando: scegli una task aperta (prima quelle più indietro), poi come dal pannello.
  async function pick(projects) {
    const items = [];
    for (const p of projects || []) for (const t of p.tasks || []) {
      if (t.st === 'merged' || !t.worktree) continue;
      items.push({ label: t.title, description: p.name, detail: t.behind ? behindText(p.base, t.behind) : L('già aggiornata con {0}', p.base), p, t });
    }
    if (!items.length) { vscode.window.showInformationMessage(L('Nessuna task aperta da aggiornare.')); return; }
    items.sort((a, b) => (b.t.behind || 0) - (a.t.behind || 0));
    const it = await vscode.window.showQuickPick(items, { title: L('Aggiorna una task dal ramo principale'), placeHolder: L('Porta nel ramo della task gli ultimi commit del ramo principale (un\'unione, mai un rebase)') });
    if (it) return run(it.p, it.t);
  }

  return { run, undo, pick };
}

module.exports = { create, behindText };
