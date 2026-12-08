// Local in-memory adapter. Never imported by the production entry.
import {useState} from 'react';
import type {CategoryDef} from '../src/types';
import type {InvestmentAutomation} from '../src/features/investments/useInvestmentAutomation';
import {Position,InvestmentEvent,openPosition,valuePosition} from '../../functions/src/domain/investmentLedger';
import {applyEvent,cashRows} from '../../functions/src/domain/investmentOperations';
const params=new URLSearchParams(location.search);
const pricesFor=(opening:Position['opening'])=>Object.fromEntries(opening.components.map(c=>[c.id,{instrumentKey:`${c.instrument.provider}:${c.instrument.symbol}`,priceEUR:c.instrument.provider==='fonte'?'26.659':c.instrument.symbol==='MILLENNIALS'?'13.999':c.instrument.provider==='fideuram'?'25.324':'44.28',asOf:'2026-10-31T12:00:00Z',period:'2026-10',source:'Dati illustrativi · nessuna quotazione live'}]));
function initial():Record<string,Position>{
 if(!params.has('autoInvest')||params.has('unlinked'))return {};
 const opening:Position['opening']={date:'2026-10-31',tfrPaidEUR:'0',components:[{id:'g',name:'Generali',instrument:{provider:'sheets',symbol:'BIT:G',assetClass:'equity',currency:'EUR'},units:'6.989802',unitsQuality:params.has('estimated')?'estimated':'actual',costEUR:params.has('unknownCost')?null:'280',tfrUnits:'0'}]};
 const state=openPosition(opening),prices=pricesFor(opening);return {azioni_etf:{categoryId:'azioni_etf',opening,state,prices,valuation:valuePosition(state,prices),revision:1,mode:'automatic',status:'ready',updatedAt:'2026-10-31T12:00:00Z'}};
}
export function useAutomaticFixture():InvestmentAutomation{
 const [positions,setPositions]=useState(initial),[config,setConfig]=useState({enabled:false,pensionDay:15,revision:0});
 const allowed=params.has('autoInvest')&&params.get('user')!=='normal';
 const call=async<T,>(d:Record<string,any>):Promise<T>=>{
  if(params.has('failAuto'))throw Error('Fixture: fonte non disponibile. Ultimo valore conservato.');
  if(d.action==='lookupTitleQuote')return {quote:{instrumentKey:'sheets:'+d.instrument.symbol,priceEUR:'44.28',asOf:'2026-10-31T12:00:00Z',period:'2026-10-31',source:'Dati illustrativi'}} as T;
  if(d.action==='config'){setConfig({...d,revision:config.revision+1});return {ok:true} as T;}
  if(d.action==='previewOpen'||d.action==='open'){
   const state=openPosition(d.opening),prices=pricesFor(d.opening),valuation=valuePosition(state,prices);if(d.action==='previewOpen')return {state,prices,valuation,previewHash:'local'} as T;
   setPositions(ps=>({...ps,[d.categoryId]:{categoryId:d.categoryId,opening:d.opening,state,prices,valuation,revision:1,mode:'automatic',status:'ready',updatedAt:new Date().toISOString()}}));return {ok:true} as T;
  }
  const p=positions[d.categoryId];if(!p)throw Error('Posizione non trovata.');
  let next={...p,revision:p.revision+1};
  const store=(window as any).__autoFixture??{events:{},valuations:{}};
  if(d.action==='mode'){next.mode=d.mode;if(d.mode==='automatic')next.manualValue=null;}
  if(d.action==='manualValue'){next.mode='manual';next.manualValue={valueEUR:d.valueEUR,date:d.date,ledgerRevision:next.revision};}
  if(d.action==='refresh')next={...next,manualValue:null,status:'ready'};
  if(d.action==='event'||d.action==='previewEvent'){
   const all=(store.events[d.categoryId]??[]) as InvestmentEvent[];d.event.sequence=all.find(e=>e.id===d.event.id)?.sequence??p.revision+1;next=applyEvent(p,all,d.event);
   if(d.action==='previewEvent')return {effectiveValueEUR:next.manualValue?.valueEUR??next.valuation.valueEUR,before:p.state,after:next.state,valuation:next.valuation,cash:cashRows(next,d.event,d.cash),revision:p.revision} as T;
   store.events[d.categoryId]=all.filter(e=>e.id!==d.event.id).concat({...d.event,cash:d.cash});
  }
  store.valuations[d.categoryId]=[...(store.valuations[d.categoryId]??[]),{revision:next.revision,valuation:next.valuation,createdAt:next.updatedAt}];
  (window as any).__autoFixture=store;setPositions(ps=>({...ps,[d.categoryId]:next}));window.dispatchEvent(new Event('fixture-investments'));return {ok:true} as T;
 };
 return {allowed,positions:allowed?positions:{},config,error:'',loaded:true,call,uid:'qPtCOJGRrwOZ2EfjxMHwW6ZISXX2'};
}
export function fixtureCategories(cats:CategoryDef[],a:InvestmentAutomation){return cats.map(c=>{const p=a.positions[c.id];return p?{...c,fundType:p.state.components[0]?.instrument.assetClass??c.fundType,currentValue:Number(p.manualValue?.valueEUR??p.valuation.valueEUR),lastValueUpdate:p.valuation.asOf.slice(0,10),valuationInfo:{costKnown:p.valuation.costEUR!==null,costEUR:p.valuation.costEUR,quantityEstimated:p.valuation.unitsEstimated,status:p.status,tfrValueEUR:p.valuation.tfrValueEUR,tfrStatus:p.valuation.tfrStatus,pendingEUR:p.state.pendingEUR,tfrPaidEUR:p.state.tfrPaidEUR}}:c;});}
