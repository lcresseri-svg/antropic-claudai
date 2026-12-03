import type { WrappedStoryId, YearWrapped } from './yearWrapped';

export interface WrappedQuizQuestion {
  question: string;
  choices: string[];
  correct: string;
  context?: string;
}

const number = new Intl.NumberFormat('it-IT');

function makeQuestion(
  question: string, correct: string, alternatives: string[], slot: number, context?: string,
): WrappedQuizQuestion | null {
  const choices = alternatives.slice(0, 2);
  if (choices.length < 2) return null;
  // La posizione resta stabile durante la lettura, ma cambia fra domande e anni.
  choices.splice(slot % 3, 0, correct);
  return { question, choices, correct, context };
}

export function buildWrappedQuiz(id: WrappedStoryId, w: YearWrapped): WrappedQuizQuestion | null {
  const seed = w.year + w.realizedCount;
  const planned = w.hasPlanned ? 'Il totale comprende le uscite in programma.' : undefined;

  if (id === 'topCategory') {
    const [top, next] = w.categories;
    if (!top || !next || top.total <= next.total) return null;
    const normalize = (label: string) => label.trim().toLocaleLowerCase('it-IT');
    const correct = top.label.trim();
    const labels = new Set([normalize(correct)]);
    const alternatives: string[] = [];
    if (!correct) return null;
    for (const category of w.categories.slice(1)) {
      const label = normalize(category.label);
      if (!label || labels.has(label)) continue;
      alternatives.push(category.label.trim());
      labels.add(label);
      if (alternatives.length === 2) break;
    }
    return makeQuestion('Dove hai speso di più?', correct, alternatives, seed + 1, planned);
  }

  if (id === 'peakMonth') {
    const [peak, ...otherMonths] = w.months.filter(month => month.expense > 0).sort((a, b) => b.expense - a.expense);
    if (!peak || peak.expense === otherMonths[0]?.expense) return null;
    return makeQuestion('Qual è stato il mese più caro?', peak.label, otherMonths.map(month => month.label), seed + 2, planned);
  }

  const frequent = w.frequentExpense;
  if (id === 'frequentExpense' && frequent && frequent.count >= 3) {
    const step = Math.max(1, Math.round(frequent.count / 5));
    const label = (n: number) => `${number.format(n)} volte`;
    return makeQuestion(`Quante volte è tornata «${frequent.description}»?`, label(frequent.count),
      [label(frequent.count - step), label(frequent.count + step)], seed, 'Solo spese già avvenute.');
  }
  return null;
}
