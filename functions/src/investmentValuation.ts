import {legacyInvestmentMutation} from './investmentLegacyBridge';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {onSchedule} from 'firebase-functions/v2/scheduler';
import {createHash} from 'node:crypto';
import {db,ADMIN_UID,logError} from './shared';
import {Opening,Position,InvestmentEvent,Quote,openPosition,replayPosition,valuePosition,dec,validDate,instrumentKey} from './domain/investmentLedger';
import {cashRows,CashOperation,applyEvent} from './domain/investmentOperations';
import {duePeriod,validateInstrument} from './domain/investmentSources';
import {fetchInvestmentQuote} from './investmentQuotes';
const runtime={region:'europe-west1',serviceAccount:'sunny-qoutes@sunny-a2a98.iam.gserviceaccount.com',timeoutSeconds:120,memory:'512MiB' as const};
const clean=<T>(v:T):T=>JSON.parse(JSON.stringify(v));
const id=(s:unknown)=>{if(typeof s!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(s))throw new Error('Identificativo non valido.');return s;};
const user=()=>db.doc(`users/${ADMIN_UID}`);
const configRef=()=>user().collection('meta').doc('investmentAutomation');
const positionRef=(category:string)=>user().collection('investmentPositions').doc(id(category));
interface Settings {categories:{id:string;kind:string;label?:string;initialBalance?:number}[];accounts:{id:string}[]}
export function assertInvestmentAdmin(uid:string|undefined){if(uid!==ADMIN_UID)throw new HttpsError('permission-denied','Anteprima riservata all’admin.');}
async function getPrices(opening:Opening,periods?:Record<string,string>):Promise<Record<string,Quote>>{
 const prices:Record<string,Quote>={};
 await Promise.all(opening.components.map(async c=>{
  const period=periods?.[c.id]??(c.instrument.assetClass==='pension'?'':opening.date);
  prices[c.id]=await fetchInvestmentQuote(c.instrument,period);
 }));return prices;
}
function snapshot(position:Position){return {revision:position.revision,state:position.state,valuation:position.valuation,manualValue:position.manualValue??null,createdAt:position.updatedAt};}
async function savePosition(trx:FirebaseFirestore.Transaction,ref:FirebaseFirestore.DocumentReference,p:Position){
 trx.set(ref,clean(p));
 for(const c of p.state.components)trx.set(ref.collection('components').doc(c.id),clean(c));
 trx.set(ref.collection('valuations').doc(String(p.revision)),clean(snapshot(p)));
}
async function refresh(category:string,scheduled=false,configRevision?:number){
 const ref=positionRef(category),before=await ref.get();if(!before.exists)throw new Error('Posizione non collegata.');const p=before.data() as Position;
 if(scheduled&&p.mode!=='automatic')return;
 const cfg=await configRef().get();const now=new Date();
 const periods=Object.fromEntries(p.state.components.map(c=>[c.id,scheduled?duePeriod(c.instrument.assetClass,now,cfg.data()?.pensionDay??15,c.instrument.exchange??'BIT'):c.instrument.assetClass==='pension'?new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-1,1)).toISOString().slice(0,7):now.toISOString().slice(0,10)]));
 if(Object.values(periods).some(v=>!v))return;
 const key=createHash('sha256').update(category+JSON.stringify(periods)).digest('hex');const job=db.collection('investmentSyncJobs').doc(key);
 if(scheduled){const leased=await db.runTransaction(async t=>{const j=await t.get(job);if(j.data()?.complete||j.data()?.leaseUntil>Date.now())return false;t.set(job,{leaseUntil:Date.now()+150000,attempts:(j.data()?.attempts??0)+1,category,periods,lastAttemptAt:now.toISOString()},{merge:true});return true;});if(!leased)return;}
 try{
  const prices=await getPrices(p.opening,periods as Record<string,string>);
  for(const c of p.state.components){const previous=p.prices[c.id];if(previous&&dec(c.units).gt(0)&&dec(prices[c.id].priceEUR).div(previous.priceEUR).minus(1).abs().gt('.5'))throw new Error('Variazione anomala: verifica operazioni societarie e riallinea le quote.');} 

  await db.runTransaction(async trx=>{
   const [latest,settings]=await Promise.all([trx.get(ref),trx.get(configRef())]);const current=latest.data() as Position;
   if(scheduled&&(!settings.data()?.enabled||settings.data()?.revision!==configRevision||current.mode!=='automatic'))return;
   if(current.revision!==p.revision)throw new Error('Posizione cambiata: ripeti l’aggiornamento.');
   const next:Position={...current,prices,valuation:valuePosition(current.state,prices),manualValue:null,revision:current.revision+1,updatedAt:now.toISOString(),lastSuccessAt:now.toISOString(),lastAttemptAt:now.toISOString(),status:'ready',error:''};
   await savePosition(trx,ref,next);if(scheduled)trx.set(job,{complete:true,leaseUntil:0,completedAt:now.toISOString()},{merge:true});
   for(const c of current.state.components){const q=prices[c.id];const r=db.collection('investmentInstruments').doc(createHash('sha256').update(instrumentKey(c.instrument)).digest('hex'));trx.set(r,clean(c.instrument),{merge:true});trx.set(r.collection('quotes').doc(createHash('sha256').update(q.asOf+q.priceEUR).digest('hex')),q);}
  });
 }catch(error){
  await db.runTransaction(async t=>{const [latest,cfg]=await Promise.all([t.get(ref),t.get(configRef())]);if(scheduled&&(!cfg.data()?.enabled||cfg.data()?.revision!==configRevision))return;if(latest.data()?.revision===p.revision)t.update(ref,{status:error instanceof Error&&/anomala/.test(error.message)?'needs-review':error instanceof Error&&/pubblicat|seduta attesa/.test(error.message)?'waiting-publication':'source-error',lastAttemptAt:now.toISOString(),error:error instanceof Error?error.message:'Fonte non disponibile'});if(scheduled)t.set(job,{leaseUntil:0,error:'Fonte non disponibile'},{merge:true});});throw error;
 }
}
export const investmentAutomation=onCall(runtime,async request=>{
 assertInvestmentAdmin(request.auth?.uid);
 if(JSON.stringify(request.data??{}).length>60000)throw new HttpsError('invalid-argument','Richiesta troppo grande.');
 const d=request.data??{};
 try{
  if(d.action==='legacyOps'){await legacyInvestmentMutation(d.ops);return {ok:true};}
  if(d.action==='config'){
   if(typeof d.enabled!=='boolean'||!Number.isInteger(d.pensionDay)||d.pensionDay<1||d.pensionDay>31)throw new Error('Configurazione non valida.');
   await db.runTransaction(async t=>{const old=await t.get(configRef());if(d.expectedRevision!==(old.data()?.revision??0))throw new Error('Configurazione cambiata. Riapri la schermata.');t.set(configRef(),{enabled:d.enabled,pensionDay:d.pensionDay,revision:(old.data()?.revision??0)+1,updatedAt:new Date().toISOString()});});return {ok:true};
  }
  const ref=positionRef(d.categoryId);
  if(d.action==='previewOpen'||d.action==='open'){
   const opening=d.opening as Opening;const state=openPosition(opening);for(const c of opening.components)validateInstrument(c.instrument);
   const prices=await getPrices(opening);const valuation=valuePosition(state,prices);
   const previewHash=createHash('sha256').update(JSON.stringify({opening,prices})).digest('hex');
   if(d.action==='previewOpen')return {state,valuation,prices,previewHash};
   // Commit exactly the observations reviewed by the user; validate each observation again.
   const confirmedPrices=d.prices as Record<string,Quote>;
   if(createHash('sha256').update(JSON.stringify({opening,prices:confirmedPrices})).digest('hex')!==d.previewHash)throw new Error('Anteprima non valida.');
   for(const c of state.components){const q=confirmedPrices[c.id];if(!q||q.instrumentKey!==instrumentKey(c.instrument)||Date.now()-Date.parse(q.asOf)>400*86400000)throw new Error('Quotazione anteprima non valida.');}
   // Never trust client prices: the source observations must still match those just retrieved.
   if(JSON.stringify(prices)!==JSON.stringify(confirmedPrices))throw new Error('Quotazione cambiata: aggiorna l’anteprima.');
   const p:Position={categoryId:d.categoryId,opening,state,prices,valuation,mode:'automatic',revision:1,manualValue:null,status:'ready',updatedAt:new Date().toISOString(),lastSuccessAt:new Date().toISOString()};
   await db.runTransaction(async t=>{const [existing,settings]=await Promise.all([t.get(ref),t.get(user().collection('meta').doc('settings'))]);if(existing.exists)throw new Error('Posizione già collegata.');const cats=(settings.data()?.categories??[]) as Settings['categories'];if(!cats.some(c=>c.id===d.categoryId&&c.kind==='investment'))throw new Error('Categoria investimento non trovata.');await savePosition(t,ref,p);});return {ok:true};
  }
  if(d.action==='refresh'){await refresh(d.categoryId);return {ok:true};}
  const eventsRef=ref.collection('events');
  return await db.runTransaction(async t=>{
   const [snap,eventsSnap,settingsSnap]=await Promise.all([t.get(ref),t.get(eventsRef),t.get(user().collection('meta').doc('settings'))]);if(!snap.exists)throw new Error('Posizione non collegata.');const p=snap.data() as Position;
   if(p.revision!==d.expectedRevision)throw new Error('Posizione cambiata. Riapri l’anteprima.');
   if(d.action==='allocation'){
    const opening={...p.opening,futureAllocation:d.futureAllocation};openPosition(opening);
    if(d.preview)return {before:p.state,after:p.state,valuation:p.valuation,cash:[],revision:p.revision};
    if(d.previewRevision!==p.revision)throw new Error('Aggiorna l’anteprima.');
    await savePosition(t,ref,{...p,opening,revision:p.revision+1,updatedAt:new Date().toISOString()});return {ok:true};
   }
   if(d.action==='mode'){
    if(!['manual','automatic'].includes(d.mode))throw new Error('Modalità non valida.');
    if(d.mode==='automatic'&&p.manualValue&&!d.confirmManualValue)throw new Error('Conferma l’anteprima del passaggio dal valore manuale a quello calcolato.');
    const next={...p,mode:d.mode,manualValue:d.mode==='automatic'?null:p.manualValue??null,revision:p.revision+1,updatedAt:new Date().toISOString()};await savePosition(t,ref,next);return {ok:true};
   }
   if(d.action==='manualValue'){
    if(!validDate(d.date)||d.date>new Date().toISOString().slice(0,10)||dec(d.valueEUR).lt(0))throw new Error('Valore o data non validi.');
    const next:Position={...p,mode:'manual',manualValue:{valueEUR:dec(d.valueEUR).toFixed(2),date:d.date,ledgerRevision:p.revision+1},revision:p.revision+1,updatedAt:new Date().toISOString()};await savePosition(t,ref,next);return {ok:true};
   }
   if(!['previewEvent','event'].includes(d.action))throw new Error('Azione sconosciuta.');
   const event=d.event as InvestmentEvent;id(event.id);if(event.date>new Date().toISOString().slice(0,10))throw new Error('Registra le quote solo dopo l’esecuzione.');
   const old=eventsSnap.docs.find(e=>e.id===event.id)?.data();
   event.sequence=old?.sequence??p.revision+1;event.revision=(old?.revision??0)+1;
   const events=eventsSnap.docs.map(e=>e.data() as InvestmentEvent);const next=applyEvent(p,events,event);
   const cash=(d.cash??old?.cash) as CashOperation|undefined;
   const settings=settingsSnap.data() as Settings;
   if(['buy','sell'].includes(event.kind)){
    if(!cash||typeof cash.description!=='string'||cash.description.length>200||!settings.accounts.some(a=>a.id===cash.account)&&cash.account!=='')throw new Error('Conto o descrizione non validi.');
    if(event.kind==='sell'&&!cash.account)throw new Error('Seleziona il conto di accredito.');
   }
   const all=events.filter(e=>e.id!==event.id).concat(event);
   const generated=new Map<string,Record<string,unknown>[]>();
   for(const e of all){if(!['buy','sell'].includes(e.kind))continue;const c=e.id===event.id?cash:eventsSnap.docs.find(v=>v.id===e.id)?.data().cash;if(!c)throw new Error('Dati cassa mancanti.');generated.set(e.id,cashRows(next,e,c));}
   const previewHash=createHash('sha256').update(JSON.stringify(clean({event,cash:cash??null,revision:p.revision,after:next.state}))).digest('hex');
   if(d.action==='previewEvent')return clean({previewHash,before:p.state,after:next.state,valuation:next.valuation,cash:generated.get(event.id)??[],revision:p.revision});
   if(d.previewRevision!==p.revision||d.previewHash!==previewHash)throw new Error('Conferma prima l’anteprima aggiornata.');
   const financial=user().collection('transactions');const prev=await t.get(financial.where('investmentPositionId','==',d.categoryId));
   const legacySources=eventsSnap.docs.filter(e=>e.data().sourceTransactionId);
   const legacyDocs=await Promise.all(legacySources.map(e=>t.get(financial.doc(e.data().sourceTransactionId))));
   const wanted=new Map<string,Record<string,unknown>>();for(const [eventId,rows] of generated)rows.forEach((row,n)=>wanted.set(`auto_${eventId}_${n}`,{...row,createdAt:Date.now()}));
   // Replaying history may change later sales; update only rows whose financial fields changed.
   let writes=0;for(const oldDoc of legacyDocs){if(oldDoc.exists){t.delete(oldDoc.ref);writes++;}}for(const oldRow of prev.docs){const row=wanted.get(oldRow.id);if(!row){t.delete(oldRow.ref);writes++;}else{row.createdAt=oldRow.data().createdAt??row.createdAt;if(JSON.stringify(clean(row))!==JSON.stringify(clean(oldRow.data()))){t.set(oldRow.ref,clean(row));writes++;}wanted.delete(oldRow.id);}}
   for(const [key,row] of wanted){t.set(financial.doc(key),clean(row));writes++;}
   if(writes>400)throw new Error('Troppe operazioni successive da ricalcolare: suddividi la rettifica.');
   t.set(eventsRef.doc(event.id),clean({...event,...(cash?{cash}:{})}));await savePosition(t,ref,next);return {ok:true};
  });
 }catch(error){if(error instanceof HttpsError)throw error;logError('investmentAutomation',error);throw new HttpsError('failed-precondition',error instanceof Error?error.message:'Operazione non riuscita.');}
});
export const syncInvestmentValuations=onSchedule({...runtime,schedule:'*/30 * * * *',timeZone:'UTC'},async()=>{
 const cfg=await configRef().get();if(!cfg.data()?.enabled)return;
 const positions=await user().collection('investmentPositions').get();
 for(const p of positions.docs){try{await refresh(p.id,true,cfg.data()?.revision);}catch(error){logError('syncInvestmentValuations',error);}}
});
