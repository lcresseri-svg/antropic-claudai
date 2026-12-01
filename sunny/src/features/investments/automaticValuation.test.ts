import {describe,it,expect} from 'vitest';
import {openPosition,replayPosition,valuePosition,monthDueDate,investmentValue, type Opening,type InvestmentEvent} from '../../../../functions/src/domain/investmentLedger';
const opening=(extra:Partial<Opening>={}):Opening=>({date:'2026-01-31',components:[{id:'g',name:'Generali',instrument:{provider:'sheets',symbol:'BIT:G',assetClass:'equity',currency:'EUR'},units:'6.989802',unitsQuality:'actual',costEUR:'280',tfrUnits:'0'}],tfrPaidEUR:'0',...extra});
const quote={instrumentKey:'sheets:BIT:G',priceEUR:'44.28',asOf:'2026-01-31T17:35:00Z',period:'2026-01-31',source:'Google Sheets'};
describe('automatic investment ledger',()=>{
 it('values Generali without rounding quantities and keeps opening out of cash',()=>{
  const p=replayPosition(opening(),[]);expect(valuePosition(p,{g:quote}).valueEUR).toBe('309.51');expect(p.components[0].units).toBe('6.989802');
 });
 it('estimates units only from the same observation and preserves uncertainty',()=>{
  const p=openPosition(opening({components:[{...opening().components[0],units:undefined,valueEUR:'309.50843256',priceEUR:'44.28',priceDate:'2026-01-31'}]}));
  expect(p.components[0].units).toBe('6.989802');expect(p.components[0].unitsQuality).toBe('estimated');
  expect(()=>openPosition(opening({components:[{...opening().components[0],units:undefined,valueEUR:'300',priceEUR:'44.28',priceDate:'2026-02-01'}]}))).toThrow(/stessa data/);
 });
 it('maintains weighted cost and TFR units with separate fees through buy and sell',()=>{
  const o=opening({components:[{...opening().components[0],units:'10',costEUR:'100',tfrUnits:'2'}],tfrPaidEUR:'20'});
  const events:InvestmentEvent[]=[{id:'buy',date:'2026-02-01',kind:'buy',allocations:[{componentId:'g',amountEUR:'60',units:'5',tfrEUR:'12',tfrUnits:'1'}]}, {id:'sell',date:'2026-02-02',kind:'sell',allocations:[{componentId:'g',units:'3',priceEUR:'15'}]}];
  const p=replayPosition(o,events);expect(p.components[0].units).toBe('12');expect(p.components[0].costEUR).toBe('128');expect(p.realizations.sell.costEUR).toBe('32');expect(p.realizations.sell.proceedsEUR).toBe('45');expect(p.realizations.sell.gainEUR).toBe('13');expect(p.tfrPaidEUR).toBe('32');
 });
 it('keeps contributions pending instead of inventing execution quantities',()=>{
  const events:InvestmentEvent[]=[{id:'b',kind:'buy',date:'2026-02-01',allocations:[{componentId:'g',amountEUR:'100',tfrEUR:'60'}]}];
  const pending=replayPosition(opening(),events);expect(valuePosition(pending,{g:quote}).valueEUR).toBe('409.51');expect(pending.components[0].units).toBe('6.989802');
  const assigned=replayPosition(opening(),[...events,{id:'a',kind:'assign',date:'2026-02-02',pendingEventId:'b',allocations:[{componentId:'g',units:'10',tfrUnits:'6'}]}]);
  expect(assigned.pendingEUR).toBe('0');expect(assigned.components[0].units).toBe('16.989802');
 });
 it('does not double count TFR or partial compartment quotes',()=>{
  const o=opening({components:[{...opening().components[0],units:'100',tfrUnits:'20'}, {...opening().components[0],id:'m',name:'Millennials',units:'50',tfrUnits:undefined}]});
  const p=replayPosition(o,[]),q={...quote,priceEUR:'25',period:'2026-01'};
  expect(()=>valuePosition(p,{g:q,m:{...q,priceEUR:'20',period:'2025-12'}})).toThrow(/periodo/);
  const v=valuePosition(p,{g:q,m:{...q,priceEUR:'20'}});expect(v.valueEUR).toBe('3500');expect(v.tfrValueEUR).toBe('500');expect(v.tfrStatus).toBe('partial');
 });
 it('realigns units without cash and without silently correcting cost',()=>{
  const p=replayPosition(opening(),[{id:'align',date:'2026-02-01',kind:'realign',reason:'Rendiconto',allocations:[{componentId:'g',units:'7',tfrUnits:'0'}]}]);
  expect(p.components[0].costEUR).toBe('280');expect(p.components[0].units).toBe('7');expect(p.realizations).toEqual({});
 });
 it('rejects oversells, unknown cost, pre-opening and duplicate events',()=>{
  const sell:InvestmentEvent={id:'s',kind:'sell',date:'2026-02-01',allocations:[{componentId:'g',units:'100',priceEUR:'10'}]};expect(()=>replayPosition(opening(),[sell])).toThrow();
  expect(()=>replayPosition(opening({components:[{...opening().components[0],costEUR:null}]}),[{...sell,allocations:[{componentId:'g',units:'1',priceEUR:'10'}]}])).toThrow(/costo/);
  expect(()=>replayPosition(opening(),[{...sell,date:'2026-01-01'}])).toThrow(/saldo iniziale/);
  expect(()=>replayPosition(opening(),[sell,sell])).toThrow();
 });
 it('clamps monthly day including leap years and preserves zero market values',()=>{
  expect(monthDueDate('2026-02',31)).toBe('2026-02-28');expect(monthDueDate('2028-02',31)).toBe('2028-02-29');expect(investmentValue(0,100)).toBe(0);
 });
});
it('vende usando quote effettive e incasso, senza imporre un prezzo inserito due volte',()=>{
 const opening:Opening={date:'2026-01-01',tfrPaidEUR:'0',components:[{id:'g',name:'Generali',instrument:{provider:'sheets',symbol:'BIT:G',assetClass:'equity',currency:'EUR'},units:'10',costEUR:'100',tfrUnits:'0'}]};
 const state=replayPosition(opening,[{id:'sell',kind:'sell',date:'2026-02-01',allocations:[{componentId:'g',units:'2',amountEUR:'30'}]}]);
 expect(state.realizations.sell).toEqual({costEUR:'20',proceedsEUR:'30',gainEUR:'10'});
});
it('non permette di lasciare più quote TFR delle quote residue dopo una vendita',()=>{
 const opening:Opening={date:'2026-01-01',tfrPaidEUR:'80',components:[{id:'p',name:'Pensione',instrument:{provider:'fonte',symbol:'DINAMICO',assetClass:'pension',currency:'EUR'},units:'10',costEUR:'100',tfrUnits:'8'}]};
 expect(()=>replayPosition(opening,[{id:'s',kind:'sell',date:'2026-02-01',allocations:[{componentId:'p',units:'9',priceEUR:'10',tfrUnits:'0'}]}])).toThrow(/TFR/);
});
it('arrotonda costo e plusvalenza conservando esattamente la cassa delle vendite',()=>{
 const opening:Opening={date:'2026-01-01',tfrPaidEUR:'0',components:[{id:'g',name:'G',instrument:{provider:'sheets',symbol:'BIT:G',assetClass:'equity',currency:'EUR'},units:'2',costEUR:'20.01',tfrUnits:'0'}]};
 const state=replayPosition(opening,[{id:'a',kind:'sell',date:'2026-02-01',allocations:[{componentId:'g',units:'1',amountEUR:'12'}]},{id:'b',kind:'sell',date:'2026-02-02',allocations:[{componentId:'g',units:'1',amountEUR:'12'}]}]);
 expect(state.realizations.a).toEqual({costEUR:'10.01',proceedsEUR:'12',gainEUR:'1.99'});expect(state.realizations.b).toEqual({costEUR:'10',proceedsEUR:'12',gainEUR:'2'});expect(state.components[0].costEUR).toBe('0');
});
it('permette la rettifica esplicita di quote e costo alla stessa data del saldo',()=>{
 const opening:Opening={date:'2026-01-01',tfrPaidEUR:'0',components:[{id:'g',name:'G',instrument:{provider:'sheets',symbol:'BIT:G',assetClass:'equity',currency:'EUR'},units:'2',costEUR:null,tfrUnits:'0'}]};
 const state=replayPosition(opening,[{id:'r',kind:'realign',date:'2026-01-01',reason:'Rendiconto corretto',allocations:[{componentId:'g',units:'3'}]},{id:'c',kind:'cost',date:'2026-01-01',reason:'Costo documentato',allocations:[{componentId:'g',amountEUR:'30'}]}]);expect(state.components[0].units).toBe('3');expect(state.components[0].costEUR).toBe('30');
});
