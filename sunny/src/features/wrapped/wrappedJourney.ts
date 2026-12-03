import type { WrappedStoryId, YearWrapped } from './yearWrapped';

interface WrappedJourney {
  steps: WrappedStoryId[];
  featured: WrappedStoryId | null;
}

const CHAPTER_ORDER: readonly WrappedStoryId[] = [
  'cover', 'expense', 'macroAreas', 'topCategory', 'largest', 'frequentExpense',
  'income', 'count', 'peakMonth', 'savingsRate', 'streak', 'invested', 'netWorth', 'vsPrev',
];

interface Highlight {
  id: WrappedStoryId;
  score: number;
}

function pickHighlight(w: YearWrapped, eligible: Set<WrappedStoryId>): Highlight | undefined {
  const candidates: Highlight[] = [];

  // Abitudini e confronto degli incassi usano movimenti già avvenuti. Per gli
  // incassi il modello verifica anche le date e i mesi registrati in entrambi gli anni.
  const frequent = w.frequentExpense;
  if (frequent && (frequent.months >= 2 || frequent.count >= 5)) {
    candidates.push({ id: 'frequentExpense', score: 56 + 2 * frequent.months + Math.min(frequent.count, 20) });
  }
  const income = w.incomeComparison;
  if (income && Math.abs(income.deltaPct) >= 0.15 && Math.abs(income.delta) >= 50) {
    candidates.push({ id: 'income', score: 62 + Math.min(20, Math.abs(income.deltaPct) * 30) });
  }

  // I totali del modello includono il programmato. Restano nel racconto, dove
  // hanno il loro contesto. In apertura usiamo solo dati già avvenuti.
  if (!w.hasPlanned) {
    if (w.savingStreak >= 3) {
      candidates.push({ id: 'streak', score: 50 + 4 * w.savingStreak });
    }

    const topArea = w.macroAreas[0];
    const topCategory = w.categories[0];
    if (w.realizedCount >= 4 && w.macroAreas.length >= 2 && topArea.id !== null && topArea.categoryCount >= 2 && topArea.share >= 0.55) {
      candidates.push({ id: 'macroAreas', score: 50 + 30 * topArea.share });
    }
    if (w.realizedCount >= 4 && w.categories.length >= 2 && topCategory.share >= 0.55) {
      candidates.push({ id: 'topCategory', score: 46 + 30 * topCategory.share });
    }

    if (w.savingsRate !== null && w.savingsRate >= 0.25 && w.savingsRate <= 1
      && w.months.filter(m => m.income > 0).length >= 3) {
      candidates.push({ id: 'savingsRate', score: 44 + 24 * w.savingsRate });
    }
    if (w.investedMonths >= 3) {
      candidates.push({ id: 'invested', score: 52 + 2.7 * w.investedMonths });
    }

    const netWorthChange = w.netWorthDeltaPct ?? 0;
    if (w.netWorthSeries.length >= 3 && Math.abs(netWorthChange) >= 0.1 && Math.abs(w.netWorthDelta ?? 0) >= 50) {
      candidates.push({ id: 'netWorth', score: 56 + Math.min(20, Math.abs(netWorthChange) * 32) });
    }
  }

  // A parità di forza, una fonte più diretta precede gli aggregati.
  return candidates.filter(candidate => eligible.has(candidate.id)).sort((a, b) => b.score - a.score)[0];
}

export function buildWrappedJourney(w: YearWrapped, enableInvestments: boolean): WrappedJourney {
  if (w.txCount === 0) return { steps: [], featured: null };

  const eligible = new Set(w.stories);
  eligible.add('count');
  if (!enableInvestments) eligible.delete('invested');

  const highlight = pickHighlight(w, eligible);
  const featured = highlight?.id ?? null;
  const order = CHAPTER_ORDER.filter(id => eligible.has(id) && id !== featured);
  if (featured) order.splice(1, 0, featured);
  return { steps: order, featured };
}
