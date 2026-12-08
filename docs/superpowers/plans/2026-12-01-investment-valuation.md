# Valorizzazione automatica investimenti — specifica ed esecuzione

Specifica vincolante: piano approvato nella conversazione il 1 dicembre 2026. Base main b86fe628. Inizialmente solo admin, disattivata; nessuna migrazione automatica o modifica IAM/deploy in questa esecuzione. Runtime sunny-qoutes@sunny-a2a98.iam.gserviceaccount.com; Sheets 1xWv-xQblSgqhE-LzBTsM0C9l9hylDpJjSnb8nk7Js-4, Quotazioni!A:D, sola lettura ADC. Patrimonio al controvalore; commissioni fuori CMP; manual refresh e manual value anche in pausa; costo ignoto ammesso, disinvestimento richiede costo.

1. Dominio: decimali, apertura datata, multi-comparto, TFR, eventi deterministici, riallineamento/costo separato, replay e selector. Verifica unità: Generali, fondi, costo ponderato, pending, cutoff, TFR, rollback/revisioni.
2. Fonti e calendario: Sheets ADC + Fon.Te./Fideuram, quote/date/valuta validate, completezza multi-comparto, scheduling e deduplica. Test parsing, festività, DST, 31 febbraio, stale.
3. Backend autorevole: auth admin, configurazione, anteprime/apertura, operazioni/riallineamento/manuale/refresh, scheduler e ricorrenti. Transazioni con revisioni; regole client e inventario endpoint; verifica emulatore.
4. Frontend: stato realtime condiviso, modalità e wizard, impostazioni, Versa/Disinvesti, riallineamento, controvalore/totali coerenti senza doppi conteggi. Percorso manuale non collegato invariato.
5. Compatibilità e sicurezza: ingressi generici/bulk/ricorrenti, override delle occorrenze, migrazione assistita, arretrati, archiviati, performance/storico e grafici senza valori inventati.
6. Verifica: suite frontend/functions/rules + browser temi/mobile/desktop, fonti reali read-only dove disponibili, revisione finale indipendente, branch/PR ed evidenze. Fermarsi senza merge/deploy o grant IAM.

Contratti: il registro quote è canonico per categorie collegate; finanziario esistente resta canonico per cassa. Apertura non genera cassa e non si somma a initialBalance. Pendenti fanno parte del valore senza quote immaginarie. Quote TFR sono un sottoinsieme; pubblicazione da prezzi completi. Toggle blocca scheduler ma non contabilità né azioni manuali. Output server versionati e riconciliati da snapshot; niente refresh via navigazione.

## Runtime smoke test (not activation)

`node scripts/check-investment-runtime.mjs --impersonate` checks Sheets and Firestore as `sunny-qoutes` using ADC and deployer `actAs` with the original identity. Impersonation additionally requires Token Creator. No grants or JSON keys are created. `Quotazioni!D:D` must expose the actual quotation timestamp; ISO text, Sheets serials and localized date/time are normalized using the sheet locale and timezone; `NOW()` is invalid. Supported automatic exchange in v1 is BIT (calendar maintained for 2026–2028). Direct percentage-of-par bonds remain manual pending a dedicated verified adapter; bond ETF coverage requires explicit validation before admission.
