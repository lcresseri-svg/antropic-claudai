import { formatCurrency } from '../../utils';
import type { WrappedStoryId, YearWrapped } from './yearWrapped';

interface KeepsakeMetric {
  label: string;
  value: string;
}

interface Keepsake {
  year: number;
  metrics: KeepsakeMetric[];
  note: string;
}

const number = new Intl.NumberFormat('it-IT');
const monthName = new Intl.DateTimeFormat('it-IT', { month: 'long' });
const count = (value: number, label: string): KeepsakeMetric => ({
  label,
  value: number.format(value),
});

function featuredMetric(w: YearWrapped, featured?: WrappedStoryId | null): KeepsakeMetric {
  switch (featured) {
    case 'streak':
      if (w.savingStreak >= 2) return count(w.savingStreak, 'Mesi in positivo di fila');
      break;
    case 'frequentExpense':
      if (w.frequentExpense) return count(w.frequentExpense.count, 'Volte per la stessa voce');
      break;
    case 'topCategory':
      if (w.categories.length) return count(w.categories.length, 'Categorie di spesa');
      break;
    case 'macroAreas': {
      const areas = w.macroAreas.filter(area => area.id !== null).length;
      if (areas > 0) return count(areas, 'Macro aree di spesa');
      break;
    }
  }
  return count(w.months.filter(month => month.txCount > 0).length, 'Mesi con movimenti');
}

export function buildWrappedKeepsake(
  w: YearWrapped,
  { showAmounts = false, featured }: { showAmounts?: boolean; featured?: WrappedStoryId | null } = {},
): Keepsake {
  // Solo questi dati entrano nell’anteprima e nel file, anche con gli importi visibili.
  const metrics = [count(w.txCount, 'Movimenti'), featuredMetric(w, featured)];
  if (showAmounts) {
    metrics.push(
      { label: 'Uscite', value: formatCurrency(w.expenseTotal) },
      { label: 'Flusso netto', value: formatCurrency(w.saved) },
    );
  }
  const notes: string[] = [];
  if (w.monthsCovered === 1) notes.push('Gennaio');
  else if (w.monthsCovered < 12) notes.push(`Gennaio–${monthName.format(new Date(w.year, w.monthsCovered - 1, 1))}`);
  if (w.hasPlanned) notes.push('Include il programmato');
  return { year: w.year, metrics, note: notes.join(' · ') };
}

export function createKeepsakeImage(keepsake: Keepsake, poster: HTMLElement): File {
  const width = 540;
  const height = 675;
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D unavailable');
  context.scale(2, 2);

  const styles = getComputedStyle(poster);
  const ink = styles.getPropertyValue('--keepsake-ink').trim();
  const gold = styles.getPropertyValue('--keepsake-accent').trim();
  const muted = styles.getPropertyValue('--keepsake-muted').trim();
  const line = styles.getPropertyValue('--keepsake-line').trim();
  const paper = context.createLinearGradient(0, 0, width * 0.8, height);
  paper.addColorStop(0, styles.getPropertyValue('--keepsake-paper').trim());
  paper.addColorStop(1, styles.getPropertyValue('--keepsake-blend').trim());
  context.fillStyle = paper;
  context.fillRect(0, 0, width, height);

  context.lineWidth = 2;
  context.strokeStyle = styles.getPropertyValue('--keepsake-ring').trim();
  for (const radius of [222, 164, 106]) {
    context.beginPath();
    context.arc(484, 200, radius, 0, Math.PI * 2);
    context.stroke();
  }

  // Stessa geometria del marchio Arc che apre l’anteprima.
  context.lineWidth = 3.75;
  context.lineCap = 'round';
  context.strokeStyle = 'rgb(200, 160, 90)';
  context.beginPath();
  context.arc(57, 57, 12.75, Math.PI * 0.75, Math.PI * 2.25);
  context.stroke();

  const drawText = (text: string, x: number, y: number, size: number, weight: number, color: string, maxWidth: number) => {
    context.fillStyle = color;
    context.font = `${weight} ${size}px system-ui, sans-serif`;
    context.fillText(text, x, y, maxWidth);
  };

  const edge = 45;
  drawText('Sunny Wrapped', 83, 64, 21, 700, gold, 275);
  drawText('Il mio anno', edge, 187, 39, 650, ink, 440);
  drawText(String(keepsake.year), edge - 5, 301, 122, 800, ink, 450);

  const bottom = keepsake.note ? 584 : 616;
  const start = bottom - Math.ceil(keepsake.metrics.length / 2) * 109;
  for (const [index, metric] of keepsake.metrics.entries()) {
    const x = edge + (index % 2) * 236;
    const y = start + Math.floor(index / 2) * 109;
    context.fillStyle = line;
    context.fillRect(x, y, 214, 1);
    drawText(metric.value, x, y + 56, 38, 730, ink, 214);
    drawText(metric.label, x, y + 86, 20, 550, muted, 214);
  }
  if (keepsake.note) drawText(keepsake.note, edge, 622, 17, 550, muted, 450);

  // Sincrono per mantenere l’attivazione del clic richiesta da navigator.share().
  const encoded = canvas.toDataURL('image/png').split(',')[1];
  if (!encoded) throw new Error('PNG encoding failed');
  const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  return new File([bytes], `sunny-wrapped-${keepsake.year}.png`, { type: 'image/png' });
}

export function downloadKeepsakeImage(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
