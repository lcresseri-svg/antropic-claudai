import { investSign, ownShare, type AccountDef, type CategoryDef, type MacroCategoryDef, type Transaction } from '../../types';
import { isPending } from '../../shared/recurrence';
import { buildWrappedCategories, type YearWrapped } from './yearWrapped';
import { buildWrappedMacroAreas, rankWrappedFrequentExpenses } from './wrappedSpendingStories';

export interface WrappedMovement {
  id: string;
  date: string;
  label: string;
  categoryId: string;
  category: string;
  account: string;
  amount: number;
}

const round = (amount: number) => Math.round(amount * 100) / 100;
const total = (rows: WrappedMovement[]) => round(rows.reduce((sum, row) => sum + row.amount, 0));
const byDate = (a: WrappedMovement, b: WrappedMovement) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id);
const byAmount = (a: WrappedMovement, b: WrappedMovement) => b.amount - a.amount || byDate(a, b);

export function buildWrappedEditorial(
  wrapped: YearWrapped,
  transactions: Transaction[],
  todayISO: string,
  getCat: (id: string) => CategoryDef,
  getAcc: (id: string) => AccountDef,
  macroCategories: MacroCategoryDef[],
  enableInvestments: boolean,
) {
  const start = `${wrapped.year}-01-01`;
  const actual = transactions.filter(row => row.date >= start && row.date <= wrapped.periodEndISO
    && !row.projected && !isPending(row, todayISO));
  function movement(row: Transaction, amount: number): WrappedMovement {
    const category = getCat(row.category);
    return {
      id: row.id, date: row.date, label: row.description?.trim() || category.label,
      categoryId: row.category, category: category.label,
      account: row.account ? getAcc(row.account).label : '', amount: round(amount),
    };
  }
  const expenses = actual.filter(row => row.type === 'expense' && ownShare(row) > 0);
  const expenseRows = expenses.map(row => movement(row, ownShare(row))).sort(byDate);
  const expenseRanking = [...expenseRows].sort(byAmount);
  const expenseTotal = total(expenseRows);
  const categories = buildWrappedCategories(expenses, getCat, expenseTotal);
  const macroAreas = buildWrappedMacroAreas(categories, getCat, macroCategories);
  const incomeRows = actual.filter(row => row.type === 'income').map(row => movement(row, row.amount));
  const incomeSources = new Map<string, { label: string; amount: number }>();
  for (const row of incomeRows) {
    const group = incomeSources.get(row.categoryId) ?? { label: row.category, amount: 0 };
    group.amount += row.amount;
    incomeSources.set(row.categoryId, group);
  }
  const recurring = rankWrappedFrequentExpenses(expenses, getCat, 2);
  const investmentRows = enableInvestments
    ? actual.filter(row => row.type === 'investment').map(row => movement(row, investSign(row) * row.amount)) : [];
  const months = wrapped.closedMonths.map(month => {
    const deposits = investmentRows.filter(row => row.date.startsWith(month.key) && row.amount > 0);
    const withdrawals = investmentRows.filter(row => row.date.startsWith(month.key) && row.amount < 0);
    return {
      ...month,
      incomeRows: incomeRows.filter(row => row.date.startsWith(month.key)).sort(byAmount),
      largestExpense: expenseRanking.find(row => row.date.startsWith(month.key)),
      deposits: total(deposits), withdrawals: Math.abs(total(withdrawals)),
    };
  });
  return {
    expenseTotal, expenses: expenseRows, expenseRanking: expenseRanking.slice(0, 5), recurring: recurring.slice(0, 5),
    categories, macroAreas, months,
    incomeTotal: total(incomeRows),
    incomeSources: [...incomeSources.values()].sort((a, b) => b.amount - a.amount),
    incomeRanking: months.filter(month => month.income > 0).sort((a, b) => b.income - a.income || a.month - b.month).slice(0, 5),
    investment: investmentRows.length ? {
      net: total(investmentRows),
      deposits: total(investmentRows.filter(row => row.amount > 0)),
      withdrawals: Math.abs(total(investmentRows.filter(row => row.amount < 0))),
      activeMonths: new Set(investmentRows.filter(row => row.amount > 0).map(row => row.date.slice(0, 7))).size,
    } : null,
  };
}

export type WrappedEditorialData = ReturnType<typeof buildWrappedEditorial>;
export type WrappedEditorialMonth = WrappedEditorialData['months'][number];
