# Maat Studio

Le task di Claude Code in un diagramma: progetti → task → fasi.

Ogni task ha un ramo e un worktree suoi, e un terminale di VS Code con Claude e `/maat:change`. Il pannello mostra:
- la fase di ogni task: piano, codice e test, revisione, prova reale, fatta;
- chi lavora e chi aspetta una tua risposta. Le risposte si danno con un clic;
- i file che due task toccano insieme, anche quelli solo previsti dal piano;
- in che ordine unire le task, con una simulazione che non tocca niente;
- le anteprime delle app avviate dalle task, dentro VS Code o nel browser.

## Cosa serve

- **Git 2.38 o successivo**, per la simulazione delle unioni.
- **L'estensione Claude Code**. Maat Studio usa il suo `claude`; un altro si indica in `maatStudio.claudePath`.
- **Maat 2.0.2 o successivo**, per vedere le fasi. Senza, la task risulta «Claude sta lavorando» finché non compare il registro in `.maat/`.

## Come si usa

1. Apri la vista **Maat Studio** dalla barra delle attività. I repository git aperti in VS Code ci sono già; altri si aggiungono con **+ Progetto**.
2. **+ Nuova task**: scrivi cosa deve cambiare. Prima di partire, Maat Studio avvisa se la richiesta probabilmente tocca file su cui lavora già un'altra task.
3. Segui le task nel diagramma. Quando una diventa gialla, Claude aspetta te: rispondi dal pannello a destra o nel terminale.
4. Quando una task è **fatta**, premi **Unisci…**:
   - prima controlla la cartella principale e simula l'unione;
   - poi chiede conferma;
   - salva in un commit le modifiche della task e fa `git merge --no-ff` nel ramo principale.

## Dove scrive

- `<cartella git comune>/maat-studio/tasks.json`: l'elenco delle task. È comune a tutti i worktree e resta fuori dal repository.
- `.maat/status.json` in ogni worktree: lo stato scritto da Maat. È escluso da git tramite `info/exclude`, senza toccare `.gitignore`.
- I worktree stanno accanto alla cartella del progetto: `<progetto>-<nome-task>`.

Maat Studio non fa push e non cancella niente senza una conferma.
