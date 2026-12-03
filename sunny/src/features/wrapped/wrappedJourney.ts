import type { WrappedStoryId, YearWrapped } from './yearWrapped';

interface WrappedJourney {
  steps: { id: WrappedStoryId; readingSeconds: number }[];
  featured: WrappedStoryId | null;
  headline: string;
  durationLabel: string;
}

// L'ordine segue le domande del racconto. I grafici e i confronti hanno più tempo di lettura.
const CHAPTER_READING_SECONDS = {
  cover: 13,
  expense: 14,
  macroAreas: 21,
  topCategory: 16,
  largest: 16,
  frequentExpense: 17,
  income: 19,
  count: 13,
  peakMonth: 19,
  savingsRate: 16,
  streak: 15,
  invested: 18,
  netWorth: 19,
  vsPrev: 20,
} satisfies Record<WrappedStoryId, number>;
const CHAPTER_ORDER = Object.keys(CHAPTER_READING_SECONDS) as WrappedStoryId[];
const FALLBACK_HEADLINE = 'Il tuo anno, attraverso i numeri';
const percent = new Intl.NumberFormat('it-IT', { style: 'percent' });
const number = new Intl.NumberFormat('it-IT');

interface Highlight {
  id: WrappedStoryId;
  score: number;
  headline: string;
}

function pickHighlight(w: YearWrapped, eligible: Set<WrappedStoryId>): Highlight | undefined {
  const candidates: Highlight[] = [];

  // Abitudini e confronto degli incassi usano movimenti già avvenuti. Per gli
  // incassi il modello verifica anche le date e i mesi registrati in entrambi gli anni.
  const frequent = w.frequentExpense;
  if (frequent && (frequent.months >= 2 || frequent.count >= 5)) {
    candidates.push({ id: 'frequentExpense', score: 56 + 2 * frequent.months + Math.min(frequent.count, 20),
      headline: `«${frequent.description}» è tornata ${number.format(frequent.count)} volte` });
  }
  const income = w.incomeComparison;
  if (income && Math.abs(income.deltaPct) >= 0.15 && Math.abs(income.delta) >= 50) {
    candidates.push({ id: 'income', score: 62 + Math.min(20, Math.abs(income.deltaPct) * 30),
      headline: `Entrate incassate in ${income.delta > 0 ? 'crescita' : 'calo'} del ${percent.format(Math.abs(income.deltaPct))}` });
  }

  // I totali del modello includono il programmato. Restano nel racconto, dove
  // hanno il loro contesto. In apertura usiamo solo dati già avvenuti.
  if (!w.hasPlanned) {
    if (w.savingStreak >= 3) {
      candidates.push({ id: 'streak', score: 50 + 4 * w.savingStreak,
        headline: `${w.savingStreak} mesi di fila con un flusso netto positivo` });
    }

    const topArea = w.macroAreas[0];
    const topCategory = w.categories[0];
    if (w.realizedCount >= 4 && w.macroAreas.length >= 2 && topArea.id !== null && topArea.categoryCount >= 2 && topArea.share >= 0.55) {
      candidates.push({ id: 'macroAreas', score: 50 + 30 * topArea.share,
        headline: `${topArea.label} vale il ${percent.format(topArea.share)} delle uscite` });
    }
    if (w.realizedCount >= 4 && w.categories.length >= 2 && topCategory.share >= 0.55) {
      candidates.push({ id: 'topCategory', score: 46 + 30 * topCategory.share,
        headline: `${topCategory.label} vale il ${percent.format(topCategory.share)} delle uscite` });
    }

    if (w.savingsRate !== null && w.savingsRate >= 0.25 && w.savingsRate <= 1
      && w.months.filter(m => m.income > 0).length >= 3) {
      candidates.push({ id: 'savingsRate', score: 44 + 24 * w.savingsRate,
        headline: `Il tuo flusso netto vale il ${percent.format(w.savingsRate)} delle entrate` });
    }
    if (w.investedMonths >= 3) {
      candidates.push({ id: 'invested', score: 52 + 2.7 * w.investedMonths,
        headline: `Hai investito in ${w.investedMonths} mesi` });
    }

    const netWorthChange = w.netWorthDeltaPct ?? 0;
    if (w.netWorthSeries.length >= 3 && Math.abs(netWorthChange) >= 0.1 && Math.abs(w.netWorthDelta ?? 0) >= 50) {
      candidates.push({ id: 'netWorth', score: 56 + Math.min(20, Math.abs(netWorthChange) * 32),
        headline: `Patrimonio netto in ${netWorthChange > 0 ? 'crescita' : 'calo'} del ${percent.format(Math.abs(netWorthChange))}` });
    }
  }

  // A parità di forza, una fonte più diretta precede gli aggregati.
  return candidates.filter(candidate => eligible.has(candidate.id)).sort((a, b) => b.score - a.score)[0];
}

export function buildWrappedJourney(w: YearWrapped, enableInvestments: boolean): WrappedJourney {
  if (w.txCount === 0) return { steps: [], featured: null, headline: FALLBACK_HEADLINE, durationLabel: '' };

  const eligible = new Set(w.stories);
  eligible.add('count');
  if (!enableInvestments) eligible.delete('invested');

  const highlight = pickHighlight(w, eligible);
  const featured = highlight?.id ?? null;
  const order = CHAPTER_ORDER.filter(id => eligible.has(id) && id !== featured);
  if (featured) order.splice(1, 0, featured);
  const steps = order.map(id => ({ id, readingSeconds: CHAPTER_READING_SECONDS[id] }));

  const totalSeconds = steps.reduce((total, step) => total + step.readingSeconds, 0);
  const roundTo = totalSeconds < 60 ? 10 : 30;
  const estimatedSeconds = Math.round(totalSeconds / roundTo) * roundTo;
  const minutes = Math.floor(estimatedSeconds / 60);
  const seconds = estimatedSeconds % 60;
  const duration = [minutes > 0 ? `${minutes} min` : '', seconds > 0 ? `${seconds} s` : ''].filter(Boolean).join(' ');
  return { steps, featured, headline: highlight?.headline ?? FALLBACK_HEADLINE, durationLabel: `circa ${duration} di lettura` };
}
