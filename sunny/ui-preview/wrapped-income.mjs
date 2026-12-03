import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium,browserOptions} from './browser.mjs';
const out=process.env.SUNNY_EVIDENCE||new URL('./artifacts/wrapped-income/',import.meta.url).pathname;
await mkdir(out,{recursive:true});const browser=await chromium.launch(browserOptions),results=[],errors=[];
const cases=[...[320,390,1440].flatMap(width=>['light','dark'].map(theme=>({ui:3,width,theme,mode:'growth'}))),...['light','dark'].map(theme=>({ui:2,width:390,theme,mode:'growth'})),...['decline','flat','noHistory','partial','planned','growthPlanned','large'].flatMap(mode=>['light','dark'].map(theme=>({ui:3,width:mode==='large'?320:390,theme,mode})))];
const receivedOrPlanned={growth:30_000,decline:25_000,flat:28_000,noHistory:30_000,partial:30_000,planned:4_000,growthPlanned:30_000,large:10_000_000_000};
const euro=new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'});
try{
for(const scenario of cases){
 const {ui,width,theme,mode}=scenario,name=`ui${ui}-${theme}-${width}-${mode}`;
 const page=await browser.newPage({viewport:{width,height:844}});page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.clock.setFixedTime(new Date('2026-10-20T10:00:00Z'));
 await page.goto(`http://127.0.0.1:4177/ui-preview/index.html?ui=${ui}&theme=${theme}&wrappedIncome=${mode}`);
 await page.locator('#preview-writes').waitFor();
 await page.evaluate(()=>{history.pushState({},'','/wrapped/2026');dispatchEvent(new PopStateEvent('popstate'));});
 const shell=page.locator('.wrapped-shell');await shell.waitFor();
 const feed=shell.locator('[data-wrapped-feed]');
 const story=feed.locator('[data-wrapped-story="income"]');
 await story.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
 const positive=['growth','growthPlanned','large'].includes(mode);
 await story.getByRole('heading',{name:mode==='planned'?'Entrate in programma':'Entrate incassate',exact:true}).waitFor();
 assert.equal((await story.getByText('Quest’anno sono entrati più soldi.',{exact:true}).count())>0,positive);
 const comparable=!['planned','partial','noHistory'].includes(mode);
 assert.equal((await story.getByRole('group',{name:'Entrate incassate nello stesso periodo'}).count())>0,comparable);
 const incomeTotal=await story.locator('.wrapped-income-hero').textContent();
 assert.ok(incomeTotal.includes(euro.format(receivedOrPlanned[mode])),`${name} exact income total`);
 if(mode==='planned')await story.getByText('Queste somme sono previste e non ancora in tasca.',{exact:true}).waitFor();
 if(mode==='growthPlanned')assert.ok((await story.textContent()).includes(`In programma ci sono anche ${euro.format(4_000)} da incassare.`));
 assert.ok(await shell.evaluate(el=>el.scrollWidth<=el.clientWidth),'no shell overflow');
 assert.ok(await story.evaluate(el=>el.scrollWidth<=el.clientWidth),'income story fits content width');
 await page.screenshot({path:`${out}/${name}-income.png`,animations:'disabled'});

 const summary=feed.locator('[data-wrapped-summary]');
 await summary.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
 await summary.getByRole('heading',{name:'Tutto in una schermata',exact:true}).waitFor();
 assert.equal((await summary.getByText('Una buona notizia',{exact:true}).count())>0,positive);
 if(positive)await page.screenshot({path:`${out}/${name}-summary.png`,animations:'disabled'});
 await summary.getByRole('button',{name:/Imposta l.obiettivo/}).click();
 await shell.getByRole('button',{name:'Aggiungi 50 euro',exact:true}).click();await shell.getByRole('button',{name:'Togli 50 euro',exact:true}).click();
 await shell.getByRole('button',{name:'Chiudi',exact:true}).click();await shell.waitFor({state:'detached'});
 assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('light')),theme==='light');
 results.push({...scenario,status:'passed',checks:['income-copy','actual-vs-planned','valid-comparison','width','summary','navigation','goal','close']});await page.close();console.log('PASS',name);
}
assert.deepEqual(errors,[]);
}finally{await browser.close();await writeFile(`${out}/results.json`,JSON.stringify({results,errors},null,2));}
