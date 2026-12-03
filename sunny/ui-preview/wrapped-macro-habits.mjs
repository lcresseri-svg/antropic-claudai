import { wrappedChapter, wrappedChapters } from './wrapped-preview-navigation.mjs';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {chromium,browserOptions} from './browser.mjs';
const out=process.env.SUNNY_EVIDENCE||'/workspace/wrapped-macro-habits';
await mkdir(out,{recursive:true});const results=[],errors=[];
const cases=[...[320,390,1440].flatMap(width=>['light','dark'].map(theme=>({ui:3,width,theme,mode:'rich'}))),...['light','dark'].map(theme=>({ui:2,width:390,theme,mode:'rich'})),...['long','unbroken','deleted','sparse','planned','series'].flatMap(mode=>['light','dark'].map(theme=>({ui:3,width:320,theme,mode})))];
const spendingShots={macro:'macros',category:'categories',largest:'largest',habit:'frequent',summary:'summary'};
const browser=await chromium.launch(browserOptions);
try{for(const scenario of cases.filter(s=>!process.env.SUNNY_MODES||process.env.SUNNY_MODES.split(',').includes(s.mode))){
 const {ui,width,theme,mode}=scenario,name=`ui${ui}-${theme}-${width}-${mode}`,page=await browser.newPage({viewport:{width,height:844}});
 page.on('pageerror',e=>errors.push({name,error:e.message}));
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.clock.setFixedTime(new Date('2026-10-20T10:00:00Z'));
 await page.goto(`http://127.0.0.1:4177/ui-preview/index.html?ui=${ui}&theme=${theme}&wrappedSpending=${mode}`);await page.locator('#preview-writes').waitFor();
 await page.evaluate(()=>{history.pushState({},'','/wrapped/2026');dispatchEvent(new PopStateEvent('popstate'));});
 const shell=page.locator('.wrapped-shell');await shell.waitFor();
 const ids=await wrappedChapters(page);
 for(const id of ids){
  const story=await wrappedChapter(page,id);
  if(id==='category'&&await shell.getByRole('button',{name:'Mostra la risposta',exact:true}).count()) await shell.getByRole('button',{name:'Mostra la risposta',exact:true}).click();
  if(id==='habit') await shell.getByRole('button',{name:'Scopri il numero',exact:true}).click();
  assert.ok(await shell.evaluate(el=>el.scrollWidth<=el.clientWidth),`${name} shell overflow`);
  assert.ok(await story.evaluate(el=>el.scrollWidth<=el.clientWidth),`${name} ${id} content overflow`);
  if(id==='macro') assert.ok((await story.textContent()).includes('Senza macrocategoria'));
  if(id==='recurring'){
   await story.locator('.we-ranks button').first().click();
   assert.match(await page.locator('.we-sheet').textContent(),mode==='series'?/Stessa serie/:/Stessa descrizione e categoria/);
   await page.getByRole('button',{name:'Chiudi dettaglio',exact:true}).click();
  }
  if(spendingShots[id]) await page.screenshot({path:`${out}/${name}-${spendingShots[id]}.png`,animations:'disabled'});
 }
 const summary=await wrappedChapter(page,'summary');
 assert.ok((await summary.textContent()).includes('Movimenti'));
 assert.equal(ids[0],'cover');assert.equal(new Set(ids).size,ids.length,`${name} unique stories`);
 assert.equal(ids.includes('macro'),mode!=='deleted');
 assert.equal(ids.includes('recurring'),mode!=='sparse');
 const expectedSpending=[...(mode==='deleted'?[]:['macro']),'category','first','largest','costs','expenses',...(mode==='sparse'?[]:['habit','recurring'])];
 assert.deepEqual(ids.filter(id=>expectedSpending.includes(id)),expectedSpending);
 await summary.getByRole('button',{name:/Imposta l.obiettivo/}).click();
 const before=await shell.textContent();await shell.getByRole('button',{name:'Aggiungi 50 euro',exact:true}).click();await shell.getByRole('button',{name:'Togli 50 euro',exact:true}).click();assert.equal(await shell.textContent(),before);
 await page.keyboard.press('Escape');await shell.waitFor({state:'detached'});assert.equal(await page.locator('html').evaluate(el=>el.classList.contains('light')),theme==='light');
 results.push({...scenario,status:'passed',ids,checks:['conditional-stories','macro-details','exact-frequency','spending-order','content-width','summary','goal','escape','theme-restored']});
 await page.close();console.log('PASS',name);
}assert.deepEqual(errors,[]);}finally{await browser.close();await writeFile(`${out}/results.json`,JSON.stringify({results,errors},null,2));}
