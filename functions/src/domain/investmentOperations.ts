import {dec,InvestmentEvent,Position,replayPosition,valuePosition} from './investmentLedger';
export interface CashOperation {account:string;feeEUR:string;description:string;notes?:string;recurring?:{freq:'weekly'|'biweekly'|'monthly'|'yearly';until?:string};seriesId?:string;seriesOverride?:boolean}
export function applyEvent(position:Position,events:InvestmentEvent[],event:InvestmentEvent):Position{
 const all=events.filter(e=>e.id!==event.id).concat(event),state=replayPosition(position.opening,all);
 const valuation=valuePosition(state,position.prices);
 return {...position,state,valuation,revision:position.revision+1,manualValue:null,updatedAt:new Date().toISOString(),status:'ready'};
}
export function cashRows(position:Position,event:InvestmentEvent,cash:CashOperation):Record<string,unknown>[] {
 if(event.voided||!['buy','sell'].includes(event.kind))return [];
 const base={date:event.date,account:cash.account,description:cash.description.trim()||'Investimento',groupId:`auto_${event.id}`,investmentPositionId:position.categoryId,investmentOperationId:event.id,seriesOverride:cash.seriesOverride??false,...(cash.notes?{notes:cash.notes}:{})};
 const rows:Record<string,unknown>[]=[];
 if(event.kind==='buy'){
  const amount=event.allocations.reduce((s,a)=>s.plus(a.amountEUR??'0'),dec(0));const tfr=event.allocations.reduce((s,a)=>s.plus(a.tfrEUR??'0'),dec(0));
  rows.push({...base,type:'investment',direction:'in',category:position.categoryId,amount:amount.toDecimalPlaces(2).toNumber(),tfr:tfr.toDecimalPlaces(2).toNumber(),...(cash.seriesId?{seriesId:cash.seriesId}:{})});
 }else{
  const r=position.state.realizations[event.id];if(!r)throw new Error('Vendita senza risultato.');
  if(dec(r.costEUR).gt(0))rows.push({...base,type:'investment',direction:'out',category:position.categoryId,amount:Number(r.costEUR),valueDelta:-Number(r.proceedsEUR)});
  const gain=dec(r.gainEUR);if(!gain.eq(0))rows.push({...base,type:gain.gt(0)?'income':'expense',category:gain.gt(0)?'__plusvalenza__':'__minusvalenza__',description:gain.gt(0)?'Plusvalenza':'Minusvalenza',amount:gain.abs().toNumber()});
 }
 const fee=dec(cash.feeEUR);if(fee.lt(0)||fee.gt(1000000000))throw new Error('Commissione non valida.');
 if(fee.gt(0)){if(!cash.account)throw new Error('Commissione: scegli il conto.');rows.push({...base,type:'expense',category:'altro',description:'Commissione · '+base.description,amount:fee.toDecimalPlaces(2).toNumber()});}
 return rows;
}
