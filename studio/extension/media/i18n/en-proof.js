// Traduzioni in inglese (MAAT-03, validità delle prove salvate): testo italiano esatto, come scritto dentro L(...) → testo inglese.
(function (root) {
  const d = {
    "dipendenze installate o strumenti non verificabili per la prova": "installed dependencies or tools cannot be verified for the check",
    "le dipendenze installate o gli strumenti non sono verificabili per l'esito dei test.": "the installed dependencies or tools cannot be verified for the test result.",
    "dopo i test sono cambiati le dipendenze installate o gli strumenti ({0}).": "the installed dependencies or tools changed after the tests ({0}).",
    "strumenti nel PATH": "tools on the PATH",
    "sistema operativo": "operating system",
    "l'esito dei test non registra l'ambiente in cui è stato ottenuto (versione di prima, o ambiente cambiato durante la corsa).": "the test result does not record the environment it was obtained in (earlier version, or environment changed during the run).",
    "dopo il confronto con {0} sono cambiati le dipendenze installate o gli strumenti del repository.": "the repository's installed dependencies or tools changed after the comparison with {0}.",
    "Dopo la prova insieme sono cambiati le dipendenze installate o gli strumenti (o non sono verificabili): va rifatta.": "The installed dependencies or tools changed after the combined check (or cannot be verified): it must be run again.",
    "La prova insieme è di più di 7 giorni fa: va rifatta.": "The combined check is more than 7 days old: it must be run again.",
    "{0} Rifai i test per unirla.": "{0} Run the tests again to merge it.",
    "{0} Non sono riuscito a rifare i test per troppo tempo: rifalli tu.": "{0} I could not run the tests again for too long: run them yourself.",
    "{0} I test della task sono in corso da troppo tempo (qui o in un'altra finestra): quando finiscono, rifai i test per unirla.": "{0} The task's tests have been running for too long (here or in another window): when they finish, run the tests again to merge it.",
    "{0} Ho già rifatto i test {1} volte e l'ambiente cambia ancora: rifai i test quando le dipendenze sono a posto.": "{0} I already ran the tests again {1} times and the environment keeps changing: run the tests again once the dependencies are settled.",
    "─── «{0}»: {1} Rifaccio i test prima di unirla.": "─── “{0}”: {1} Running the tests again before merging it.",
    "le dipendenze installate o gli strumenti della prova d'integrazione non sono verificabili o cambiano ancora, più volte: rifai i test quando sono a posto.": "the installed dependencies or tools of the integration check cannot be verified or keep changing, more than once: run the tests again once they are settled.",
    "Le dipendenze installate o gli strumenti sono cambiati mentre «{0}» si univa: DEV non parte da solo.": "The installed dependencies or tools changed while “{0}” was being merged: DEV does not start on its own.",
  };
  if (typeof module === 'object' && module.exports) module.exports = d; else root.MaatI18nEN = Object.assign(root.MaatI18nEN || {}, d);
})(typeof window !== 'undefined' ? window : globalThis);
