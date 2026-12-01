import {GoogleAuth} from 'google-auth-library';
import {Instrument,Quote} from './domain/investmentLedger';
import {parseSheetRows,parseFonte,parseFideuram,validateInstrument} from './domain/investmentSources';
import {fetchWithTimeout} from './shared';
const SHEET='1xWv-xQblSgqhE-LzBTsM0C9l9hylDpJjSnb8nk7Js-4';
export async function fetchInvestmentQuote(i:Instrument,period:string):Promise<Quote>{
 validateInstrument(i);
 if(i.provider==='sheets'){
  const client=await new GoogleAuth({scopes:['https://www.googleapis.com/auth/spreadsheets.readonly']}).getClient();
  const response=await client.request<{values:unknown[][]}>({url:`https://sheets.googleapis.com/v4/spreadsheets/${SHEET}/values/Quotazioni!A:D`,params:{valueRenderOption:'UNFORMATTED_VALUE',dateTimeRenderOption:'FORMATTED_STRING'},timeout:15000});
  const q=parseSheetRows(response.data.values??[],i.symbol);
  if(q.period<period)throw new Error('Quotazione della seduta attesa non ancora disponibile.');return q;
 }
 const url=i.provider==='fonte'?'https://www.fondofonte.it/gestione-finanziaria/i-valori-quota-dei-comparti/comparto-dinamico/':'https://www.fideuramvita.it/rendimenti-e-rendiconti/fondo-pensione-fideuram';
 const r=await fetchWithTimeout(url,{headers:{'User-Agent':'Sunny investment valuation/1.0'}},15000);if(!r.ok)throw new Error(`Fonte ufficiale non disponibile (${r.status}).`);
 const html=await r.text();if(html.length>8_000_000)throw new Error('Risposta fonte troppo grande.');
 return i.provider==='fonte'?parseFonte(html,period):parseFideuram(html,i.symbol,period);
}
