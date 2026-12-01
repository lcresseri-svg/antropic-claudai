import {expect,it} from 'vitest';
import {cashRows} from '../../../../functions/src/domain/investmentOperations';
import {openPosition,valuePosition,Position,Opening} from '../../../../functions/src/domain/investmentLedger';
it('separa commissioni, capitale e plusvalenza senza doppia cassa',()=>{
 const opening:Opening={date:'2026-01-01',tfrPaidEUR:'0',components:[{id:'g',name:'G',instrument:{provider:'sheets',symbol:'BIT:G',assetClass:'equity',currency:'EUR'},units:'10',costEUR:'100',tfrUnits:'0'}]};
 const state=openPosition(opening);state.realizations.s={costEUR:'20',proceedsEUR:'30',gainEUR:'10'};
 const prices={g:{instrumentKey:'sheets:BIT:G',priceEUR:'15',asOf:'2026-01-01T12:00:00Z',period:'2026-01-01',source:'test'}};
 const p={categoryId:'g',mode:'automatic',revision:1,updatedAt:'2026-01-01',status:'ready',opening,state,prices,valuation:valuePosition(state,prices)} as Position;
 const rows=cashRows(p,{id:'s',date:'2026-02-01',kind:'sell',allocations:[{componentId:'g',units:'2',priceEUR:'15'}]},{account:'bank',feeEUR:'1',description:'Vendita'});
 expect(rows.map(r=>r.amount)).toEqual([20,10,1]);expect(rows.reduce((s,r)=>s+(r.type==='expense'?-1:1)*Number(r.amount),0)).toBe(29);
});
