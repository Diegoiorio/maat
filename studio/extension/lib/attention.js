'use strict';
// Attenzione lato estensione: il numero sull'icona di Maat Studio e le notifiche per tipo, senza doppioni.
const MA = require('../media/attn');

// I tipi di notifica, ognuno con la sua impostazione maatStudio.notify.<tipo> (predefinita: accesa).
const KINDS = ['answer', 'testsRed', 'ready', 'stopped'];

// get(chiave, predefinito): le impostazioni di maatStudio. L'interruttore storico maatStudio.notifications spento
// spegne tutto, come prima; acceso (o non impostato) decide il tipo.
function wants(get, kind) {
  if (get('notifications', true) === false) return false;
  return get(`notify.${kind}`, true) !== false;
}

// Una notifica con la stessa chiave non si ripete mentre è ancora aperta, né prima di windowMs da quando è comparsa.
function createNotifier({ windowMs = 10 * 60000, now = Date.now } = {}) {
  const seen = new Map(), open = new Set();
  return {
    take(key) {
      const t = now(), at = seen.get(key);
      if (open.has(key) || (at !== undefined && t - at < windowMs)) return false;
      seen.set(key, t);
      return true;
    },
    // la notifica resta «aperta» finché VS Code non la chiude (la promessa del messaggio si risolve)
    hold(key, shown) {
      open.add(key);
      return Promise.resolve(shown).finally(() => open.delete(key));
    },
  };
}

// Il numero sull'icona: le cose che aspettano te in tutti i progetti, lo stesso di «Da fare per te» nel pannello.
function badgeCount(projects) { return MA.items(projects).length; }

module.exports = { KINDS, wants, createNotifier, badgeCount };
