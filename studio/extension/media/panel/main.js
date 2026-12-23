// Pannello di Maat Studio — avvio: «ready» all'estensione e window.__maatStudio.
'use strict';

  send('ready', {});
  window.__maatStudio = { away: min => { awayFrom = Date.now() - min * 60000; awayTo = Date.now(); render(); },
    render: d => { data = d; render(); }, go: (o) => { if (o.view) view = o.view; if (o.project) selProject = o.project; if (o.task !== undefined) selTask = o.task; if (o.draft !== undefined) selDraft = o.draft; if (o.dtab) dtab = o.dtab; render(); },
    newSpec: how => newStudio(how), palette: q => { openPalette(); if (q) { const i = document.getElementById('palq'); i.value = q; i.dispatchEvent(new Event('input')); } }, keys: () => helpKeys(), studio: () => studio, setStudio: s => { studio = s; view = 'studio'; rerenderMain(); }, form: k => forms[k], hits: h => { hits = h; },
  };
