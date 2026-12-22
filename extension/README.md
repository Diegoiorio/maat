# Maat Studio

Dall'idea alla modifica unita, con Claude Code: specifiche, domande, task in parallelo, test e unioni in un solo pannello.

- **Studio delle specifiche.** Scrivi la richiesta in modo guidato (titolo, obiettivo, cosa deve succedere, criteri di
  accettazione, fuori ambito, vincoli, dove) oppure tutta insieme. A fianco, mentre scrivi:
  - la qualità della bozza, da 0 a 100;
  - i suggerimenti: cosa manca, le parole vaghe, le aree delicate;
  - i file che toccheresti insieme ad altre task.
- **Tre modi di partire:**
  - **Fammi le domande:** Claude legge il codice, chiede e poi scrive la specifica completa;
  - **Brainstorming:** Claude propone 3–5 strade, con pro e contro;
  - **Avvia subito la task:** se la specifica è già completa.
- **Profondità delle domande:**
  - **minima:** solo l'indispensabile;
  - **media:** casi limite, errori, permessi;
  - **massima:** alternative, rischi, cose non considerate.
- **Risposte in un modulo.** Le domande di Claude arrivano come schede, con opzioni, la consigliata e il «perché lo
  chiedo». Su ogni domanda puoi scegliere, scrivere o lasciare «decidi tu». Puoi anche accettare i suggerimenti di Claude
  e scegliere le idee. Si invia con **Invia a Claude** o Ctrl+Invio.
- **Ogni task ha:**
  - un suo ramo, un suo worktree e un terminale con Claude e `/maat:change`;
  - la percentuale di completamento, la fase e il punto del piano su cui lavora adesso;
  - i file toccati con le righe +/−, i commit, i test (con lo storico) e la cronologia.
- **Più progetti insieme.** La pagina **Tutti i progetti** mostra la percentuale di ogni progetto, «Da fare per te» e
  l'attività recente.
- **Unioni senza sorprese.** Il pannello segnala i file in comune tra le task, propone l'ordine di unione e lo simula
  senza toccare niente. Prima di unire mostra le righe e l'esito dei test.
- **Notifiche** quando Claude aspetta te, quando una specifica è pronta e quando una task è fatta.

## Cosa serve

- **Git 2.38 o successivo**, per la simulazione delle unioni.
- **L'estensione Claude Code.** Maat Studio usa il suo `claude`; un altro si indica in `maatStudio.claudePath`.
- **Maat 2.1.0 o successivo**, per le specifiche (`/maat:spec`) e per il piano, i test e il riepilogo nel pannello. Con
  Maat 2.0.2 si vedono solo le fasi.

## Come si usa

1. Apri **Maat Studio** dalla barra delle attività, oppure premi Ctrl+Alt+M. I repository git aperti in VS Code ci sono
   già; altri si aggiungono con **+ Progetto**.
2. **Nuova specifica**: scegli un modello (funzione, difetto, interfaccia, riordino, prestazioni) o parti da zero.
   Scrivi, guarda i suggerimenti, poi scegli come partire e quanto in profondità vuoi le domande.
3. Quando una task o una specifica diventa **gialla**, Claude aspetta te. **Da fare per te** (la campanella) le elenca
   tutte. Rispondi nel modulo, oppure nel terminale.
4. La specifica scritta da Claude si rilegge, e si ritocca nell'editor se serve. Poi **Fanne una task**.
5. **Test** esegue il comando dei test del progetto nel worktree della task. Il comando si riconosce da solo (npm,
   pytest, go, cargo, maven, gradle…) o si sceglie nelle impostazioni del progetto.
6. Quando una task è **fatta**, premi **Unisci…**:
   - prima controlla la cartella principale e simula l'unione;
   - poi chiede conferma;
   - salva in un commit le modifiche della task e fa `git merge --no-ff` nel ramo principale.

Se chiudi VS Code mentre Claude aspetta, le risposte non si perdono. Al prossimo invio Maat Studio riapre la sessione
giusta e Claude le legge. Ogni specifica ha la sua sessione di Claude.

## Dove scrive

- Nella `<cartella git comune>/maat-studio/`, comune a tutti i worktree e fuori dal repository:
  - `tasks.json`: le task;
  - `drafts/`: le bozze;
  - `activity.jsonl`: la cronologia;
  - `tests/`: gli ultimi esiti dei test;
  - `settings.json`: il comando dei test.
- In `.maat/status.json` e `.maat/studio/`, in ogni worktree: lo stato scritto da Maat, la specifica e le risposte. Sono
  esclusi da git tramite `info/exclude`, senza toccare `.gitignore`.
- I worktree stanno accanto alla cartella del progetto: `<progetto>-<nome-task>`.

Maat Studio non fa push e non cancella niente senza una conferma.

## Limiti

- Le risposte arrivano a Claude come una riga scritta nel suo terminale, che gli dice di leggere il file delle risposte.
- La previsione dei file in comune, prima che il piano esista, si basa sulle parole della richiesta.
- Il pannello non mostra i costi delle sessioni.
- Con più finestre di VS Code aperte sugli stessi progetti, ognuna li controlla e manda le sue notifiche.
