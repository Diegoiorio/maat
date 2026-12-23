# Maat Studio

Dall'idea alla modifica unita, con Claude Code: specifiche, domande, task in parallelo, test e unioni in un solo pannello.

## Installazione

Un comando nel terminale. Installa l'estensione in VS Code, propone VS Code e Git se mancano e alla fine apre VS Code:

- **Windows** (PowerShell): `irm https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.ps1 | iex`
- **Mac e Linux**: `curl -fsSL https://raw.githubusercontent.com/Diegoiorio/maat/main/studio/install.sh | sh`

In alternativa: scarica il `.vsix` dalle [Releases](https://github.com/Diegoiorio/maat/releases) e in VS Code usa
«Installa da VSIX…» nel menu «…» del pannello delle estensioni. Gli aggiornamenti arrivano da soli: una volta al giorno
Maat Studio guarda se c'è una versione nuova e propone «Aggiorna» (si spegne con `maatStudio.updates`; a mano:
«Maat Studio: Cerca aggiornamenti»).

**Claude Code o Codex.** Nella pagina Benvenuto scegli con quale agente lavori (impostazione `maatStudio.engine`).
Con **Codex** (beta) le task e le specifiche girano nella CLI di Codex con le skill di Maat 2.2.0; «Configura automaticamente»
installa l'estensione Codex, apre l'accesso con l'account ChatGPT e installa Maat in Codex. Differenze: le specifiche
riprendono l'ultima sessione della cartella (Codex non permette di sceglierla all'avvio), il microfono nei campi è la
dettatura di VS Code se Claude Code non c'è, e la guardia di Maat su Codex ferma i comandi rischiosi invece di chiedere.

**Per cominciare basta installare l'estensione.** Al primo avvio si apre la pagina **Benvenuto**: tre passi (Claude
Code, accesso a Claude, Maat) che si controllano da soli e un solo pulsante, **✦ Configura automaticamente**. L'unica cosa che fai tu
è l'accesso nel browser con il tuo account claude.ai; il resto lo fa l'estensione, saltando quello che c'è già. Se
preferisci, la stessa strada è nella guida di VS Code (*Guida introduttiva → Maat Studio: per cominciare*) e
nella palette dei comandi («Maat Studio: Benvenuto»). «Più tardi» la rimanda finché non la riapri tu.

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
- **File in comune, subito.** Appena due task cambiano davvero lo stesso file arriva un avviso, non solo nella vista
  Unioni: **Metti in fila** fa unire la più recente dopo l'altra, **Avvisa Claude** scrive alla più recente di tenere
  piccole le modifiche a quel file.
- **Unioni senza sorprese.** Il pannello segnala i file in comune tra le task, propone l'ordine di unione e lo simula
  senza toccare niente. Prima di unire mostra le righe e l'esito dei test.
- **Notifiche** quando Claude aspetta te, quando una specifica è pronta e quando una task è fatta.
- **Dal vivo.** Per ogni sessione di Claude il pannello legge la sua trascrizione, senza modificarla:
  - **Adesso**, nella home: cosa sta facendo ogni sessione, in tutti i progetti;
  - la scheda **Dal vivo** della task: file letti e modificati, comandi, ricerche, il piano di Claude, i token e quanto
    contesto è occupato;
  - un avviso se una sessione dice di lavorare ma da più di 6 minuti non fa niente (spesso aspetta un permesso).
- **La giornata.** Una riga per task: quando Claude ha lavorato (piano, codice, revisione), quando ha aspettato te e
  quando era ferma. In cima, il totale del lavoro, il totale dell'attesa e l'attesa più lunga.
- **Mentre eri via.** Se il pannello resta nascosto o fermo per più di 10 minuti, al ritorno la home riassume cosa è
  successo nel frattempo: domande nuove, task fatte, test rossi, specifiche pronte. Quello già sistemato è in grigio.
- **Una alla volta.** Premi Spazio: le cose che aspettano te arrivano in fila, una per schermata, con quello che
  serve per sbrigarle lì (il modulo delle risposte, i controlli prima di unire, la specifica da approvare). ← → per
  spostarti, Esc per uscire.
- **Task, in tutti i progetti.** I numeri della home (attive, al lavoro, da unire, unite oggi) si cliccano: aprono la
  lista delle task filtrata per stato. Le ferme dicono da quanto, quelle in attesa dicono quale task aspettano.
- **Seconda proposta.** Su una task, «+ Seconda proposta» fa partire un'altra sessione di Claude sulla stessa richiesta,
  in un worktree suo, con l'approccio libero. Quando sono fatte le vedi a confronto (riassunto, file, righe, test,
  fuori piano): «Scegli e unisci…» la unisce (con la solita conferma) e poi propone di scartare le altre. Le proposte restano fuori da «Unisci tutte» e non
  danno l'avviso dei file in comune fra loro.
  «✦ Fatti consigliare» apre una sessione di Claude che legge le differenze di ogni proposta, in sola lettura, e
  scrive quale consiglia e perché: il verdetto compare sopra le schede, con la proposta consigliata evidenziata.
- **Configura automaticamente.** Dalla pagina Benvenuto o, se manca qualcosa, dall'avviso «Prima di cominciare» con «✦ Configura automaticamente» (anche dalla palette dei
  comandi: «Maat Studio: Configura automaticamente»): installa Claude Code se manca, apre l'accesso nel browser e aspetta che tu
  finisca, installa Maat per te (`--scope user`: vale in tutti i progetti e nei worktree, nessun file del progetto cambia).
- **Voce in ogni campo.** Nell'angolo di ogni campo c'è 🎙: clic, parla, clic di nuovo (o Invio) e il testo arriva nel
  campo, in coda a quello che c'è. Esc annulla. Mentre ascolta il campo pulsa in rosso, mentre trascrive è azzurro.
  Il microfono si sceglie in Configurazione («🎙 Microfono nei campi», impostazione `maatStudio.dictation`):
  - **Automatico** (predefinito): segue il motore in uso. Claude → microfono di Claude, Codex → OpenAI; se non si può, la
    dettatura di Windows (altrove quella di VS Code), e il pannello dice perché.
  - **Claude**: la dettatura di Claude Code, pilotata in una sessione nascosta (modalità *tap*). Un aggancio (hook
    `UserPromptSubmit`) passa il testo a Maat Studio e blocca il messaggio: il modello non lo legge, nessun token.
    Serve l'accesso con l'account claude.ai.
  - **OpenAI**: registra sul PC e trascrive con `gpt-transcribe` usando la tua chiave API, conservata nel portachiavi di
    VS Code (o nella variabile `OPENAI_API_KEY`). Si paga a minuto. Fuori da Windows serve sox (o arecord o ffmpeg).
  - **Windows**: preme Win+H per te; la dettatura di Windows scrive direttamente nel campo. Gratuita.
  - **VS Code**: la dettatura di VS Code in un editor accanto, poi «Inserisci».
- **Parla con Claude e Racconta a voce.** «Parla», «Rispondi a voce» e «Dilla a voce» portano nella sessione di Claude
  della task o della bozza, con il microfono acceso. «Racconta a voce», in Nuova specifica, apre una sessione che ti
  ascolta e poi fa le domande e scrive la specifica.
- **Un unico testo o per sezioni.** In Nuova specifica scegli se scrivere (o dettare) tutto in un testo solo o per
  sezioni guidate; Maat Studio ricorda l'ultima scelta.
- **Prossima mossa.** In cima alla home, la cosa più utile da fare adesso: rispondere, unire, riprendere.
- **Resoconto.** Un markdown della giornata, per una riunione o un passaggio di consegne: unite, da unire, al lavoro,
  domande aperte, specifiche e tempo.
- **Ricerca e tasti.** Ctrl+K (o `/`) cerca tra azioni, task, specifiche e progetti. `Spazio` una alla volta, `n` nuova specifica, `i` da fare
  per te, `h` home, `j`/`k` task successiva e precedente, `t` terminale, `d` differenze, `1`–`6` schede, `?` l'elenco.
- **Regole del progetto.** Scritte una volta nella scheda Specifiche, finiscono in fondo a ogni specifica: per esempio
  «i test si scrivono con vitest» o «non toccare legacy/».
- **Prima di cominciare.** Il pannello controlla da solo se Maat è installato per il progetto (e in che versione), se
  git è abbastanza recente, se trova `claude` e se c'è un comando per i test. Se qualcosa manca lo dice nella
  Panoramica, con i comandi da copiare, e chiede conferma prima di avviare Claude senza Maat.
- **Meno clic:**
  - **Accetta le consigliate** riempie il modulo con le risposte consigliate da Claude;
  - **Riprendi tutte** riapre insieme le sessioni chiuse;
  - **Unisci tutte le pronte** unisce le task fatte nell'ordine proposto, salta quelle con i test rossi e si ferma al
    primo problema;
  - i test partono da soli quando una task è fatta (`maatStudio.autoTests`);
  - **Anteprima** nello studio mostra il testo esatto che riceverà Claude.

## Cosa serve

- **Git 2.38 o successivo**, per la simulazione delle unioni.
- **L'estensione Claude Code.** Maat Studio usa il suo `claude`; un altro si indica in `maatStudio.claudePath`.
  «Configura automaticamente» la installa se manca.
- **Maat 2.1.0 o successivo** (anche questo lo installa «Configura automaticamente»), per le specifiche (`/maat:spec`) e per il piano, i test e il riepilogo nel pannello. Con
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
  - `settings.json`: il comando dei test e le regole del progetto.
- In `.maat/status.json` e `.maat/studio/`, in ogni worktree: lo stato scritto da Maat, la specifica e le risposte. Sono
  esclusi da git tramite `info/exclude`, senza toccare `.gitignore`.
- I worktree stanno accanto alla cartella del progetto: `<progetto>-<nome-task>`.

In sola lettura: le trascrizioni di Claude Code in `~/.claude/projects/` (o in `CLAUDE_CONFIG_DIR`), per la vista
dal vivo.

Maat Studio non fa push e non cancella niente senza una conferma.

## Limiti

- Le risposte arrivano a Claude come una riga scritta nel suo terminale, che gli dice di leggere il file delle risposte.
- La previsione dei file in comune, prima che il piano esista, si basa sulle parole della richiesta.
- Il pannello mostra i token delle sessioni, non il costo in euro.
- La giornata si ricostruisce dai cambi di stato registrati mentre il pannello era attivo.
- Con più finestre di VS Code aperte sugli stessi progetti, ognuna li controlla e manda le sue notifiche.
