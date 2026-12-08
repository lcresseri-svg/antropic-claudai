import {beforeAll,afterAll,beforeEach,describe,it,expect,vi} from 'vitest';
const host=process.env.FIRESTORE_EMULATOR_HOST;
if(host&&!/^(localhost|127\.0\.0\.1):\d+$/.test(host))throw new Error('Solo emulatore locale');
const quoteAsOf=vi.hoisted(()=>new Date().toISOString());
vi.mock('../functions/src/investmentQuotes',()=>({fetchInvestmentQuote:vi.fn(async(i:any)=>({instrumentKey:`${i.provider}:${i.symbol}`,priceEUR:'44.28',asOf:quoteAsOf,period:'2026-11-30',source:'Fixture · nessun accesso esterno'}))}));
let db:any,run:any;const uid='qPtCOJGRrwOZ2EfjxMHwW6ZISXX2';
const opening={date:'2026-11-29',tfrPaidEUR:'0',components:[{id:'g',name:'Generali',instrument:{provider:'sheets',symbol:'BIT:G',assetClass:'equity',currency:'EUR'},units:'6.989802',costEUR:'280',tfrUnits:'0'}]};
const call=(data:any,admin=true)=>run({data,auth:admin?{uid}:{uid:'other'}});
const get=async()=> (await db.doc(`users/${uid}/investmentPositions/g`).get()).data();
const operation=(id:string,amount='44.28')=>({id,kind:'buy',date:'2026-11-30',allocations:[{componentId:'g',amountEUR:amount,priceEUR:'44.28'}]});
async function open(){const p=await call({action:'previewOpen',categoryId:'g',opening});await call({action:'open',categoryId:'g',opening,prices:p.prices,previewHash:p.previewHash});}
async function event(e:any,expectedRevision:number){const cash={account:'bank',feeEUR:'1',description:'Test'};const preview=await call({action:'previewEvent',categoryId:'g',event:e,cash,expectedRevision});return call({action:'event',categoryId:'g',event:e,cash,expectedRevision,previewRevision:preview.revision,previewHash:preview.previewHash});}
describe.skipIf(!host)('Valorizzazione investimenti backend — emulatore',()=>{
 beforeAll(async()=>{process.env.GCLOUD_PROJECT='demo-sunny-investments';({db}=await import('../functions/src/shared'));run=(await import('../functions/src/investmentValuation')).investmentAutomation.run;});
 beforeEach(async()=>{await db.recursiveDelete(db.doc(`users/${uid}`));await db.doc(`users/${uid}/meta/settings`).set({categories:[{id:'g',kind:'investment',label:'Generali',initialBalance:280},{id:'altro',kind:'expense'}],accounts:[{id:'bank'}]});});
 afterAll(async()=>{if(db){await db.recursiveDelete(db.doc(`users/${uid}`));}});
 it('nega ogni callable ai non admin',async()=>{await expect(call({action:'config',enabled:true,pensionDay:15,expectedRevision:0},false)).rejects.toThrow(/admin/);});
 it('trova la quotazione solo per admin e accetta l’ultima seduta per un saldo più recente',async()=>{
  const instrument=opening.components[0].instrument;
  await expect(call({action:'lookupTitleQuote',instrument},false)).rejects.toThrow(/admin/);
  const {quote}=await call({action:'lookupTitleQuote',instrument});
  expect(quote).toMatchObject({instrumentKey:'sheets:BIT:G',priceEUR:'44.28',period:'2026-11-30'});
  const preview=await call({action:'previewOpen',categoryId:'g',opening:{...opening,date:'2026-12-01'}});
  expect(preview.valuation.valueEUR).toBe('309.51');
  expect(await get()).toBeUndefined();
  const {fetchInvestmentQuote}=await import('../functions/src/investmentQuotes');
  vi.mocked(fetchInvestmentQuote).mockResolvedValueOnce({...quote,asOf:'2025-01-01T12:00:00Z'});
  await expect(call({action:'lookupTitleQuote',instrument})).rejects.toThrow(/sette giorni/);
 });
 it('config revisione e toggle inizialmente spento',async()=>{expect((await db.doc(`users/${uid}/meta/investmentAutomation`).get()).exists).toBe(false);await call({action:'config',enabled:false,pensionDay:31,expectedRevision:0});await expect(call({action:'config',enabled:true,pensionDay:15,expectedRevision:0})).rejects.toThrow(/cambiata/);});
 it('apertura non crea cassa e conserva il capitale storico',async()=>{await open();expect((await get()).valuation.valueEUR).toBe('309.51');expect((await db.collection(`users/${uid}/transactions`).get()).size).toBe(0);expect((await db.doc(`users/${uid}/meta/settings`).get()).data().categories[0].initialBalance).toBe(280);});
 it('commit atomico e concorrenza senza duplicati',async()=>{await open();const e=operation('buy1');await event(e,1);const p=await get();expect(p.state.components[0].units).toBe('7.989802');expect((await db.collection(`users/${uid}/transactions`).get()).size).toBe(2);await expect(event(e,1)).rejects.toThrow(/cambiata/);});
 it('modifica e annulla con replay, senza alterare la commissione due volte',async()=>{await open();await event(operation('buy1'),1);await event(operation('buy1','88.56'),2);expect((await get()).state.components[0].units).toBe('8.989802');await event({...operation('buy1'),voided:true},3);expect((await get()).state.components[0].units).toBe('6.989802');expect((await db.collection(`users/${uid}/transactions`).get()).size).toBe(0);});
 it('riallineamento e rettifica costo distinti e senza cassa',async()=>{await open();await event({id:'r',kind:'realign',date:'2026-11-30',reason:'Rendiconto',allocations:[{componentId:'g',units:'7'}]},1);expect((await get()).state.components[0].costEUR).toBe('280');await event({id:'c',kind:'cost',date:'2026-11-30',reason:'Costo documentato',allocations:[{componentId:'g',amountEUR:'300'}]},2);expect((await get()).state.components[0].costEUR).toBe('300');expect((await db.collection(`users/${uid}/transactions`).get()).size).toBe(0);});
 it('ricorrente importato resta pendente e modificabile prima delle quote',async()=>{await open();const row={type:'investment',category:'g',account:'bank',date:'2026-11-30',amount:100,description:'Ricorrente',seriesId:'s'};await call({action:'legacyOps',ops:[{id:'occurrence',data:row}]});expect((await get()).state.pendingEUR).toBe('100');await call({action:'legacyOps',ops:[{id:'occurrence',data:{...row,amount:120,seriesOverride:true}}]});expect((await get()).state.pendingEUR).toBe('120');});
});
describe.skipIf(!host)('Valorizzazione: integrità delle anteprime e dati preesistenti',()=>{
 beforeAll(async()=>{process.env.GCLOUD_PROJECT='demo-sunny-investments';({db}=await import('../functions/src/shared'));run=(await import('../functions/src/investmentValuation')).investmentAutomation.run;});
 beforeEach(async()=>{await db.recursiveDelete(db.doc(`users/${uid}`));await db.doc(`users/${uid}/meta/settings`).set({categories:[{id:'g',kind:'investment',label:'Generali',initialBalance:280},{id:'altro',kind:'expense'}],accounts:[{id:'bank'}]});});
 // db termination belongs to the final afterAll of the outer file; existing handle can reopen streams.
 it('rifiuta un payload diverso dall’anteprima',async()=>{await open();const e=operation('buy1'),cash={account:'bank',feeEUR:'0',description:'Test'};const preview=await call({action:'previewEvent',categoryId:'g',event:e,cash,expectedRevision:1});await expect(call({action:'event',categoryId:'g',event:operation('buy1','88.56'),cash,expectedRevision:1,previewRevision:1,previewHash:preview.previewHash})).rejects.toThrow(/anteprima/);expect((await get()).revision).toBe(1);});
 it('comprende una volta i versamenti successivi al saldo senza riscrivere la cassa',async()=>{await db.doc(`users/${uid}/transactions/existing`).set({type:'investment',category:'g',account:'bank',date:'2026-11-30',amount:100,description:'Esistente'});await open();expect((await get()).state.pendingEUR).toBe('100');expect((await db.collection(`users/${uid}/transactions`).get()).size).toBe(1);});
 it('valore manuale in pausa e ripresa esplicita',async()=>{await open();await call({action:'manualValue',categoryId:'g',valueEUR:'500',date:'2026-11-30',expectedRevision:1});expect((await get()).mode).toBe('manual');await expect(call({action:'mode',mode:'automatic',categoryId:'g',expectedRevision:2})).rejects.toThrow(/anteprima/);await call({action:'mode',mode:'automatic',categoryId:'g',expectedRevision:2,confirmManualValue:true});expect((await get()).manualValue).toBeNull();});
});


describe.skipIf(!host)('Sync e ricorrenti: regressioni finanziarie',()=>{
 beforeEach(async()=>{await db.recursiveDelete(db.doc(`users/${uid}`));await db.doc(`users/${uid}/meta/settings`).set({categories:[{id:'g',kind:'investment',label:'Generali',initialBalance:280},{id:'altro',kind:'expense'}],accounts:[{id:'bank'}]});});
 it('un job già in download non pubblica dopo lo spegnimento del toggle',async()=>{
  const pension={...opening,components:opening.components.map(c=>({...c,instrument:{provider:'fonte',symbol:'DINAMICO',assetClass:'pension',currency:'EUR'}}))};
  const preview=await call({action:'previewOpen',categoryId:'g',opening:pension});await call({action:'open',categoryId:'g',opening:pension,prices:preview.prices,previewHash:preview.previewHash});
  await db.doc(`users/${uid}/investmentPositions/g`).update({'prices.g.period':'2026-10'});
  await call({action:'config',enabled:true,pensionDay:1,expectedRevision:0});
  const quotes=await import('../functions/src/investmentQuotes');let release!:(q:any)=>void;let entered!:()=>void;const started=new Promise<void>(r=>entered=r);
  vi.mocked(quotes.fetchInvestmentQuote).mockImplementationOnce(async()=>{entered();return new Promise(r=>release=r);});
  const {refresh}=await import('../functions/src/investmentValuation');const pending=refresh('g',true,1);await started;
  await call({action:'config',enabled:false,pensionDay:1,expectedRevision:1});release({...preview.prices.g,priceEUR:'50'});await pending;
  expect((await get()).revision).toBe(1);expect((await get()).valuation.valueEUR).toBe('309.51');
 });
 it('una fonte fallita conserva l’ultimo valore completo',async()=>{
  await open();const quotes=await import('../functions/src/investmentQuotes');vi.mocked(quotes.fetchInvestmentQuote).mockRejectedValueOnce(Error('Fonte non disponibile'));
  await expect(call({action:'refresh',categoryId:'g'})).rejects.toThrow(/Fonte non disponibile/);expect((await get()).valuation.valueEUR).toBe('309.51');expect((await get()).status).toBe('source-error');
 });
 it('ricorrente con commissione: quote pendenti e annullamento senza spese residue',async()=>{
  await open();const transactions=db.collection(`users/${uid}/transactions`);
  await transactions.doc('template').set({type:'investment',category:'g',account:'bank',date:'2026-11-30',amount:100,description:'Ricorrente',seriesId:'series',groupId:'fees',recurring:{freq:'monthly',until:'2026-11-30'}});
  await transactions.doc('feeTemplate').set({type:'expense',category:'altro',account:'bank',date:'2026-11-30',amount:2,description:'Commissione',seriesId:'feeseries',groupId:'fees',recurring:{freq:'monthly',until:'2026-11-30'}});
  const {processRecurringTransactions}=await import('../functions/src/recurring');await processRecurringTransactions.run({scheduleTime:new Date().toISOString(),jobName:'local-test'});
  const p=await get();expect(p.state.pendingEUR).toBe('100');const es=await db.collection(`users/${uid}/investmentPositions/g/events`).get();expect(es.size).toBe(1);
  const e=es.docs[0].data();expect(e.cash.feeEUR).toBe('2');
  const pr=await call({action:'previewEvent',categoryId:'g',event:{...e,voided:true},cash:e.cash,expectedRevision:p.revision});
  await call({action:'event',categoryId:'g',event:{...e,voided:true},cash:e.cash,expectedRevision:p.revision,previewRevision:pr.revision,previewHash:pr.previewHash});
  const remaining=(await transactions.get()).docs.map((d:any)=>d.data()).filter((d:any)=>!d.recurring);expect(remaining).toEqual([]);
 });
});

afterAll(async()=>{if(db){await db.recursiveDelete(db.doc(`users/${uid}`));await db.terminate();}});
describe.skipIf(!host)('Regressioni della revisione indipendente',()=>{
 beforeEach(async()=>{await db.recursiveDelete(db.doc(`users/${uid}`));await db.doc(`users/${uid}/meta/settings`).set({categories:[{id:'g',kind:'investment',label:'Generali',initialBalance:280},{id:'altro',kind:'expense'}],accounts:[{id:'bank'},{id:'other'}]});});
 const recurringRow={type:'investment',category:'g',account:'bank',date:'2026-11-30',amount:100,description:'Ricorrente',seriesId:'series'};
 it('mantiene l’ID di una ricorrente dopo un riallineamento e non duplica modificando la serie',async()=>{
  await open();await call({action:'legacyOps',ops:[{id:'occ',data:recurringRow}]});
  await event({id:'r',kind:'realign',date:'2026-11-30',reason:'Rendiconto',allocations:[{componentId:'g',units:'7'}]},2);
  expect((await db.doc(`users/${uid}/transactions/occ`).get()).exists).toBe(true);
  await call({action:'legacyOps',ops:[{id:'occ',data:{...recurringRow,amount:120},seriesTemplate:{...recurringRow,id:'template'}}]});
  expect((await get()).state.pendingEUR).toBe('120');expect((await db.collection(`users/${uid}/investmentPositions/g/events`).get()).size).toBe(2);
 });
 it('scollega una serie conservando l’occorrenza e il suo contributo',async()=>{
  await open();await call({action:'legacyOps',ops:[{id:'occ',data:recurringRow}]});await call({action:'legacyOps',ops:[{id:'occ',data:null,unlinkSeries:'series'}]});
  const row=(await db.doc(`users/${uid}/transactions/occ`).get()).data();expect(row.amount).toBe(100);expect(row.seriesId).toBeUndefined();expect((await get()).state.pendingEUR).toBe('100');
 });
 it('non cancella i contributi futuri durante un’altra operazione canonica',async()=>{
  await open();await call({action:'legacyOps',ops:[{id:'future',data:{...recurringRow,date:'2026-12-30'}}]});
  await event({id:'r',kind:'realign',date:'2026-11-30',reason:'Rendiconto',allocations:[{componentId:'g',units:'7'}]},2);
  const row=(await db.doc(`users/${uid}/transactions/future`).get()).data();expect(row.amount).toBe(100);expect(row.valuePending).toBe(true);
 });
 it('riconcilia da ID freschi e non resuscita un documento eliminato',async()=>{
  await open();await call({action:'legacyOps',ops:[{id:'future',data:{...recurringRow,date:'2026-12-30'}}]});await db.doc(`users/${uid}/transactions/future`).delete();
  await call({action:'reconcilePending',ids:['future']});expect((await db.doc(`users/${uid}/transactions/future`).get()).exists).toBe(false);expect((await get()).state.pendingEUR).toBe('0');
 });
 it('cambia conto come operazione unica senza toccare quote o costo',async()=>{
  await open();await event(operation('buy'),1);const before=(await get()).state;await call({action:'bulkPatch',ids:['auto_buy_0'],patch:{account:'other'}});
  expect((await get()).state).toEqual(before);const rows=(await db.collection(`users/${uid}/transactions`).get()).docs.map((d:any)=>d.data());expect(rows.every((r:any)=>r.account==='other')).toBe(true);
  await expect(call({action:'bulkPatch',ids:['auto_buy_0'],patch:{type:'expense'}})).rejects.toThrow(/registro/);
 });
 it('accetta una nuova base dopo uno split soltanto con anteprima, revisione e motivo',async()=>{
  await open();const quotes=await import('../functions/src/investmentQuotes');const split={instrumentKey:'sheets:BIT:G',priceEUR:'4.428',asOf:'2026-11-30T16:40:00Z',period:'2026-11-30',source:'Fixture · nessun accesso esterno'};
  vi.mocked(quotes.fetchInvestmentQuote).mockResolvedValueOnce(split);await expect(call({action:'refresh',categoryId:'g'})).rejects.toThrow(/anomala/);
  await event({id:'split',kind:'realign',date:'2026-11-30',reason:'Split 1:10',allocations:[{componentId:'g',units:'69.89802'}]},1);
  vi.mocked(quotes.fetchInvestmentQuote).mockResolvedValueOnce(split);const pr=await call({action:'previewQuoteReview',categoryId:'g',expectedRevision:2});
  vi.mocked(quotes.fetchInvestmentQuote).mockResolvedValueOnce(split);await call({action:'acceptQuoteReview',categoryId:'g',expectedRevision:2,previewHash:pr.previewHash,reason:'Split 1:10 verificato sul rendiconto'});
  expect((await get()).valuation.valueEUR).toBe('309.51');expect((await get()).prices.g.priceEUR).toBe('4.428');
 });
});
describe.skipIf(!host)('Ingressi produzione e saldi datati',()=>{
 beforeEach(async()=>{await db.recursiveDelete(db.doc(`users/${uid}`));await db.doc(`users/${uid}/meta/settings`).set({categories:[{id:'g',kind:'investment',label:'Generali',initialBalance:280},{id:'altro',kind:'expense'}],accounts:[{id:'bank'}]});});
 it('login concorrenti e cron condividono un solo avanzamento e una sola occorrenza',async()=>{
  await open();const col=db.collection(`users/${uid}/transactions`);await col.doc('template').set({type:'investment',category:'g',account:'bank',date:'2026-11-30',amount:100,description:'Ricorrente',seriesId:'series',groupId:'fees',recurring:{freq:'monthly',until:'2026-11-30'}});await col.doc('feeTemplate').set({type:'expense',category:'altro',account:'bank',date:'2026-11-30',amount:3,description:'Commissione',seriesId:'feeseries',groupId:'fees',recurring:{freq:'monthly',until:'2026-11-30'}});
  const {processRecurringTransactions}=await import('../functions/src/recurring');await Promise.all([call({action:'catchUpRecurring'}),call({action:'catchUpRecurring'}),processRecurringTransactions.run({scheduleTime:new Date().toISOString(),jobName:'local-overlap'})]);
  const rows=(await col.get()).docs.map((d:any)=>d.data()).filter((r:any)=>!r.recurring);expect(rows.length).toBe(2);expect(rows.find((r:any)=>r.type==='expense').amount).toBe(3);expect((await get()).state.pendingEUR).toBe('100');expect((await db.collection(`users/${uid}/investmentPositions/g/events`).get()).size).toBe(1);
 });
 it('il backlog precedente al saldo avanza senza creare nuove quote o capitale',async()=>{
  await open();await db.doc(`users/${uid}/transactions/template`).set({type:'investment',category:'g',account:'bank',date:'2026-10-30',amount:100,description:'Ricorrente',seriesId:'series',recurring:{freq:'monthly',until:'2026-11-30'}});await call({action:'catchUpRecurring'});
  const rows=(await db.collection(`users/${uid}/transactions`).get()).docs.map((d:any)=>d.data()).filter((r:any)=>!r.recurring);expect(rows.length).toBe(2);expect((await get()).state.pendingEUR).toBe('100');expect((await db.doc(`users/${uid}/transactions/template`).get()).data().date).toBe('2026-12-30');
 });
 it('collegare una spesa già commissionata conserva dati, identità e cancella entrambe le gambe',async()=>{
  const col=db.collection(`users/${uid}/transactions`);const source={type:'investment',direction:'in',category:'g',account:'bank',date:'2026-11-30',amount:100,description:'Storico',notes:'Nota da conservare',statsSpreadMonths:3,groupId:'original',createdAt:42};const fee={type:'expense',category:'altro',account:'bank',date:'2026-11-30',amount:3,description:'Commissione',groupId:'original'};await col.doc('source').set(source);await col.doc('fee').set(fee);await open();
  await event({id:'r',kind:'realign',date:'2026-11-30',reason:'Rendiconto',allocations:[{componentId:'g',units:'7'}]},1);
  const current=(await col.doc('source').get()).data();expect(current.notes).toBe(source.notes);expect(current.statsSpreadMonths).toBe(3);expect(current.groupId).toBe('original');expect((await col.doc('fee').get()).data().amount).toBe(3);
  const e=(await db.doc(`users/${uid}/investmentPositions/g/events/legacy_source`).get()).data();const p=await get();const pr=await call({action:'previewEvent',categoryId:'g',event:{...e,voided:true},cash:e.cash,expectedRevision:p.revision});await call({action:'event',categoryId:'g',event:{...e,voided:true},cash:e.cash,expectedRevision:p.revision,previewRevision:pr.revision,previewHash:pr.previewHash});expect((await col.get()).size).toBe(0);
 });
});
describe.skipIf(!host)('Retry e anteprime del valore manuale',()=>{
 beforeEach(async()=>{await db.recursiveDelete(db.doc(`users/${uid}`));await db.doc(`users/${uid}/meta/settings`).set({categories:[{id:'g',kind:'investment',label:'Generali',initialBalance:280},{id:'altro',kind:'expense'}],accounts:[{id:'bank'}]});});
 it('un retry con lo stesso identificativo della bozza non crea una seconda serie',async()=>{
  await open();const ops=[{id:'stable',data:{type:'investment',category:'g',account:'bank',date:'2026-11-30',amount:100,description:'Ricorrente',seriesId:'series'}}];await call({action:'legacyOps',requestId:'draft',ops});await call({action:'legacyOps',requestId:'draft',ops});expect((await get()).state.pendingEUR).toBe('100');expect((await db.collection(`users/${uid}/transactions`).get()).size).toBe(1);
 });
 it('l’anteprima del valore manuale coincide con il valore confermato',async()=>{
  await open();await call({action:'manualValue',categoryId:'g',valueEUR:'1000',date:'2026-11-30',expectedRevision:1});const e={id:'pending',kind:'buy',date:'2026-11-30',allocations:[{componentId:'g',amountEUR:'100'}]},cash={account:'bank',feeEUR:'0',description:'Versamento'};const pr=await call({action:'previewEvent',categoryId:'g',event:e,cash,expectedRevision:2});expect(pr.effectiveValueEUR).toBe('1100.00');await call({action:'event',categoryId:'g',event:e,cash,expectedRevision:2,previewRevision:pr.revision,previewHash:pr.previewHash});expect((await get()).manualValue.valueEUR).toBe(pr.effectiveValueEUR);
 });
});
