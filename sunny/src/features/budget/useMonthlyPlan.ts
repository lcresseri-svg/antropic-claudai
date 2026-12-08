import { useEffect, useMemo, useState } from 'react';
import { CategoryDef, Transaction } from '../../types';
import { MonthlyBudget, monthKeyOf } from './monthlyBudget';
import { planTransactions, selectMonthlyPlan, monthOccurrences, localDay } from './monthlyPlanSelectors';
import { computeForecastV3 } from '../forecast/forecastEngineV3';
import { computeForecastV4 } from '../forecast/v4/forecastEngineV4';
export function usePlanCalendar() {
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{
    const refresh=()=>setNow(new Date());
    const timer=setInterval(refresh,30_000);
    window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  return now;
}
export function useMonthlyPlan(month:string,now:Date,plan:MonthlyBudget|null,transactions:Transaction[],categories:CategoryDef[],history:MonthlyBudget[], engine: 'v3' | 'v4' | 'off' = 'off') {
  return useMemo(()=>calculateMonthlyPlan(month,now,plan,transactions,categories,history,engine),[month,now,plan,transactions,categories,history,engine]);
}
export function calculateMonthlyPlan(month:string,now:Date,plan:MonthlyBudget|null,transactions:Transaction[],categories:CategoryDef[],history:MonthlyBudget[], engine: 'v3' | 'v4' | 'off' = 'off') {
    const clean=planTransactions(transactions,now);
    const catIds=new Set(clean.filter(t=>t.type==='expense').map(t=>t.category));
    const expenseCats=[...categories.filter(c=>c.kind==='expense'),
      ...[...catIds].filter(id=>!categories.some(c=>c.id===id)).map(id=>({id,label:`Categoria ${id}`,icon:'📁',color:'#888888',kind:'expense' as const}))];
    const pastMonths=new Set(clean.filter(t=>t.type==='expense'&&!t.recurring&&t.date.slice(0,7)<monthKeyOf(now)).map(t=>t.date.slice(0,7)));
    const forecastTransactions=[
      ...clean.filter(t=>!t.recurring&&!t.projected&&t.date<=localDay(now)),
      ...monthOccurrences(clean,month,now).scheduled,
    ];
    // Future-month support is not a property of changing "now". Only current
    // months with enough actual history expose this statistical forecast.
    const canForecast = month === monthKeyOf(now) && pastMonths.size >= 3;
    const input = {
      transactions: forecastTransactions, expenseCategories: expenseCats, now, categoryBudgets: plan?.categoryBudgets,
    };
    const v4 = canForecast && engine === 'v4' ? computeForecastV4({
      ...input, budgetHistory: history, currentMonthBudgetStatus: plan?.status,
    }) : null;
    const v3 = canForecast && engine === 'v3' ? computeForecastV3({
      ...input, monthlyIncome: 0, monthlyInvestments: 0,
    }) : null;
    const forecast = v4 ? {
      total: v4.totalForecast,
      byCategory: Object.fromEntries(Object.entries(v4.byCategory).map(([id, value]) => [id, value.totalForecast])),
    } : v3 ? {
      total: v3.projectedExpenses,
      byCategory: Object.fromEntries(v3.categories.map(category => [category.categoryId, category.projected])),
    } : null;
    return selectMonthlyPlan({ month, now, plan, transactions, categories, forecast });
}
