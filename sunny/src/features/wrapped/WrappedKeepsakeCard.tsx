import { useId, useRef, useState } from 'react';
import { ArcLogo } from '../../shared/components/ArcLogo';
import { buildWrappedKeepsake, createKeepsakeImage, downloadKeepsakeImage } from './wrappedKeepsake';
import type { WrappedStoryId, YearWrapped } from './yearWrapped';
import './wrappedKeepsake.css';

interface Props {
  w: YearWrapped;
  featured?: WrappedStoryId | null;
}

export function WrappedKeepsakeCard({ w, featured }: Props) {
  const titleId = useId();
  const [showAmounts, setShowAmounts] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const poster = useRef<HTMLElement>(null);
  const data = buildWrappedKeepsake(w, { showAmounts, featured });

  async function exportImage(share: boolean) {
    if (!poster.current || busy) return;
    setBusy(true);
    setStatus('');
    try {
      const file = createKeepsakeImage(data, poster.current);
      if (share) {
        const shareData = { files: [file] };
        try {
          if (navigator.share && navigator.canShare?.(shareData)) {
            await navigator.share(shareData);
            return;
          }
        } catch (error) {
          if (error instanceof DOMException && error.name === 'AbortError') return;
        }
      }
      downloadKeepsakeImage(file);
      setStatus(share ? 'Download avviato. Puoi condividere l’immagine dal tuo dispositivo.' : 'Download avviato.');
    } catch {
      setStatus('Impossibile creare l’immagine su questo dispositivo.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="wrapped-keepsake" aria-labelledby={titleId}>
      <h2 id={titleId} className="wrapped-keepsake-heading">La mia scheda Wrapped</h2>
      <figure
        ref={poster}
        className="wrapped-keepsake-poster"
        data-note={data.note ? '' : undefined}
        aria-label="Anteprima dell’immagine"
      >
        <div className="wrapped-keepsake-rings" aria-hidden="true"><span /><span /></div>
        <div className="wrapped-keepsake-brand">
          <ArcLogo size={24} />
          <span>Sunny Wrapped</span>
        </div>
        <p className="wrapped-keepsake-title">Il mio anno <strong>{data.year}</strong></p>
        <dl className="wrapped-keepsake-metrics">
          {data.metrics.map(metric => (
            <div key={metric.label}>
              <dt>{metric.label}</dt>
              <dd data-compact={metric.value.length > 10 ? '' : undefined}>{metric.value}</dd>
            </div>
          ))}
        </dl>
        {data.note && <figcaption className="wrapped-keepsake-note">{data.note}</figcaption>}
      </figure>

      <label className="wrapped-keepsake-switch">
        <input
          type="checkbox"
          checked={showAmounts}
          disabled={busy}
          onChange={event => {
            setShowAmounts(event.currentTarget.checked);
            setStatus('');
          }}
        />
        Includi gli importi nell’immagine
      </label>
      <div className="wrapped-keepsake-actions">
        <button type="button" className="cta-gold-fill" aria-disabled={busy} onClick={() => exportImage(false)}>
          Salva immagine
        </button>
        <button type="button" className="wrapped-keepsake-share" aria-disabled={busy} onClick={() => exportImage(true)}>
          Condividi
        </button>
      </div>
      <p className="wrapped-keepsake-status" role="status">{status}</p>
    </section>
  );
}
