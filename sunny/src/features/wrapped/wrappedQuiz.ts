import { formatCurrency } from '../../utils';
import type { WrappedStoryId, YearWrapped } from './yearWrapped';

export interface WrappedQuizQuestion {
  question: string;
  choices: string[];
  correct: string;
  context?: string;
}

export const WRAPPED_CHAPTER_OPENINGS = {
  expense: { narration: 'Partiamo da tutto quello che ha fatto «bip».', question: 'Quanto hai speso in tutto?' },
  macroAreas: { narration: 'Visti da lontano, gli scontrini formano una mappa.', question: 'Dove si sono concentrate le tue uscite?' },
  topCategory: { narration: 'Ogni portafoglio ha le sue preferenze.', question: 'Quali categorie hanno pesato di più?' },
  largest: { narration: 'C’è un movimento che ha preso più spazio degli altri.', question: 'Quanto vale la tua spesa più grande?' },
  frequentExpense: { narration: 'Alcune spese meritano la sigla di una serie TV.', question: 'Quale spesa è tornata più spesso?' },
  income: { narration: 'Per fortuna il conto sa fare anche il rumore opposto.', question: 'Quanto hai incassato?' },
  count: { narration: 'Tra un accredito e uno scontrino, il conto ha tenuto il diario.', question: 'Quanti movimenti ci sono nel tuo anno?' },
  peakMonth: { narration: 'Il calendario passa in fretta. Gli scontrini restano.', question: 'Che ritmo hanno avuto le spese, mese per mese?' },
  savingsRate: { narration: 'È il momento di vedere come si sono bilanciate entrate e uscite.', question: 'Circa quanto flusso netto ogni 100 € di entrate?' },
  streak: { narration: 'Un mese in positivo fa piacere. Una serie intera si fa notare.', question: 'Quanti mesi di fila in positivo?' },
  invested: { narration: 'Certi movimenti hanno un orizzonte più lungo.', question: 'Quanto hai investito nel periodo?' },
  netWorth: { narration: 'Qui conta la foto d’insieme, da inizio a fine periodo.', question: 'In che direzione è andato il tuo patrimonio?' },
  vsPrev: { narration: 'Prima dei titoli di coda, un passo indietro.', question: 'Com’è andata rispetto all’anno scorso?' },
} satisfies Record<Exclude<WrappedStoryId, 'cover'>, { narration: string; question: string }>;

const number = new Intl.NumberFormat('it-IT');
const euros = (value: number) => `${number.format(value)} €`;
const months = (value: number) => `${number.format(value)} ${value === 1 ? 'mese' : 'mesi'}`;

function rankedChoices(entries: { label: string; total: number }[]): string[] {
  const [first, second] = entries;
  if (!first || !second || first.total <= second.total) return [];
  const labels = new Map<string, string>();
  for (const entry of entries) {
    const label = entry.label.trim();
    const key = label.toLocaleLowerCase('it-IT');
    if (key && !labels.has(key)) labels.set(key, label);
  }
  return first.label.trim() ? [...labels.values()] : [];
}

function comparisonChoices(value: number): string[] {
  return [
    value > 0 ? 'In aumento' : value < 0 ? 'In diminuzione' : 'Stabile',
    'In aumento', 'In diminuzione', 'Stabile',
  ];
}

export function buildWrappedQuiz(id: Exclude<WrappedStoryId, 'cover'>, w: YearWrapped): WrappedQuizQuestion | null {
  const seed = w.year + w.realizedCount + w.stories.indexOf(id);
  const opening = WRAPPED_CHAPTER_OPENINGS[id];
  const planned = w.hasPlanned ? 'Il calcolo include il programmato.' : undefined;
  const closed = 'Solo mesi conclusi.';

  function quiz([correct, ...alternatives]: string[], question = opening.question, context = planned): WrappedQuizQuestion | null {
    if (!correct) return null;
    const choices = [...new Set(alternatives)].filter(choice => choice !== correct).slice(0, 2);
    if (!choices.length) return null;
    // La posizione resta stabile durante la lettura, ma cambia fra domande e anni.
    choices.splice(seed % (choices.length + 1), 0, correct);
    return { question, choices, correct, context };
  }

  function amounts(value: number, question = opening.question, context = planned) {
    const step = Math.max(0.01, Math.round(value * 20) / 100);
    return quiz([value, value - step, value + step].map(amount => formatCurrency(amount)), question, context);
  }

  switch (id) {
    case 'expense':
      return amounts(w.expenseTotal);
    case 'macroAreas':
      return quiz(rankedChoices(w.macroAreas), 'Quale macrocategoria pesa di più?');
    case 'topCategory':
      return quiz(rankedChoices(w.categories), 'Dove hai speso di più?',
        w.hasPlanned ? 'Il totale comprende le uscite in programma.' : undefined);
    case 'peakMonth': {
      const [peak, ...otherMonths] = w.closedMonths.filter(month => month.expense > 0).sort((a, b) => b.expense - a.expense);
      if (!peak || peak.expense === otherMonths[0]?.expense) return null;
      return quiz([peak.label, ...otherMonths.map(month => month.label)], 'Qual è stato il mese più caro?', closed);
    }
    case 'largest':
      return w.largest && amounts(w.largest.amount);
    case 'frequentExpense': {
      const frequent = w.frequentExpense;
      if (!frequent || frequent.count < 3) return null;
      const step = Math.max(1, Math.round(frequent.count / 5));
      return quiz([frequent.count, frequent.count - step, frequent.count + step].map(n => `${number.format(n)} volte`),
        `Quante volte è tornata «${frequent.description}»?`, 'Solo spese già avvenute.');
    }
    case 'income':
      return w.incomeReceivedTotal > 0
        ? amounts(w.incomeReceivedTotal, opening.question, 'Solo entrate già incassate.')
        : amounts(w.incomePlannedTotal, 'Quanto hai in programma di incassare?');
    case 'count': {
      const step = Math.max(1, Math.round(w.txCount / 5));
      return quiz([w.txCount, Math.max(0, w.txCount - step), w.txCount + step].map(n => number.format(n)));
    }
    case 'savingsRate': {
      if (w.savingsRate === null) return null;
      const kept = Math.round(w.savingsRate * 100);
      const step = Math.max(5, Math.round(Math.abs(kept) / 5));
      return quiz([kept, kept - step, kept + step].map(euros));
    }
    case 'streak':
    case 'invested': {
      const value = id === 'streak' ? w.savingStreak : w.investedMonths;
      const alternatives = [value - 1, value + 1, value - 2, value + 2].filter(n => n >= 0 && n <= w.closedMonths.length);
      return quiz([value, ...alternatives].map(months), id === 'streak'
        ? opening.question : 'In quanti mesi hai versato più di quanto hai ritirato?', closed);
    }
    case 'netWorth':
      return w.netWorthDelta === null ? null : quiz(comparisonChoices(w.netWorthDelta));
    case 'vsPrev': {
      const change = w.vsPrevYear?.expensePct;
      return change == null ? null : quiz(comparisonChoices(change), 'Hai speso più o meno dell’anno scorso?',
        'Gli stessi mesi conclusi dei due anni.');
    }
  }
}
