/** Read-only smoke test. Run with ADC, never with downloaded service-account keys.
 * npm --prefix functions ci
 * node scripts/check-investment-runtime.mjs [--impersonate]
 * --impersonate uses the ADC deployer identity as source and the configured runtime as target.
 */
import {createRequire} from 'node:module';
const require=createRequire(new URL('../functions/package.json',import.meta.url));
const {GoogleAuth,Impersonated}=require('google-auth-library');
const project='sunny-a2a98',runtime='sunny-qoutes@sunny-a2a98.iam.gserviceaccount.com';
const source=await new GoogleAuth({scopes:['https://www.googleapis.com/auth/cloud-platform']}).getClient();
if(!process.argv.includes('--impersonate')){const credentials=await new GoogleAuth().getCredentials();if(credentials.client_email!==runtime)throw Error('ADC non appartiene al runtime: usare --impersonate.');}
const client=process.argv.includes('--impersonate')?new Impersonated({sourceClient:source,targetPrincipal:runtime,targetScopes:['https://www.googleapis.com/auth/cloud-platform','https://www.googleapis.com/auth/spreadsheets.readonly'],lifetime:900}):await new GoogleAuth({scopes:['https://www.googleapis.com/auth/cloud-platform','https://www.googleapis.com/auth/spreadsheets.readonly']}).getClient();
let failures=0;
async function check(name,run){try{await run();console.log(`PASS ${name}`);}catch(e){failures++;console.error(`FAIL ${name}: ${e.response?.status??e.code??e.message}`);}}
await check('Sheets API, BIT:G, EUR e data effettiva',async()=>{
 const {data:meta}=await client.request({url:'https://sheets.googleapis.com/v4/spreadsheets/1xWv-xQblSgqhE-LzBTsM0C9l9hylDpJjSnb8nk7Js-4',params:{fields:'properties(locale,timeZone)'}});
 if(!meta.properties.timeZone)throw Error('Fuso foglio mancante');
 const {data}=await client.request({url:'https://sheets.googleapis.com/v4/spreadsheets/1xWv-xQblSgqhE-LzBTsM0C9l9hylDpJjSnb8nk7Js-4/values/Quotazioni!A:D',params:{valueRenderOption:'UNFORMATTED_VALUE'}});
 const {parseSheetRows}=require('./lib/domain/investmentSources.js');parseSheetRows(data.values??[],'BIT:G',meta.properties.timeZone,meta.properties.locale);
});
await check('Permessi Firestore dell’identità runtime',async()=>{
 const permissions=['datastore.entities.get','datastore.entities.list','datastore.entities.create','datastore.entities.update','datastore.entities.delete'];
 const {data}=await client.request({method:'POST',url:`https://cloudresourcemanager.googleapis.com/v1/projects/${project}:testIamPermissions`,data:{permissions}});
 if(permissions.some(p=>!data.permissions?.includes(p)))throw Error('Permessi Firestore mancanti');
});
await check('actAs del deployer sul service account runtime',async()=>{
 const {data}=await source.request({method:'POST',url:`https://iam.googleapis.com/v1/projects/${project}/serviceAccounts/${runtime}:testIamPermissions`,data:{permissions:['iam.serviceAccounts.actAs']}});
 if(!data.permissions?.includes('iam.serviceAccounts.actAs'))throw Error('actAs mancante');
});
console.log('Nessuna scrittura, grant IAM o chiave JSON creata.');process.exitCode=failures?1:0;
