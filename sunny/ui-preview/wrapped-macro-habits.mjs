import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium,browserOptions} from './browser.mjs';
const out=process.env.SUNNY_EVIDENCE||'/workspace/wrapped-macro-habits';
await mkdir(out,{recursive:true});const results=[],errors=[];
const cases=[...[320,390,1440].flatMap(width=>['light','dark'].map(theme=>({ui:3,width,theme,mode:'rich'}))),...['light','dark'].map(theme=>({ui:2,width:390,theme,mode:'rich'})),...['long','unbroken','deleted','sparse','planned','series'].flatMap(mode=>['light','dark'].map(theme=>({ui:3,width:320,theme,mode})))];
const spendingShots={macroAreas:'macros',topCategory:'categories',largest:'largest',frequentExpense:'frequent'};
const browser=await chromium.launch(browserOptions);
try{for(const scenario of cases.filter(s=>!process.env.SUNNY_MODES||process.env.SUNNY_MODES.split(',').includes(s.mode))){
 const {ui,width,theme,mode}=scenario,name=`ui${ui}-${theme}-${width}-${mode}`,page=await browser.newPage({viewport:{width,height:844}});
 page.on('pageerror',e=>errors.push({name,error:e.message}));
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.clock.setFixedTime(new Date('2026-10-20T10:00:00Z'));
 await page.goto(`http://127.0.0.1:4177/ui-preview/index.html?ui=${ui}&theme=${theme}&wrappedSpending=${mode}`);await page.locator('#preview-writes').waitFor();
 await page.evaluate(()=>{history.pushState({},'','/wrapped/2026');dispatchEvent(new PopStateEvent('popstate'));});
 const shell=page.locator('.wrapped-shell');await shell.waitFor();
 const feed=shell.locator('[data-wrapped-feed]');
 const stories=feed.locator('[data-wrapped-story]');
 await stories.first().waitFor();
 const ids=await stories.evaluateAll(panels=>panels.map(panel=>panel.dataset.wrappedStory));
 for(const id of ids){
  const story=feed.locator(`[data-wrapped-story="${id}"]`);
  await story.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
  const reveal=story.getByRole('button',{name:'Mostra risposta',exact:true});
  if(await reveal.count())await reveal.click();
  assert.ok(await shell.evaluate(el=>el.scrollWidth<=el.clientWidth),`${name} shell overflow`);
  assert.ok(await story.evaluate(el=>el.scrollWidth<=el.clientWidth),`${name} ${id} content overflow`);
  if(spendingShots[id]){
   const text=await story.textContent();
   if(id==='macroAreas'){
    assert.ok(text.includes('Senza macrocategoria')||text.includes('Un’altra area'));
    if(mode==='planned')assert.ok(text.includes('programmato è compreso'));
   }
   if(id==='frequentExpense'){
    assert.ok(text.includes('Solo spese già avvenute'));
    assert.ok(text.includes(mode==='series'?'stessa serie':'stessa descrizione e categoria'));
   }
   if(mode==='rich'||id==='macroAreas'||id==='frequentExpense')await page.screenshot({path:`${out}/${name}-${spendingShots[id]}.png`,animations:'disabled'});
  }
 }
 const summary=feed.locator('[data-wrapped-summary]');
 await summary.evaluate(el=>el.scrollIntoView({block:'start',behavior:'instant'}));
 await summary.getByRole('heading',{name:'Tutto in una schermata',exact:true}).waitFor();
 const summaryText=await summary.textContent();
 assert.ok(summaryText.includes('Movimenti'));
 assert.equal(summaryText.includes('Le tue macro aree'),mode!=='deleted');
 assert.equal(summaryText.includes('La voce che torna più spesso'),mode!=='sparse');
 await page.screenshot({path:`${out}/${name}-summary.png`,animations:'disabled'});

 assert.equal(ids[0],'cover');assert.equal(new Set(ids).size,ids.length,`${name} unique stories`);
 assert.equal(ids.includes('macroAreas'),mode!=='deleted');
 assert.equal(ids.includes('frequentExpense'),mode!=='sparse');
 assert.ok(ids.includes('count'),`${name} includes movements alongside habits`);
 const expectedSpending=['expense',...(mode==='deleted'?[]:['macroAreas']),'topCategory','largest',...(mode==='sparse'?[]:['frequentExpense'])];
 const featured=ids[1]!=='expense'?ids[1]:null;
 const spendingIds=ids.filter(id=>expectedSpending.includes(id)&&id!==featured);
 assert.deepEqual(spendingIds,expectedSpending.filter(id=>id!==featured));
 await summary.getByRole('button',{name:/Imposta l.obiettivo/}).click();
 const before=await shell.textContent();await shell.getByRole('button',{name:'Aggiungi 50 euro',exact:true}).click();await shell.getByRole('button',{name:'Togli 50 euro',exact:true}).click();assert.equal(await shell.textContent(),before);
 await page.keyboard.press('Escape');await shell.waitFor({state:'detached'});assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('light')),theme==='light');
 results.push({...scenario,status:'passed',ids,checks:['conditional-stories','macro-details','exact-frequency','spending-order','content-width','summary','goal','escape','theme-restored']});
 await page.close();console.log('PASS',name);
}assert.deepEqual(errors,[]);}finally{await browser.close();await writeFile(`${out}/results.json`,JSON.stringify({results,errors},null,2));}
