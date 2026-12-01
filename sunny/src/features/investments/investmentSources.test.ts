import {describe,it,expect} from 'vitest';
import {parseSheetRows,parseFonte,parseFideuram,duePeriod} from '../../../../functions/src/domain/investmentSources';
describe('Fonti e scadenze investimenti',()=>{
 it('legge EUR con data effettiva e distingue gli errori celle',()=>{
  const q=parseSheetRows([['BIT:G',44.28,'EUR','2026-11-30T16:40:00Z']],'BIT:G');expect(q.priceEUR).toBe('44.28');
  expect(()=>parseSheetRows([['BIT:G','#N/A','EUR','2026-11-30']],'BIT:G')).toThrow();
  expect(()=>parseSheetRows([['BIT:G',4,'USD','2026-11-30']],'BIT:G')).toThrow(/EUR/);
 });
 it('usa la tabella Fon.Te. del periodo richiesto',()=>{
  const html='<h2>2026</h2><table><tr><td>Ottobre</td><td>26,659</td></tr></table><h2>2008</h2><table><tr><td>Ottobre</td><td>9,99</td></tr></table>';
  expect(parseFonte(html,'2026-10').priceEUR).toBe('26.659');expect(()=>parseFonte(html,'2026-11')).toThrow(/pubblic/);
 });
 it('distingue due comparti Fideuram con la stessa data',()=>{
  const html='<table><tr><td>CRESCITA</td><td>31/10/2026</td><td>25,3240</td></tr><tr><td>MILLENNIALS</td><td>31/10/2026</td><td>13,9990</td></tr></table>';
  expect(parseFideuram(html,'CRESCITA','2026-10').priceEUR).toBe('25.324');expect(parseFideuram(html,'MILLENNIALS','2026-10').priceEUR).toBe('13.999');
 });
 it('non scatta prima della seduta e riprova il mese precedente pensione',()=>{
  expect(duePeriod('equity',new Date('2026-11-30T16:00:00Z'),15,'BIT')).toBeNull();
  expect(duePeriod('equity',new Date('2026-11-30T18:00:00Z'),15,'BIT')).toBe('2026-11-30');
  expect(duePeriod('equity',new Date('2026-12-25T18:00:00Z'),15,'BIT')).toBeNull();
  expect(duePeriod('pension',new Date('2026-02-28T12:00:00Z'),31)).toBe('2026-01');
  expect(duePeriod('pension',new Date('2026-02-27T12:00:00Z'),31)).toBeNull();
 });
});
