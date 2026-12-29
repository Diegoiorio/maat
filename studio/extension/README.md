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

**Claude Code o Codex.** Nella pagina Configurazione scegli con quale agente lavori (impostazione `maatStudio.engine`).
Con **Codex** (beta) le task e le specifiche girano nella CLI di Codex con le skill di Maat 2.2.0; «Configura automaticamente»
installa l'estensione Codex, apre l'accesso con l'account ChatGPT e installa Maat in Codex. Sessioni, attività e token
di Codex si leggono dai suoi file locali (vedi «Sessioni di Codex»). Differenze: il microfono nei campi è la
dettatura di VS Code se Claude Code non c'è, e la guardia di Maat su Codex ferma i comandi rischiosi invece di chiedere.

**Lingua.** L'interfaccia è in inglese; in Configurazione scegli «Italiano» (impostazione `maatStudio.language`).

**Installato a mano?** «↻ Ricontrolla» in Configurazione (o il comando «Maat Studio: Ricontrolla l'installazione»)
rilegge programma, accesso e Maat e dice cosa risulta; da lì cambi anche il motore in uso con «Usa questo».

**Claude Code nativo o Maat Assurance.** Le task partono per default con **Claude Code** com'è, ognuna nella sua
cartella e nel suo ramo: a fine turno il pannello dice che tocca a te (rivedi, chiedi altro o «Segna fatta»), e Maat non
serve. **Maat Assurance** aggiunge piano, revisione indipendente, prova reale e registro: la scegli per una task quando
la crei, o come predefinita in Configurazione (impostazione `maatStudio.taskMode`). Le specifiche guidate (domande,
brainstorming) usano Maat.

**Per cominciare basta installare l'estensione.** Al primo avvio si apre la pagina **Configurazione**: tre passi (Claude
Code, accesso a Claude, Maat) che si controllano da soli e un solo pulsante, **✦ Configura automaticamente**. L'unica cosa che fai tu
è l'accesso nel browser con il tuo account claude.ai; il resto lo fa l'estensione, saltando quello che c'è già. Se
preferisci, la stessa strada è nella guida di VS Code (*Guida introduttiva → Maat Studio: per cominciare*) e
nella palette dei comandi («Maat Studio: Benvenuto»). «Più tardi» la rimanda finché non la riapri tu.

**Un dubbio? La Guida.** Ogni vista e ogni sezione del pannello ha un **?** che spiega cosa stai guardando e cosa fare;
**F1** (o il pulsante **Guida** nell'intestazione, o «Maat Studio: Guida» nella palette) apre la Guida completa: concetti,
viste, legenda di colori e simboli, glossario, tasti rapidi, problemi frequenti e cosa si può annullare, con la ricerca.
Le domande di Claude arrivano come schede: perché te lo chiede, le scelte con cosa comporta ognuna, quella consigliata e
il perché, e sempre «Decidi tu» o «Non so: scegli la più prudente». Nel pannello, un **consiglio** alla volta ti dice la
prossima mossa utile (test da rifare, ordine di unione, due task sullo stesso file) con il pulsante per farla.

- **Studio delle specifiche.** Scrivi la richiesta in modo guidato (titolo, obiettivo, cosa deve succedere, criteri di
  accettazione, fuori ambito, vincoli, dove) oppure tutta insieme. A fianco, mentre scrivi:
  - la qualità della bozza, da 0 a 100;
  - i suggerimenti: cosa manca, le parole vaghe, le aree delicate;
  - i file che toccheresti insieme ad altre task.
- **Allegati.** Una specifica può portare screenshot e file per Claude: incolla uno screenshot (Ctrl+V), «Scegli file…»
  o trascinali tenendo premuto Maiusc. Lasciato cadere su un campo o su un criterio, nel testo compare anche
  «(allegato: nome)». Claude li riceve con la richiesta e li apre; restano fuori da git.
- **Chiedi una modifica.** Dopo aver provato una task fatta, scrivi cosa cambiare (anche con screenshot): Claude lo fa
  nella stessa task, poi test e unione come sempre. Se è già unita, nasce una task nuova «Modifica: …».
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
  - un suo ramo, un suo worktree e un terminale con Claude Code (con `/maat:change` se la task è in Maat Assurance);
  - la percentuale di completamento, la fase e il punto del piano su cui lavora adesso. La barra dice da dove viene il
    numero: **piena** se è osservato (voci del piano spuntate, valore scritto da Maat, task fatta), **tratteggiata e
    con «≈»** se è stimato dalla fase. In Claude Code nativo senza piano non c'è percentuale: c'è l'ultima attività;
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
- **Configura automaticamente.** Dalla pagina Configurazione o, se manca qualcosa, dall'avviso «Prima di cominciare» con «✦ Configura automaticamente» (anche dalla palette dei
  comandi: «Maat Studio: Configura automaticamente»): installa Claude Code se manca, apre l'accesso nel browser e aspetta che tu
  finisca, installa Maat per te (`--scope user`: vale in tutti i progetti e nei worktree, nessun file del progetto cambia).
- **Sistema tutto automaticamente.** In cima al riquadro «Da sistemare» (e nella palette: «Maat Studio: Sistema tutto
  automaticamente») corregge le voci una dopo l'altra: trova claude o codex dove li mettono gli installatori e ne scrive il
  percorso, installa o aggiorna Maat, apre l'accesso nel browser, riconosce e verifica il comando dei test, committa
  `.claude/settings.json` nel ramo principale (dopo una conferma che nomina file e ramo; mai push), installa git con winget o
  brew (dopo una conferma). Il cambio dell'account resta a te: il comando è pronto nel terminale. Ogni voce ha anche il suo
  pulsante; alla fine un riepilogo dice cosa è sistemato, cosa resta a te e cosa non è riuscito, con il motivo.
- **Voce in ogni campo.** Nell'angolo di ogni campo c'è 🎙: clic, parla, clic di nuovo (o Invio) e il testo arriva nel
  campo, in coda a quello che c'è. Esc annulla. Mentre ascolta il campo pulsa in rosso, mentre trascrive è azzurro.
  Il microfono si sceglie in Configurazione («🎙 Microfono nei campi», impostazione `maatStudio.dictation`):
  - **Dal vivo** (predefinito se c'è Chrome o Edge): una finestrella «Microfono di Maat» ascolta con il riconoscimento
    vocale del browser e il testo compare nel campo mentre parli, a pezzi di poche parole (grigio finché è
    provvisorio). La finestrella si apre una volta e si riusa; mentre ascolta resta in primo piano (su Windows), Fine o
    Invio chiude, Esc rimette il campo com'era, e se la chiudi a metà il campo tiene quello che hai già detto.
    Gratuita.
    - **Sul PC o in rete.** Con Chrome 139 o successivo il riconoscimento può girare **sul PC**: l'audio non esce dal
      computer e funziona senza rete. La prima volta la finestrella propone «Scarica il riconoscimento sul PC» (una
      volta, circa 200 MB, lo scarica Chrome). Finché non c'è, usa il servizio vocale del browser **in rete** (Google
      per Chrome, Microsoft per Edge: l'audio va a loro) e lo scrive nella finestrella.
    - **Lingua.** Proposta dalla lingua del pannello; nella finestrella c'è «Lingua» (Italiano / English), e la scelta
      resta. Se la rete salta, riprova da sola.
    - Con Maat Studio parla solo in locale (127.0.0.1, con una chiave casuale) e ha un profilo suo, dove restano il
      permesso del microfono e la lingua scaricata.
  - **Automatico**: dal vivo se c'è un browser; altrimenti segue il motore in uso. Claude → microfono di Claude, Codex → OpenAI; se non si può, la
    dettatura di Windows (altrove quella di VS Code), e il pannello dice perché.
  - **Claude**: la dettatura di Claude Code, pilotata in una sessione nascosta (modalità *tap*); niente parole dal vivo, Claude Code le mostra solo nel suo terminale. Un aggancio (hook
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
  - **Prova insieme** unisce le task pronte in una cartella temporanea ed esegue lì i test: trova i problemi che
    nascono solo dall'unione, anche senza conflitti, senza toccare il ramo principale né le task. «Unisci tutte» la
    propone prima di unire due o più task, e con i test rossi insieme non unisce nulla;
  - i test partono da soli quando una task è fatta (`maatStudio.autoTests`);
  - **Anteprima** nello studio mostra il testo esatto che riceverà Claude.

## Cosa serve

- **Git 2.38 o successivo**, per la simulazione delle unioni.
- **L'estensione Claude Code.** Maat Studio usa il suo `claude`; un altro si indica in `maatStudio.claudePath`.
  «Configura automaticamente» la installa se manca.
- **Maat 2.1.0 o successivo** (anche questo lo installa «Configura automaticamente»), per le specifiche (`/maat:spec`) e per il piano, i test e il riepilogo nel pannello. Con
  Maat 2.0.2 si vedono solo le fasi.

## Compatibilità

| Componente | Supportato | Come si verifica |
|---|---|---|
| VS Code | 1.85 o successivo | Test automatici con un VS Code finto; un test d'integrazione in un VS Code vero su Windows |
| Node | Quello dentro VS Code (niente da installare) | La logica gira in CI su Node 18, 20, 22 e 24 (Linux) e 20 (macOS) |
| Sistema | Windows 10/11, macOS, Linux | CI: logica su Linux e macOS, `install.ps1` su Windows, `install.sh` su Linux e macOS. Uso vero: Windows |
| Git | 2.38 o successivo | Tutti i test usano git vero |
| Claude Code (predefinito) | L'estensione di VS Code, o la CLI `claude`, con l'accesso fatto | Un `claude` finto nei test; sessioni a mano con Claude Code vero su Windows |
| Codex (beta) | La CLI di Codex, con l'accesso a ChatGPT | Un `codex` finto nei test; non ancora provato da capo a fondo con la CLI vera (lista di controllo nelle note di rilascio) |
| Maat | 2.1.0 o successivo con Claude Code; 2.2.0 o successivo con Codex | Controllato all'avvio; «Configura automaticamente» lo installa per te |
| GitHub CLI (`gh`) | Facoltativa | Pull request e issue passano dall'API di GitHub, con il token di `GH_TOKEN`, del gestore delle credenziali di git o di `gh auth token` |
| Comandi di test e di deploy | I tuoi, eseguiti dalla shell del sistema (`sh` su macOS e Linux, `cmd.exe` su Windows) | Comandi veri nei test su Linux e macOS |

## Schermate

Dati di esempio, tema scuro. Le stesse viste in inglese sono in `media/screenshots/en/`.

**Flusso**: una riga per task, le fasi da sinistra a destra; le etichette dicono cosa sta facendo ognuna e chi aspetta.
↻ 2 sulla prima: i test sono tornati verdi dopo due giri di correzione automatica.

![La scheda Flusso con cinque task in fasi diverse](media/screenshots/it/1-flow.png)

**Dettaglio della task**: riepilogo, test e simulazione dell'unione, con il pulsante per unire.

![Una task fatta con i test verdi, pronta da unire](media/screenshots/it/2-task-tests.png)

**Un permesso nel pannello**: quando Claude chiede di eseguire un comando, il pannello mostra il comando con **Sì,
procedi** e **No**, senza cercarlo nel terminale.

![Claude chiede il permesso per npm install: il comando e i pulsanti nel pannello](media/screenshots/it/3-permission.png)

**Nuova specifica**: scrivi cosa vuoi con la guida, poi scegli domande di Claude, brainstorming o task subito.

![L'editor della specifica con titolo, obiettivo, comportamento e criteri di accettazione](media/screenshots/it/4-new-spec.png)

**Tutti i progetti**: l'avanzamento medio, la prossima mossa che aspetta te, cosa sta facendo ogni agente.

![La vista iniziale con l'anello del progetto e la prossima mossa](media/screenshots/it/5-home.png)

## Come si usa

1. Apri **Maat Studio** dalla barra delle attività, oppure premi Ctrl+Alt+M. I repository git aperti in VS Code ci sono
   già; altri si aggiungono con **+ Progetto**.
2. **Nuova specifica**: scegli un modello (funzione, difetto, interfaccia, riordino, prestazioni) o parti da zero.
   Scrivi, guarda i suggerimenti, poi scegli come partire e quanto in profondità vuoi le domande.
3. Quando una task o una specifica diventa **gialla**, Claude aspetta te. **Da fare per te** (la campanella) le elenca
   tutte. Rispondi nel modulo, oppure nel terminale.
4. La specifica scritta da Claude si rilegge, e si ritocca nell'editor se serve. Poi **Fanne una task**.
5. **Test** esegue il comando dei test del progetto nel worktree della task. Il comando si riconosce da solo (npm,
   pytest, go, cargo, maven, gradle…) o si sceglie nelle impostazioni del progetto. Quando non sta nella radice
   (monorepo con turbo, nx, pnpm, lerna o workspaces; frontend e backend in cartelle diverse), «Configura
   automaticamente» lo trova nelle sottocartelle, con una fiducia e il motivo, lo verifica con una prova veloce (l'elenco
   dei test, come `pytest --collect-only` o `vitest list`, oppure una corsa breve) e lo salva; con più parti crea una
   suite per parte. Se è dubbio, una lista con il più probabile già selezionato.
   - **Più suite di verifica**: dal pulsante del comando si aggiungono altre suite (frontend, backend, integrazione,
     end-to-end, build…), proposte dai file del progetto con il motivo (script `test`, `test:e2e`, `build` di
     package.json, pytest, go test, cargo test…) o scritte a mano; clic su una suite per rinominarla, cambiarne il
     comando, disattivarla o toglierla. Senza suite aggiunte vale il solo comando dei test, come prima.
   - Ogni suite ha il suo esito, legato al codice provato: nella task una chip per suite (✓ verde, ✕ rossa, ↻ da rifare,
     ○ non eseguita); clic sulla chip per eseguire solo quella. La task è verde solo se tutte le suite che decidono
     sono verdi su questo codice.
   - Una suite lunga (end-to-end) si può segnare **solo a richiesta**: non parte da sola e non blocca l'unione, ma si
     vede che non è stata eseguita. La prova insieme esegue le stesse suite sul codice unito.
6. Quando una task è **fatta**, premi **Unisci…**:
   - chiede in quale ramo unire (proposto quello da cui la task è partita: anche la task nuova chiede da quale ramo
     partire, proposto quello aperto nella cartella del progetto);
   - controlla la cartella principale e simula l'unione: modifiche non salvate in altri file vanno bene, negli stessi
     file no (con il pulsante per il Controllo del codice sorgente); un ramo non aperto si unisce senza toccare la
     cartella;
   - poi chiede conferma, salva in un commit le modifiche della task e fa `git merge --no-ff`.
   - Una task non unita si toglie con **Annulla e cancella**: prima ne salva una copia in `refs/maat-backup/<id>`.
7. Il **Flusso** mostra il percorso di ogni task come un grafo: Codice → Test → Unione → DEV → Produzione. I test sono
   un nodo (in corso, verdi, rossi, saltati per scelta); «senza test» va dritto all'unione; i test rossi tornano al
   codice con il numero di giri (↺ ×N). Ogni pallino si clicca.
8. **DEV e produzione**: i comandi di pubblicazione li scrivi tu, per progetto (Maat Studio non ne sceglie). La
   produzione parte solo dopo DEV, sullo stesso commit, e solo con una conferma esplicita; l'esito e le ultime righe
   restano, e il Flusso mostra quali task sono in DEV e in produzione.

### Issue di GitHub

Se il progetto ha un remote su GitHub, accanto a **Ricevi** e **Invia** c'è **# Issue** (anche in **Cerca**, Ctrl+K):
elenca le Issue aperte (fino a 50) e fa una task da quella che scegli, con la modalità predefinita. Titolo e corpo
diventano la richiesta; il titolo della task comincia con `#N` e i commit dell'unione dicono `Refs #N`. L'Issue non si
chiude né si modifica.

Dopo la Issue si sceglie **Task subito** (la prima scelta) oppure **Specifica prima**: in quel caso nasce una bozza di
specifica con il titolo e il testo della Issue, che completi tu o fai completare a Claude come le altre. Quando la bozza
diventa una task, il riferimento alla Issue passa alla task (quindi `Refs #N` all'unione).

**Pull request collegate.** Nel dettaglio di una task (o di una bozza) nata da una Issue c'è la riga «Issue #N · PR
collegate»: col clic Maat Studio chiede a GitHub le PR che citano la Issue (la sua cronologia, eventi
«cross-referenced») e, se il ramo della task è pubblicato sul remote, quelle aperte da quel ramo. Ognuna compare come
«PR #M (aperta / unita / chiusa)»; i link si aprono nel browser. Nelle task senza Issue di un progetto GitHub la riga
mostra solo le PR del ramo. GitHub si interroga solo a richiesta (il risultato resta valido un minuto), mai a ogni
aggiornamento del pannello; se non risponde, la riga lo dice e offre «Riprova».

Le Issue si leggono con la CLI `gh`, se c'è ed è autenticata; altrimenti con l'API pubblica di GitHub, usando il token
che git ha già salvato per github.com (helper di credenziali), se c'è. Il token non si mostra e non si salva. Senza
token funziona solo per i repository pubblici, entro il limite di richieste di GitHub.

Se chiudi VS Code mentre Claude aspetta, le risposte non si perdono. Al prossimo invio Maat Studio riapre la sessione
giusta e Claude le legge. Ogni specifica ha la sua sessione di Claude.

### Token

Nella **Panoramica** di un progetto il riquadro **Token** mostra i token usati oggi, negli ultimi 7 giorni e in tutto,
le task (e specifiche) che ne hanno usati di più, e due righe **per modello** e **per motore** (Claude Code / Codex).
I numeri vengono dai file locali delle sessioni: i trascritti di Claude Code e i file `rollout-*.jsonl` di Codex
(ingresso, generati, letture in cache; per Codex il ragionamento è dentro i generati). Un riepilogo per sessione, con
motore e modello, resta in `usage.json`, anche dopo l'unione della task o se il trascritto sparisce. Nessun prezzo: con
un abbonamento il costo non dipende dai token. Una sessione già avviata quando Maat Studio la vede per la prima volta
conta tutta nel giorno della sua ultima attività; da lì in poi la crescita va nel giorno in cui si vede. Una sessione
conta tutta sotto l'ultimo modello usato.

### Sessioni di Codex

Codex salva ogni sessione in `~/.codex/sessions/AAAA/MM/GG/rollout-*.jsonl` (o sotto `$CODEX_HOME`); la prima riga dice
l'id e la cartella di lavoro. Maat Studio guarda le cartelle degli ultimi 14 giorni e prende, per ogni task, la sessione
più recente nata nel suo worktree; la annota in `.maat/studio/codex-session.json` della task, così la ritrova anche
dopo. «Riprendi» apre `codex resume <id>` di quella sessione; per le specifiche, la sessione della cartella principale
che nomina il brief della bozza. Solo se non se ne trova nessuna si usa `codex resume --last` (l'ultima sessione di
Codex, anche di un altro progetto) e lo si scrive nel canale «Maat Studio». Dallo stesso file vengono la scheda
**Dal vivo** (comandi, file modificati, piano di Codex), i token e il modello. Il formato del file è interno a Codex:
le righe che non si capiscono si saltano.

## Dove scrive

- Nella `<cartella git comune>/maat-studio/`, comune a tutti i worktree e fuori dal repository:
  - `tasks.json`: le task;
  - `drafts/`: le bozze;
  - `activity.jsonl`: la cronologia;
  - `tests/`: gli ultimi esiti dei test;
  - `usage.json`: i token di ogni sessione, per giorno (ultimi 31 giorni);
  - `settings.json`: il comando dei test (o le suite, `testSuites`) e le regole del progetto.
- In `.maat/status.json` e `.maat/studio/`, in ogni worktree: lo stato scritto da Maat, la specifica e le risposte. Sono
  esclusi da git tramite `info/exclude`, senza toccare `.gitignore`.
- I worktree stanno accanto alla cartella del progetto: `<progetto>-<nome-task>`.

In sola lettura: le trascrizioni di Claude Code in `~/.claude/projects/` (o in `CLAUDE_CONFIG_DIR`), per la vista
dal vivo.

Maat Studio non fa push e non cancella niente senza una conferma.

## Punti di ripristino

Prima di ogni turno dell'agente (avvio, ripresa, messaggio, risposte, commenti di revisione) Maat Studio salva un
**punto** della cartella della task: i file tracciati e quelli nuovi, non quelli ignorati. **Torna qui** rimette la
cartella com'era, dopo aver salvato un punto dello stato attuale: anche il ritorno si annulla.

- **Garantito**: un punto prima di ogni turno avviato da Maat Studio. Se non si riesce a salvarlo scegli «Riprova»,
  «Continua senza punto» o «Annulla», e niente parte finché non scegli.
- **Messaggi scritti nel terminale di Claude Code**: il punto lo salva un aggancio `UserPromptSubmit` prima che Claude
  li legga. Se l'aggancio non ci riesce, Maat Studio salva un punto appena se ne accorge e lo segna «dopo l'inizio del
  turno»: può già contenere modifiche dell'agente. La cronologia lo dice.
- **Non coperto**: i messaggi scritti nel terminale di Codex (Codex non ha un aggancio simile), gli agenti non avviati
  da Maat Studio, i file ignorati (`node_modules`, build, `.env` se ignorato), il contenuto dei repository annidati e
  tutto ciò che sta fuori dalla cartella della task (database, altre cartelle, commit già inviati).

## Sicurezza

- Maat Studio esegue `git`, il comando dei test scelto e l'agente nei tuoi repository, con i permessi del tuo utente.
  In modalità con restrizioni (spazio di lavoro non attendibile) non si attiva.
- I programmi da avviare si scelgono solo nelle impostazioni della macchina (`maatStudio.claudePath`,
  `maatStudio.codexPath`), mai in quelle di uno spazio di lavoro.
- Niente telemetria. In rete: il controllo degli aggiornamenti (Releases di GitHub), Issue e PR di GitHub quando le
  apri, la dettatura che scegli.
- I suoi file nei progetti (`.maat/`, `maat-studio/` nella cartella git) non si scrivono, cancellano o leggono per
  l'agente attraverso un collegamento simbolico, una junction o un hardlink: un repository può contenerne. Resta il
  limite di un collegamento messo nei millisecondi fra il controllo e la scrittura.
- Una risposta del pannello a una richiesta di permesso parte solo dopo aver riletto la richiesta attuale; «Sì» vale
  sempre solo per quella volta. La produzione chiede una conferma esplicita e pubblica solo il commit confermato, già
  pubblicato su DEV; che cosa giri davvero sul server Maat Studio non lo può verificare.

## Disinstallare

Si disinstalla dal pannello delle estensioni di VS Code; codice e rami restano come sono. Restano, da togliere a mano
se vuoi: le cartelle delle task accanto ai progetti (worktree: `git worktree remove`) e i loro rami; `maat-studio/`
nella cartella git di ogni repository e i punti di ripristino (riferimenti git sotto `refs/maat-studio/`); `.maat/`
nelle cartelle delle task; il profilo della finestrella del microfono nella cartella temporanea (`maat-studio-voce`);
Maat stesso, se l'ha installato «Configura automaticamente»: `claude plugin uninstall maat@maat --scope user`.

## Limiti

- Le risposte arrivano a Claude come una riga scritta nel suo terminale, che gli dice di leggere il file delle risposte.
- La previsione dei file in comune, prima che il piano esista, si basa sulle parole della richiesta.
- Il pannello mostra i token delle sessioni, non il costo in euro.
- La giornata si ricostruisce dai cambi di stato registrati mentre il pannello era attivo.
- Con più finestre di VS Code aperte sugli stessi progetti, ognuna li controlla e manda le sue notifiche. Unioni,
  pubblicazioni e ricezioni sono bloccate fra le finestre.
- La pubblicazione gira nella cartella del progetto, non in una copia isolata: i file non tracciati non si controllano.
  Le pubblicazioni su DEV registrate prima della 0.18.5 non valgono per la produzione: ripubblica su DEV.
- Una risposta a più domande si ferma se la richiesta cambia fra un tasto e l'altro: la completi nel terminale.
- Un messaggio del pannello rimasto nel campo più di 20 secondi, o unito ad altro testo, conta come scritto a mano:
  il suo punto di ripristino si segnala come mancante (e se ne salva uno tardivo).
- Le risposte arrivano a Claude in un file per invio (`answers-<id>.md`); `answers.md` è l'ultimo invio arrivato.
