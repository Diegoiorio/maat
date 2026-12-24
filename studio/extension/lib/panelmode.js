'use strict';
// Modalità del pannello: «essenziale» (meno schede, la panoramica mostra solo quello che conta adesso) o «completa».
// Impostazione maatStudio.panelMode: «auto» (predefinito), «essential» o «full». Con «auto» decide la prima volta che
// questa versione vede l'utente, e lo ricorda in globalState: chi usava già Maat Studio resta sulla completa, chi arriva
// adesso parte dall'essenziale. Il pannello ha un interruttore che scrive l'impostazione (essential o full).
// Niente vscode qui: riceve globalState (get/update) e il valore dell'impostazione, così si prova senza VS Code.

const MODES = ['essential', 'full'];
const KEY_DEFAULT = 'maatStudio.panelModeDefault'; // la scelta di «auto», fatta una volta sola
const KEY_MORE = 'maatStudio.overviewMore';         // «Mostra di più» nella panoramica essenziale, ricordato per utente

// Segni che l'utente c'era già prima di questa versione: gli stessi ricordi del giro guidato e della configurazione.
const SEEN_KEYS = ['maatStudio.tourDone', 'maatStudio.engineChosen', 'maatStudio.welcomeLater'];
function existingUser(gs, projectsKey) {
  if (!gs || typeof gs.get !== 'function') return false;
  if (SEEN_KEYS.some(k => !!gs.get(k, false))) return true;
  const list = projectsKey ? gs.get(projectsKey, []) : [];
  return Array.isArray(list) && list.length > 0;
}

// La modalità di «auto»: decisa alla prima chiamata e poi sempre la stessa (anche quando l'utente diventa «esistente»).
function autoMode(gs, projectsKey) {
  const saved = gs && typeof gs.get === 'function' ? gs.get(KEY_DEFAULT, null) : null;
  if (MODES.includes(saved)) return saved;
  const m = existingUser(gs, projectsKey) ? 'full' : 'essential';
  if (gs && typeof gs.update === 'function') Promise.resolve(gs.update(KEY_DEFAULT, m)).catch(() => {});
  return m;
}

// L'impostazione vince; «auto», vuoto o un valore sconosciuto ⇒ la scelta ricordata.
function resolve(setting, gs, projectsKey) {
  return MODES.includes(setting) ? setting : autoMode(gs, projectsKey);
}
const other = m => (m === 'essential' ? 'full' : 'essential');
const normalize = m => (MODES.includes(m) ? m : null);

module.exports = { MODES, KEY_DEFAULT, KEY_MORE, existingUser, autoMode, resolve, other, normalize };
