import type { CSSProperties } from 'react';
import { isForecastV4EnabledForUser } from '../forecast/forecastFeatureGate';
import {PageToolbar} from '../../shared/components/PageToolbar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Transaction, ownShare } from '../../types';
import { useBudget } from '../../shared/hooks/useBudget';
import { useSettings } from '../../shared/providers/settings';
import { useUiSessionState, useUiVersion } from '../../shared/providers/UiVersionProvider';
import { isFeatureEnabled } from '../../shared/featureRollout';
import { CoachEntryCard } from '../aiCoach/CoachEntryCard';
import { listRecapMonths } from '../recap/monthlyRecap';
import { MonthlyBudget, initMonthlyBudget, monthKeyOf, prevMonthKey } from './monthlyBudget';
import { localDay, PlanCategory, MonthlyPlanView } from './monthlyPlanSelectors';
import { useMonthlyPlan, usePlanCalendar } from './useMonthlyPlan';
import { PlanEditor, PlanEditorSection } from './PlanEditor';
import { PlanDialog } from './PlanDialog';
import { moveCategoryLimit, parsePlanAmount } from './planDraft';
import { transactionRoute } from '../../shared/transactionRoute';
import { formatCurrency } from '../../utils';
import './plan.css';
const money=(v:number|null)=>v===null?'Da completare':formatCurrency(v/100);
const monthLabel=(m:string)=>new Date(Number(m.slice(0,4)),Number(m.slice(5))-1,1).toLocaleDateString('it-IT',{month:'long',year:'numeric'});
const states={unlimited:'Senza limite',within:'Nei limiti','spent-over':'Limite superato','committed-over':'Con il programmato','forecast-risk':'Rischio stimato'};
interface Props {user:User;transactions:Transaction[];loading?:boolean;error?:string|null;onAddScheduled?:(date:string)=>void;month?:string;onMonthChange?:(month:string)=>void;embedded?:boolean}
export function PlanScreen(p:Props) {
  const ui3=useUiVersion()==='3.0';
  const store=useBudget(p.user),settings=useSettings(),now=usePlanCalendar(),navigate=useNavigate();
  const current=monthKeyOf(now);
  const [localMonth,setLocalMonth]=useUiSessionState(p.month===undefined?'budget.month':'budget.embedded.month',current);
  const month=p.month??localMonth;
  const setMonth=useCallback((next:string)=>{if(p.onMonthChange)p.onMonthChange(next);else setLocalMonth(next);},[p.onMonthChange,setLocalMonth]);
  const [query]=useSearchParams();
  const priorCurrent=useRef(current);
  useEffect(()=>{if(priorCurrent.current!==current){if(!p.month&&month===priorCurrent.current)setMonth(current);priorCurrent.current=current;}},[current,month,setMonth,p.month]);
  const plan=store.budgetHistory.find(b=>b.month===month)??null;
  const view=useMonthlyPlan(month,now,plan,p.transactions,settings.categories,store.budgetHistory,isForecastV4EnabledForUser(p.user) ? 'v4' : 'v3');
  const [editor,setEditor]=useState<{section:PlanEditorSection;category?:string;initialPlan?:MonthlyBudget}|null>(null);
  const [detail,setDetail]=useState<string|null>(()=>ui3?query.get('category'):null),[calculation,setCalculation]=useState(false),[forecastDetail,setForecastDetail]=useState(false);
  const [all,setAll]=useState(ui3),[reviewOnly,setReviewOnly]=useState(false),[allDue,setAllDue]=useState(false),[allActions,setAllActions]=useState(false);
  const [archive,setArchive]=useUiSessionState('budget.archive',false);
  const [transfer,setTransfer]=useState<PlanCategory|null>(null);
  const [saved,setSaved]=useState(false);
  const [pickLimit,setPickLimit]=useState(false);
  const edit=(section:PlanEditorSection='income',category?:string)=>{setSaved(false);setEditor({section,category});};
  const availableCategories: PlanCategory[] = ui3 ? settings.categories
    .filter(c => c.kind === 'expense' && !c.archived && !view.categories.some(row => row.id === c.id))
    .map(c => ({ id: c.id, label: c.label, icon: c.icon, archived: false, limit: null, spent: 0, scheduled: 0, remaining: null, forecast: null, state: 'unlimited' })) : [];
  const allCategories = [...view.categories, ...availableCategories];
  const rows=allCategories.filter(c=>!reviewOnly||['spent-over','committed-over','forecast-risk'].includes(c.state));
  const unallocated = view.P === null ? null : view.P - view.categories.reduce((sum, c) => sum + (c.limit ?? 0), 0);
  const category=allCategories.find(c=>c.id===detail);
  const earliest=[current,...store.budgetHistory.map(b=>b.month),...p.transactions.map(t=>t.date.slice(0,7))].sort()[0];
  const latest=monthKeyOf(new Date(now.getFullYear()+1,now.getMonth(),1));
  const months:string[]=[];
  for(let m=latest;m>=earliest&&months.length<1200;m=prevMonthKey(m))months.push(m);
  const recap=listRecapMonths(p.transactions);
  const nextDate=month>current?`${month}-01`:localDay(new Date(now.getFullYear(),now.getMonth(),now.getDate()+1));
  const status=view.period==='past'?'Consuntivo':!view.reviewed?'Da completare':plan?.status==='confirmed'?'Confermato':'Bozza';
  const upcoming=(items:Transaction[])=><ul className="plan-lines">{items.map(t=><li key={t.id}><span>{t.description||'Spesa programmata'}<small>{t.date.split('-').reverse().join('/')} · {settings.categories.find(c=>c.id===t.category)?.label??`Categoria ${t.category}`}</small></span><strong>{formatCurrency(ownShare(t))}</strong></li>)}</ul>;
  if(store.loading||p.loading)return <div className="piano-page" role="status" aria-busy="true">{p.embedded?<h2>Piano</h2>:<PageToolbar title="Piano"/>}<div className="plan-card plan-skeleton">Caricamento del piano…</div></div>;
  if(store.error||p.error)return <div className="piano-page">{p.embedded?<h2>Piano</h2>:<PageToolbar title="Piano"/>}<p role="alert">Dati non disponibili: {store.error||p.error}. Il margine non viene calcolato su dati incompleti.</p><button onClick={store.retry}>Riprova</button></div>;
  const editAction=<button className="plan-edit-button cta-gold-fill rounded-xl px-3 py-2 text-sm" onClick={()=>edit()}><span aria-hidden="true">✎</span>{view.period==='past'?'Modifica piano storico':'Modifica piano'}</button>;
  return <div className="piano-page ui-family-budget">
    {!p.embedded&&<PageToolbar title="Piano"><button aria-label={view.period==='past'?'Modifica piano storico':'Modifica piano'} title={view.period==='past'?'Modifica piano storico':'Modifica piano'} className="cta-gold-fill rounded-xl px-3 py-2 text-sm" onClick={()=>edit()}><span aria-hidden="true">✎</span><span className="app-bar-action-label"> {view.period==='past'?'Modifica piano storico':'Modifica piano'}</span></button></PageToolbar>}
    <header className="plan-header"><div className="plan-title">{p.embedded&&!ui3&&<h2>Piano</h2>}<span className="plan-status">{status}</span></div>{!p.embedded&&<div className="plan-month-nav glass-card">
      <button aria-label="Mese precedente" disabled={month<=earliest} onClick={()=>setMonth(prevMonthKey(month))}>‹</button>
      <label><span className="sr-only">Mese del piano</span><select aria-label="Mese del piano" value={month} onChange={e=>setMonth(e.target.value)}>{months.map(m=><option value={m} key={m}>{monthLabel(m)}</option>)}</select></label>
      <button aria-label="Mese successivo" disabled={month>=latest} onClick={()=>setMonth(monthKeyOf(new Date(Number(month.slice(0,4)),Number(month.slice(5)),1)))}>›</button>
    </div>}{p.embedded&&editAction}</header>
    {saved&&<p role="status">Piano salvato sul server.</p>}
    {store.fromCache&&<p className="plan-notice" role="status">Dati dalla cache: potrebbero non essere aggiornati. Le modifiche restano bozze locali fino al salvataggio online.</p>}
    <div className="plan-layout">
      <div className="plan-sidebar">
        <section className="plan-card plan-summary hero-card shadow-elev-2">
          <p className="plan-eyebrow label-caps text-secondary">{view.period==='past'?'Risultato del mese':view.period==='future'?'Quanto hai pianificato':plan?.status==='confirmed'?'Margine del mese':'Margine della bozza'}</p>
          {view.M===null?<><h2>{!p.transactions.length?'Creiamo il tuo primo piano':'Completa il piano'}</h2><p>Rivedi le entrate attese e gli obiettivi: nessuna disponibilità viene presunta.</p><button className="plan-primary cta-gold-fill" onClick={()=>edit()}>{view.period==='past'?'Rivedi piano storico':'Completa il piano'}</button></>:
            <><strong className={`plan-number balance-num ${view.M<0?'plan-negative':''}`}>{money(view.M)}</strong>
              <p className="plan-hero-description">{view.period==='past'?'Dopo le spese registrate e gli obiettivi del mese.':'Per le spese non programmate, dopo gli obiettivi.'}</p>
              {view.M<0&&<p className="plan-negative">Mancano {money(-view.M)} al tuo piano.</p>}
              {view.pendingIncome>0&&<p className="plan-notice">Entrate attese {view.period==='past'?'non incassate':'ancora da incassare'}: <strong>{money(view.pendingIncome)}</strong>. Il margine dipende dal loro arrivo.</p>}
              {ui3 && <div className="liquid-plan-capacity" aria-hidden="true">
                <span style={{flex:Math.max(0,view.A)}}/>
                <span className="liquid-capacity-scheduled" style={{flex:Math.max(0,view.C)}}/>
                <span className="sunny-capacity-remaining" style={{flex:Math.max(0,view.M)}}/>
              </div>}
              <div className="plan-hero-stats">
                <div><span className="label-caps">Registrato</span><strong className="balance-num">{money(view.A)}</strong></div>
                <div><span className="label-caps">Programmato</span><strong className="balance-num">{money(view.C)}</strong></div>
                <div><span className="label-caps">Disponibile</span><strong className="balance-num">{money(view.M)}</strong></div>
              </div>
              {ui3 ? <details className="sunny-plan-calculation"><summary>Come si calcola</summary>
                <p>Capacità di spesa di {money(view.P)}, meno {money(view.A)} registrati e {money(view.C)} programmati.</p>
              </details> : <button className="plan-hero-detail" onClick={()=>setCalculation(true)}>Come è calcolato <span aria-hidden="true">›</span></button>}
              <p className="plan-caption plan-cash-note">Non è il saldo di oggi. <button onClick={()=>navigate('/wealth')}>Consulta Patrimonio</button></p>
              {view.period!=='past'&&(view.M<0||plan?.status!=='confirmed')&&<button className="plan-primary cta-gold-fill" onClick={()=>edit()}>{plan?.status==='confirmed'?'Rivedi piano':'Rivedi e conferma'}</button>}
            </>}
        </section>

      </div>
      <div className="plan-main">
        {view.decisions.length>0&&<section className="plan-card glass-card shadow-elev-1"><h2>Decisioni del mese</h2><ul className="plan-actions">{view.decisions.slice(0,allActions?undefined:2).map(d=><li key={d.id}><p>{d.text}{d.amount!==undefined&&<> · <strong>{money(d.amount)}</strong></>}</p>
          <button onClick={()=>d.category?setDetail(d.category):d.id==='forecast'?setForecastDetail(true):edit()}>{d.category?'Rivedi categoria':d.id==='income'?'Aggiorna entrate':'Rivedi piano'}</button></li>)}</ul>
          {view.decisions.length>2&&<button onClick={()=>setAllActions(!allActions)}>{allActions?'Mostra meno':`Altre decisioni (${view.decisions.length-2})`}</button>}</section>}
        <section className="plan-card glass-card shadow-elev-1"><div className="plan-section-heading"><h2>Budget per categoria</h2><div><button aria-pressed={!reviewOnly} onClick={()=>setReviewOnly(false)}>Tutte</button><button aria-pressed={reviewOnly} onClick={()=>setReviewOnly(true)}>Da rivedere</button></div></div>
          {view.period==='current'&&<p className="plan-caption">Il previsto è la spesa totale stimata a fine mese dal forecast: include già speso e programmato, non è un importo da aggiungere.</p>}
          {!rows.length&&<p>{reviewOnly?'Nessuna categoria da rivedere.':'Nessuna spesa o limite per questo mese. I limiti sono facoltativi.'}</p>}
          {ui3 ? <div className="sunny-category-list">{rows.slice(0, all ? undefined : 5).map(c => {
            const committed = c.spent + c.scheduled;
            const capped = c.limit !== null && c.limit > 0;
            const limit = c.limit || 1;
            const percent = capped ? Math.round(committed / limit * 100) : null;
            const ring = {
              '--registered': `${Math.min(100, Math.max(0, c.spent / limit * 100))}%`,
              '--committed': `${Math.min(100, Math.max(0, committed / limit * 100))}%`,
            } as CSSProperties;
            return <details className="sunny-category-row" key={c.id}>
              <summary><span aria-hidden="true">{c.icon}</span><span>
                <strong>{c.label}{c.archived ? ' · Archiviata' : ''}</strong>
                <span className={c.remaining !== null && c.remaining < 0 ? 'plan-negative' : undefined}>
                  {c.remaining === null ? 'Limite non impostato' : c.remaining < 0 ? `${money(-c.remaining)} oltre il limite` : `${money(c.remaining)} disponibili`}
                </span>
                <small>{money(committed)} impegnati{capped ? ` su ${money(c.limit)}` : ''}</small>
              </span><span className="sunny-ring-cell">{percent === null ? '—' : <>{percent}% <span className="sunny-category-ring" style={ring} aria-hidden="true"/></>}</span><span aria-hidden="true">⌄</span></summary>
              <div className="sunny-category-detail">
                <dl className="plan-arithmetic">{([['Limite', c.limit], ['Spese registrate', c.spent], ['Spese programmate', c.scheduled]] as const).map(([label, amount]) =>
                  <div key={label}><dt>{label}</dt><dd>{amount === null ? 'Non impostato' : money(amount)}</dd></div>)}</dl>
                {upcoming(view.upcoming.filter(t => t.category === c.id))}
                <CategoryForecast category={c} period={view.period}/>
                <div className="plan-button-row"><button type="button" onClick={() => edit('expenses', c.id)}>{capped ? 'Modifica limite' : 'Imposta limite'}</button>
                  <button type="button" onClick={() => setDetail(c.id)}>Movimenti e opzioni</button></div>
              </div>
            </details>;
          })}</div> : <ul className="plan-category-list">{rows.slice(0,all?undefined:5).map(c=><li key={c.id}><button onClick={()=>setDetail(c.id)}>
            <span className="plan-category-title"><span className="plan-category-icon" aria-hidden="true">{c.icon}</span><span>{c.label}{c.archived&&<small>Archiviata</small>}</span><strong className={c.remaining!==null&&c.remaining<0?'plan-negative':''}>{c.remaining===null?'Senza limite':<>{money(c.remaining)}<small>residui</small></>}</strong><span className="plan-chevron" aria-hidden="true">›</span></span>
            {c.limit!==null&&c.limit>0&&<span className={`plan-progress ${c.remaining!==null&&c.remaining<0?'is-over':''}`} aria-hidden="true"><span style={{width:`${Math.min(100,c.spent/c.limit*100)}%`}}/><span className="plan-progress-scheduled" style={{width:`${Math.min(Math.max(0,100-c.spent/c.limit*100),c.scheduled/c.limit*100)}%`}}/></span>}
            <small>Speso {money(c.spent)} · Programmato {money(c.scheduled)} · Limite {c.limit===null?'non impostato':money(c.limit)}</small>
            <CategoryForecast category={c} period={view.period}/>
            <span className={`plan-state plan-state-${c.state}`}>{states[c.state]}</span>
          </button>{ui3&&<button className="plan-category-edit" aria-label={`${c.limit===null?'Imposta':'Modifica'} limite ${c.label}`} onClick={()=>edit('expenses',c.id)}>{c.limit===null?'Imposta limite':'Modifica limite'}</button>}</li>)}</ul>}
          {ui3 && unallocated !== null && unallocated !== 0 && <p className="plan-caption">{unallocated > 0
            ? `${money(unallocated)} ancora da assegnare alle categorie.`
            : `I limiti superano la capacità del mese di ${money(-unallocated)}.`}</p>}
          {rows.length>5&&<button onClick={()=>setAll(!all)}>{all?'Mostra meno':'Mostra tutte'}</button>}
          <button onClick={()=>ui3?setPickLimit(true):edit('expenses')}>{ui3?'Imposta un limite':'Modifica limiti'}</button>
        </section>
        <section className="plan-card glass-card shadow-elev-1"><h2>{view.period==='past'?'Scadenze del mese':'Prossime scadenze'}</h2>
          {view.upcoming.length?upcoming(view.upcoming.slice(0,allDue?undefined:3)):<p>Nessuna spesa ancora programmata in questo mese.</p>}
          <p className="plan-caption">Già incluse nelle categorie e nel margine: non si sommano una seconda volta.</p>
          {view.upcoming.length>3&&<button onClick={()=>setAllDue(!allDue)}>{allDue?'Mostra meno':'Vedi tutte'}</button>}
          {view.period!=='past'&&p.onAddScheduled&&<><button onClick={()=>p.onAddScheduled?.(nextDate)}>Aggiungi spesa programmata</button><p className="plan-caption">Apri una spesa con data futura: solo Salva registrerà un movimento, non una simulazione.</p></>}
          {isFeatureEnabled('commitments',p.user)&&<button onClick={()=>navigate('/commitments')}>Impegni · costo mensile equivalente</button>}
        </section>
        <section className="plan-card glass-card shadow-elev-1"><h2>{view.period==='past'?'Consuntivo':'Stima di fine mese'}</h2>
          {view.period==='past'?<p>Spese registrate {money(view.A)} · capacità del piano {money(view.P)}</p>:view.forecast?
            <><p>Spese stimate a fine mese <strong>{formatCurrency(view.forecast.total)}</strong></p><p>Confronto con la capacità del piano: {money(view.forecastGap)}</p><button onClick={()=>setForecastDetail(true)}>Come stima Sunny</button></>:
            <p>{view.period==='future'?'Previsione non disponibile per i mesi futuri.':'Previsione ancora poco informativa: servono più mesi di spese registrate.'}</p>}
        </section>
        <section className="plan-card glass-card shadow-elev-1"><h2>Il tuo piano</h2><div className="plan-lines plan-goals">
          <button className="row-tap" onClick={()=>edit('income')}><span className="plan-goal-icon plan-income-icon" aria-hidden="true">↙</span><span>Entrate attese</span><strong>{view.reviewed?money(view.E):'Da rivedere'}</strong><span className="plan-chevron" aria-hidden="true">›</span></button>
          <button className="row-tap" onClick={()=>edit('goals')}><span className="plan-goal-icon" aria-hidden="true">◎</span><span>Risparmio da mantenere</span><strong>{plan?money(view.S):'Da impostare'}</strong><span className="plan-chevron" aria-hidden="true">›</span></button>
          <button className="row-tap" onClick={()=>edit('goals')}><span className="plan-goal-icon" aria-hidden="true">↗</span><span>{settings.enableInvestments?'Investimenti dai conti':'Obiettivi già impostati · investimenti'}</span><strong>{view.reviewed?money(view.It):'Da rivedere'}</strong><span className="plan-chevron" aria-hidden="true">›</span></button>
        </div><div className="plan-cushion"><span>Cuscinetto non allocato</span><strong className={view.U!==null&&view.U<0?'plan-negative':'balance-num'}>{money(view.U)}</strong></div>
          <details className="plan-explainer"><summary>Come funzionano gli obiettivi</summary><p>Il risparmio è la quota delle entrate da non spendere o investire, non denaro già accantonato.</p><p>Investimenti riservati: {money(view.Ir)}, il maggiore tra obiettivo e investimenti effettuati/programmati. TFR e apporti esterni esclusi.</p><p>Il cuscinetto è ciò che non hai assegnato ai limiti, distinto dal margine ancora disponibile nelle categorie.</p></details>
        </section>
        <section className="plan-card glass-card shadow-elev-1"><button aria-expanded={archive} onClick={()=>setArchive(!archive)}>Riepiloghi mensili · {recap.length}</button>
          {archive&&<div className="plan-lines">{recap.length?recap.map(r=><button key={r.ym} onClick={()=>navigate(`/recap/${r.ym}`)}>{r.label} <span>{formatCurrency(r.saved)}</span></button>):<p>Nessun riepilogo disponibile.</p>}</div>}
        </section>
        {isFeatureEnabled('ai_coach_chat',p.user)&&settings.aiEnabled&&settings.aiCoachWidgetEnabled&&<CoachEntryCard/>}
      </div>
    </div>
    {calculation&&<PlanDialog title="Come è calcolato" onClose={()=>setCalculation(false)}><PlanArithmetic view={view}/></PlanDialog>}
    {forecastDetail&&<PlanDialog title="Come stima Sunny" onClose={()=>setForecastDetail(false)}><p>Capacità di spesa del piano: {money(view.P)}</p><p>Registrato: {money(view.A)} · Programmato: {money(view.C)}</p><p>Spesa totale stimata: {view.forecast?formatCurrency(view.forecast.total):'Non disponibile'}. La stima combina le spese registrate, le scadenze e lo storico delle categorie. Usa i limiti impostati per il mese selezionato.</p><p>Differenza dalla capacità: {money(view.forecastGap)}. Non è una previsione del saldo di cassa o del risparmio.</p></PlanDialog>}
    {category&&<PlanDialog title={category.label} onClose={()=>setDetail(null)}><p>{states[category.state]}{category.archived?' · Archiviata':''}</p><dl className="plan-arithmetic">
      {([['Limite',category.limit],['Speso',category.spent],['Programmato',category.scheduled],['Residuo',category.remaining]] as const).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v===null?'Senza limite':money(v)}</dd></div>)}
      </dl><CategoryForecast category={category} period={view.period}/>
      {view.period==='current'&&category.forecast!==null&&<p className="plan-caption">Totale stimato dal forecast, già comprensivo di speso e programmato. Non modifica il limite o il margine disponibile.</p>}
      <h3>Movimenti e scadenze</h3>{upcoming([...view.realized.filter(t=>t.type==='expense'),...view.upcoming].filter(t=>t.category===category.id))}
      <div className="plan-button-row">{ui3&&<button onClick={()=>navigate(transactionRoute({cat:category.id,type:'expense'},new Date(Number(month.slice(0,4)),Number(month.slice(5))-1,1),new Date(Number(month.slice(0,4)),Number(month.slice(5)),0)))}>Movimenti e modifica</button>}<button onClick={()=>{setDetail(null);edit('expenses',category.id);}}>Modifica limite</button>
        {!category.archived&&<button onClick={()=>{setDetail(null);setTransfer(category);}}>Sposta budget</button>}</div></PlanDialog>}
    {transfer&&<PlanTransfer view={view} target={transfer} onClose={()=>setTransfer(null)} onApply={(limits)=>{
      setEditor({section:'expenses',category:transfer.id,initialPlan:{...(plan??initMonthlyBudget({month})),categoryBudgets:limits}});setTransfer(null);
    }}/>}
    {pickLimit&&<PlanDialog title="Scegli categoria" onClose={()=>setPickLimit(false)}><div className="plan-limit-picker">{settings.categories.filter(c=>c.kind==='expense'&&!c.archived).map(c=><button key={c.id} onClick={()=>{setPickLimit(false);edit('expenses',c.id);}}><span>{c.icon} {c.label}</span><span>{plan?.categoryBudgets[c.id]?'Modifica limite':'Imposta limite'} ›</span></button>)}</div></PlanDialog>}
    {editor&&<PlanEditor key={p.user.uid+month} uid={p.user.uid} month={month} plan={plan} previous={store.budgetHistory.find(b=>b.month===prevMonthKey(month))}
      categories={settings.categories} transactions={p.transactions} now={now} section={editor.section} focusCategory={editor.category} initialPlan={editor.initialPlan}
      onClose={()=>setEditor(null)} onSave={async(...args)=>{const next=await store.saveMonthlyBudget(...args);setSaved(true);return next;}}/>}
  </div>;
}
function CategoryForecast({category:c,period}:{category:PlanCategory;period:MonthlyPlanView['period']}) {
  if(period==='past')return null;
  if(c.forecast===null)return <span className="plan-category-forecast plan-caption">Stima non disponibile{period==='future'?' per questo mese':': storico insufficiente'}</span>;
  const over=c.limit===null?0:Math.max(0,c.forecast-c.limit);
  return <span className="plan-category-forecast"><span>Previsto a fine mese <strong>{money(c.forecast)}</strong></span>
    {over>0&&<span className="plan-forecast-over">{money(over)} oltre il limite</span>}</span>;
}
function PlanArithmetic({view:v}:{view:MonthlyPlanView}) {
  const items:[string,number|null][]=[['Entrate attese (E)',v.E],['− Risparmio (S)',v.S],['Obiettivo investimenti dai conti (It)',v.It],
    ['Investimenti effettuati (Ia)',v.Ia],['Investimenti programmati (Ic)',v.Ic],['− Riserva investimenti: max(It, Ia + Ic)',v.Ir],
    ['Capacità di spesa (P)',v.P],['− Spese registrate (A)',v.A],['− Spese programmate (C)',v.C],['Margine (M)',v.M],['Cuscinetto non allocato (U)',v.U]];
  return <><dl className="plan-arithmetic">{items.map(([k,n])=><div key={k}><dt>{k}</dt><dd>{money(n)}</dd></div>)}</dl><p>M = E − S − max(It, Ia + Ic) − A − C.</p><p>U = P − somma del maggiore tra limite e speso + programmato, per ogni categoria. Il cuscinetto esclude ciò che è già assegnato ai limiti; il margine no.</p></>;
}
function PlanTransfer({view,target,onClose,onApply}:{view:MonthlyPlanView;target:PlanCategory;onClose:()=>void;onApply:(v:Record<string,number>)=>void}) {
  const donors=view.categories.filter(c=>c.id!==target.id&&!c.archived&&(c.remaining??0)>0);
  const [from,setFrom]=useState(donors[0]?.id??''),[text,setText]=useState('');
  const amount=parsePlanAmount(text),donor=donors.find(c=>c.id===from);
  const limits=Object.fromEntries(view.categories.filter(c=>c.limit!==null).map(c=>[c.id,c.limit!/100]));
  const valid=amount!==null&&amount>0&&!!donor&&amount*100<=donor.remaining!;
  return <PlanDialog title="Sposta budget" onClose={onClose}><p>Sposta solo limiti: nessun denaro viene trasferito e il risparmio resta invariato.</p>
    <label>Da categoria<select value={from} onChange={e=>setFrom(e.target.value)}>{donors.map(c=><option key={c.id} value={c.id}>{c.label} · {money(c.remaining)} disponibili</option>)}</select></label>
    <p>A: {target.label}</p><label>Importo da spostare<input inputMode="decimal" value={text} onChange={e=>setText(e.target.value)}/></label>
    {!donors.length&&<p>Nessuna categoria ha margine dopo speso e programmato. Puoi modificare un limite manualmente per vedere il disavanzo risultante.</p>}
    {valid&&<p>Prima → dopo: {donor!.label} {money(donor!.limit)} → {money(donor!.limit!-amount!*100)}; {target.label} {money(target.limit??0)} → {money((target.limit??0)+amount!*100)}. Totale limiti invariato.</p>}
    <button disabled={!valid} onClick={()=>onApply(moveCategoryLimit(limits,from,target.id,amount!))}>Rivedi spostamento e salva</button></PlanDialog>;
}
