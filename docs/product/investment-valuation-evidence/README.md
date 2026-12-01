# Sunny — valorizzazione automatica investimenti, V1 admin

Implementazione sul branch `feat/automatic-investment-valuation`, dalla main `b86fe628`. Il toggle nasce spento; le posizioni si collegano individualmente. Nessun merge, deploy, grant IAM, migrazione o scrittura sul database reale è stato eseguito.

## Comportamento e percorsi

- **Impostazioni → Investimenti**: toggle, giorno pensione 1–31, stato/ultimo valore e aggiornamento esplicito anche in pausa.
- **Investimenti → posizione → Collega quotazione**: quattro passaggi con saldo alla fine della data scelta, capitale residuo noto/ignoto, quantità effettive o stimate, comparti, quote TFR e riparto futuro separati, anteprima e conferma. I movimenti già compresi nell'apertura non aumentano le quote. I versamenti successivi vengono riconosciuti una sola volta come pendenti; vendite successive senza esecuzione richiedono un saldo più recente.
- **Versa/Disinvesti**: quote o prezzo di esecuzione, commissioni separate e conto commissioni, nota, anteprima vincolata al contenuto e alla revisione. Il costo residuo è obbligatorio per vendere. Le somme contabilizzate conservano esattamente l'incasso ai centesimi.
- **Ricorrenti**: modulo esistente con identificativi stabili e ricevuta idempotente per la bozza. Contributo e commissione hanno template distinti ma vengono materializzati insieme dal server, anche all'accesso. Arretrati precedenti all'apertura aggiornano la cassa senza ricalcolare quote già comprese. Le occorrenze personalizzate restano protette, inclusi i vecchi override impliciti.
- **Registro operazioni**: modifica e annullamento con replay e aggiornamento delle vendite successive. Gli ID delle righe importate e i loro dati non modificati restano stabili. All'apertura si aggiungono soltanto i riferimenti di collegamento ai documenti sorgente, senza modificare importi, date, conti o saldi iniziali.
- **Riallinea**: quantità, data e motivo, prima/dopo e nessuna cassa. **Costo residuo** è una rettifica separata. Il riparto dei contributi futuri non cambia le quote detenute.
- **Inserisci valore**: osservazione manuale datata che mette la posizione in modalità manuale. I movimenti successivi conservano l'osservazione; la ripresa mostra il confronto con il valore calcolato.
- **Nuova base di quotazione**: in caso di variazione anomala, revisione esplicita con motivo e anteprima dopo l'eventuale riallineamento per split; nessuna conversione automatica delle quantità.
- **TFR**: nominale versato distinto dal valore attribuibile alle quote TFR. Quote TFR contenute nel possesso totale; nessuna somma aggiuntiva. Storico incompleto dichiarato come parziale/ignoto. Un valore manuale complessivo non viene presentato come attribuzione certa del TFR.
- **Totali e grafici**: read model condiviso e aggiornato da snapshot; patrimonio al controvalore dopo il primo collegamento, fallback dichiarato per posizioni manuali. Gli investimenti archiviati con valore restano inclusi. Capitale e flussi del Piano restano separati. Lo storico del capitale e le nuove osservazioni di mercato sono grafici distinti; nessun prezzo storico inventato. Wrapped non riceve modifiche di presentazione.
- **Modifiche massive**: il cambio conto delle operazioni collegate passa dal server e conserva quantità/costo; cambio tipo/categoria richiede il flusso della posizione, con errore esplicito prima delle scritture. Le operazioni manuali non collegate mantengono il loro percorso.

## Dati e backend

| Percorso | Responsabilità |
|---|---|
| `users/{uid}/meta/investmentAutomation` | Toggle, giorno mensile, revisione |
| `users/{uid}/investmentPositions/{categoryId}` | Apertura, stato quote/costi/pendenti/TFR, prezzi completi, valore manuale, modalità e revisione |
| `…/components/{id}` | Stato materializzato dei comparti |
| `…/events/{id}` | Registro riproducibile, esecuzione e riferimenti finanziari |
| `…/valuations/{revision}` | Osservazioni pubblicate e stato utilizzato |
| `users/{uid}/investmentRequests/{id}` | Ricevute idempotenti delle nuove bozze ricorrenti |
| `investmentInstruments/{id}/quotes/{observationId}` | Fonti e osservazioni acquisite |
| `investmentSyncJobs/{id}` | Lease, periodo atteso, tentativi e completamento |

`investmentAutomation` è una callable Functions v2 autorizzata mediante UID admin lato server. `syncInvestmentValuations` usa lease e revisione configurazione e ricontrolla il toggle prima della pubblicazione. Entrambe usano `sunny-qoutes@sunny-a2a98.iam.gserviceaccount.com`; le identità delle altre Functions restano invariate. I documenti canonici e le transazioni collegate sono protetti dalle regole Firestore.

Calcoli decimali condivisi; compatibilità e protezione ricorrenti condivise tra client e server. I job non applicano anche il vecchio incremento di `currentValue`. Prezzi mancanti/parziali/obsoleti conservano l'ultimo insieme completo. Le pensioni continuano a riprovare il ciclo dovuto oltre il cambio del mese, fino alla scadenza del ciclo successivo.

## Copertura iniziale e verifica runtime

- EUR; titoli/ETF coperti da Sheets, ticker con borsa BIT. ETF obbligazionari espressi per quota verificabile; obbligazioni in percentuale del nominale e strumenti non coperti rimangono manuali.
- Calendario BIT mantenuto per 2026–2028; altre borse richiedono adattatore/calendario verificato. Nessuna conversione FX.
- Fon.Te. Dinamico e Fideuram Crescita/Millennials con parser delle fonti ufficiali. Gli estratti HTML reali acquisiti in sola lettura sono in `functions/test-fixtures/`.
- Date Sheets ISO, seriali e formati locali normalizzati con locale/fuso del foglio; viene rifiutata una data costruita con `NOW()`/`TODAY()`.
- **Verifica live bloccata nell'ambiente:** ADC assente (`Could not load the default credentials`). L'accesso Sheets come runtime, Firestore IAM, impersonazione e `actAs` del deployer non risultano verificati. Non sono stati concessi permessi né create chiavi JSON.
- Prima dell'attivazione reale: `npm --prefix functions ci && npm --prefix functions run build`, poi `node scripts/check-investment-runtime.mjs --impersonate` usando ADC autorizzate. Il test è in sola lettura. I permessi Token Creator per impersonazione e `actAs` per deploy sono distinti.

## Evidenze

Screenshot e risultati in questa directory provengono dai componenti reali con adattatore locale in memoria; **non provano l'accesso al database o al foglio live**. Le regole, le transazioni server e la concorrenza sono verificate separatamente nell'emulatore Firestore su progetto `demo-*`.

- `results.json` e `controls.json`: matrice chiaro/scuro × 390/1280, controlli visibili, toggle spento, giorno 31, quote effettive, riallineamento, valore manuale, Versa, registro, costo ignoto, scarto conservativo, overlay realmente sopra il genitore e assenza di overflow/errori JS.
- `multi-results.json`: wizard completo e conferma di due comparti, possesso 100/50 distinto da riparto futuro 60/40, TFR valorizzato 646,47 € distinto dal nominale 600 €.
- `settings-*`, `position-*`, `reconcile-*`, `purchase-*`, `history-*`, `unknown-cost-*`, `connection-*`, `multi-*`: screenshot delle schermate verificate.

Comandi riproducibili: `npm --prefix sunny test`, `npm --prefix functions run build`, `npm --prefix sunny run build`, `firebase emulators:exec --only firestore --project demo-sunny-investments 'npm --prefix firestore-tests test'`. Browser: avviare il server descritto in `sunny/ui-preview/README.md`, poi `SUNNY_BROWSER=/usr/bin/chromium node sunny/ui-preview/automatic-investments.mjs` e `automatic-multifund.mjs`.

La CI frontend installa anche le dipendenze del dominio condiviso Functions: una macchina pulita deve risolvere Decimal e i parser anche durante typecheck e test. Nessun cambiamento ai trigger di deploy/rollout; nessuna pubblicazione effettuata in questa consegna.

## Esiti finali locali

| Verifica | Esito |
|---|---|
| Frontend Vitest, suite completa | 1.200 test superati, 122 file |
| Firestore emulator: regole + integrazione backend | 103 test superati, 6 file |
| Build Functions TypeScript | Superata |
| Build frontend TypeScript/Vite | Superata |
| UI automatica | 4 combinazioni tema/viewport superate, inclusi selettore posizione globale e overlay sopra il genitore |
| Wizard multicomparto/TFR | Entrambi i temi superati |
| Regressioni dettagli, navigazione e impostazioni | Entrambi i temi superati; clock della fixture congelato per evitare un mese iniziale vuoto il giorno 1 |
| Wrapped: storie, riepilogo, obiettivo, chiusura/focus | Entrambi i temi superati |
| Audit dipendenze Functions con soglia high/critical | Superato; nessun high/critical, restano avvisi moderate/low |
| Sheets/IAM come identità runtime | **Non verificabile: ADC mancanti** |

Revisione indipendente del branch effettuata; i difetti segnalati sono stati corretti e coperti da regressioni locali. Il revisore non ha verificato l'identità runtime live. I warning Vite sulla dimensione del bundle e sulla dipendenza Firebase importata sia staticamente sia dinamicamente non impediscono la build.
