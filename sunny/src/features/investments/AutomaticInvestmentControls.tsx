import { InvestmentDepositSheet } from "./InvestmentDepositSheet";
import { createPortal } from "react-dom";
import { useState, useEffect, useRef } from "react";
import { useSettings } from "../../shared/providers/settings";
import { useInvestmentEvents } from "./useInvestmentAutomation";
import { CategoryDef } from "../../types";
import { formatCurrency } from "../../utils";
import { SheetShell } from "./SheetShell";
import type {
  Opening,
  OpeningComponent,
  Instrument,
  InvestmentEvent,
  Position,
  Valuation,
  Quote,
  LedgerState,
} from "../../../../functions/src/domain/investmentLedger";
const today = () => new Date().toISOString().slice(0, 10);
const num = (s: string) => s.replace(",", ".");
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Operazione non riuscita.";
const button =
  "min-h-[44px] px-3 py-2 text-sm text-primary border-b border-divider text-left disabled:opacity-40";
function Input({
  label,
  value,
  onChange,
  type = "text",
  inputMode,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  type?: string;
  inputMode?: "decimal" | "text";
  placeholder?: string;
}) {
  return (
    <label className="block text-sm text-secondary space-y-1">
      {label}
      <input
        type={type}
        inputMode={inputMode}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="block w-full min-w-0 p-3 text-base bg-elevated rounded-xl text-primary"
      />
    </label>
  );
}
function Choice({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (s: string) => void;
  options: [string, string][];
}) {
  return (
    <label className="block text-sm text-secondary">
      {label}
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="block w-full p-3 text-base bg-elevated rounded-xl text-primary"
      >
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
export function AutomationSettings() {
  const { investmentAutomation: a } = useSettings();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  if (!a?.allowed) return null;
  const save = async (enabled: boolean, pensionDay: number) => {
    setBusy(true);
    setError("");
    try {
      await a.call({
        action: "config",
        enabled,
        pensionDay,
        expectedRevision: a.config.revision,
      });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="py-4 border-t border-divider space-y-3"
      aria-label="Valorizzazione automatica"
    >
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-primary">
            Valorizzazione automatica
          </h3>
          <p className="text-sm text-secondary">
            Anteprima admin ·{" "}
            {a.config.enabled ? "Attiva" : "Sincronizzazione in pausa"}
          </p>
        </div>
        <button
          aria-label="Valorizzazione automatica"
          type="button"
          role="switch"
          aria-checked={a.config.enabled}
          className="ui-toggle flex-none"
          disabled={busy || !a.loaded}
          onClick={() => void save(!a.config.enabled, a.config.pensionDay)}
        >
          <span
            className={`absolute top-0.5 w-[21px] h-[21px] rounded-full transition-all ${a.config.enabled ? "left-[19px] bg-[color:var(--accent-on)]" : "left-0.5 bg-secondary"}`}
          />
        </button>
      </div>
      <label className="flex items-center justify-between gap-3 text-sm text-primary">
        Giorno mensile fondi pensione
        <select
          aria-label="Giorno mensile fondi pensione"
          value={a.config.pensionDay}
          disabled={busy || !a.loaded}
          onChange={(e) => void save(a.config.enabled, Number(e.target.value))}
          className="bg-elevated p-3 rounded-xl text-base"
        >
          {Array.from({ length: 31 }, (_, i) => (
            <option key={i + 1}>{i + 1}</option>
          ))}
        </select>
      </label>
      <p className="text-sm text-secondary">
        Nei mesi più corti usiamo l’ultimo giorno. Se il valore quota non è
        ancora pubblicato, riproviamo. Collega ogni posizione dal suo dettaglio.
      </p>
      {Object.values(a.positions).map((p) => (
        <div
          key={p.categoryId}
          className="border-t border-divider pt-2 text-sm"
        >
          <span>{p.opening.components.map((c) => c.name).join(" · ")}</span>
          <p className="text-secondary">
            Ultimo valore:{" "}
            {formatCurrency(
              Number(p.manualValue?.valueEUR ?? p.valuation.valueEUR),
            )}{" "}
            · {p.manualValue?.date ?? p.valuation.asOf.slice(0, 10)}
          </p>
          <button
            disabled={busy}
            className={button}
            onClick={async () => {
              setBusy(true);
              try {
                await a.call({ action: "refresh", categoryId: p.categoryId });
              } catch (e) {
                setError(message(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Aggiorna ora
          </button>
        </div>
      ))}
      {(error || a.error) && (
        <p role="alert" className="text-sm text-red-500">
          {error || a.error}
        </p>
      )}
    </section>
  );
}
const newComponent = (): OpeningComponent => ({
  id: crypto.randomUUID(),
  name: "",
  instrument: {
    provider: "sheets",
    symbol: "BIT:",
    assetClass: "equity",
    currency: "EUR",
    exchange: "BIT",
  },
  units: "",
  costEUR: null,
});
export function AutomaticInvestmentControls({
  category,
}: {
  category: CategoryDef;
}) {
  const { investmentAutomation: a } = useSettings();
  const [view, setView] = useState<
    | "connect"
    | "realign"
    | "buy"
    | "sell"
    | "assign"
    | "cost"
    | "manualValue"
    | "history"
    | "allocation"
    | null
  >(null);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [resumePreview, setResumePreview] = useState(false);
  const [quoteReview, setQuoteReview] = useState(false);
  const p = a?.positions[category.id];
  if (!a?.allowed) return null;
  const act = async (data: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      await a.call({
        ...data,
        categoryId: category.id,
        expectedRevision: p?.revision,
      });
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="border-y border-divider py-3 space-y-2"
      aria-label="Gestione quotazioni"
    >
      <div className="flex items-center justify-between text-sm">
        <span className="font-semibold text-primary">
          {p
            ? `${p.mode === "automatic" ? "Automatico" : "Manuale"}${!a.config.enabled ? " · In pausa" : ""}`
            : "Manuale"}
        </span>
        {p && (
          <button
            disabled={busy}
            className={button}
            onClick={() =>
              p.mode === "manual" && p.manualValue
                ? setResumePreview(true)
                : void act({
                    action: "mode",
                    mode: p.mode === "automatic" ? "manual" : "automatic",
                  })
            }
          >
            {p.mode === "automatic" ? "Passa a manuale" : "Riprendi automatico"}
          </button>
        )}
      </div>
      {resumePreview && p && (
        <div className="border-b border-divider py-3 text-sm space-y-2">
          <p>
            Valore dichiarato{" "}
            {formatCurrency(Number(p.manualValue?.valueEUR ?? 0))} → valore
            calcolato {formatCurrency(Number(p.valuation.valueEUR))}, fonte del{" "}
            {p.valuation.asOf.slice(0, 10)}.
          </p>
          <button
            className={button}
            disabled={busy}
            onClick={async () => {
              await act({
                action: "mode",
                mode: "automatic",
                confirmManualValue: true,
              });
              setResumePreview(false);
            }}
          >
            Conferma ripresa
          </button>
          <button className={button} onClick={() => setResumePreview(false)}>
            Annulla
          </button>
        </div>
      )}
      {p ? (
        <>
          {p.state.components.map((c) => (
            <div key={c.id} className="py-2 border-b border-divider text-sm">
              <p className="font-medium text-primary">{c.name}</p>
              <p className="text-secondary break-words">
                {new Intl.NumberFormat("it-IT", {
                  maximumFractionDigits: 8,
                }).format(Number(c.units))}{" "}
                quote ·{" "}
                {c.unitsQuality === "estimated"
                  ? "Quantità stimata"
                  : "Quantità effettiva"}{" "}
                ·{" "}
                {p.prices[c.id]
                  ? new Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR',minimumFractionDigits:2,maximumFractionDigits:8}).format(Number(p.prices[c.id].priceEUR))
                  : "—"}
              </p>
              <p className="text-secondary">
                Costo medio:{" "}
                {c.costEUR === null
                  ? "Non disponibile"
                  : Number(c.units)
                    ? formatCurrency(Number(c.costEUR) / Number(c.units))
                    : "—"}
              </p>
            </div>
          ))}
          <p className="text-sm text-secondary">
            {p.manualValue
              ? "Valore dichiarato manualmente"
              : p.valuation.sources.join(" · ")}{" "}
            · {p.manualValue?.date ?? p.valuation.asOf.slice(0, 10)}
          </p>
          <p className="text-sm text-secondary">
            Costo residuo:{" "}
            {p.valuation.costEUR === null
              ? "Non disponibile"
              : formatCurrency(Number(p.valuation.costEUR))}{" "}
            · Differenza dal costo:{" "}
            {p.valuation.costEUR === null
              ? "Non disponibile"
              : formatCurrency(
                  Number(p.manualValue?.valueEUR ?? p.valuation.valueEUR) -
                    Number(p.valuation.costEUR),
                )}
          </p>
          {Number(p.state.pendingEUR) > 0 && (
            <p className="text-sm text-secondary">
              In attesa di quote: {formatCurrency(Number(p.state.pendingEUR))}
            </p>
          )}
          {p.state.components.some(
            (c) => c.instrument.assetClass === "pension",
          ) && (
            <p className="text-sm text-secondary">
              TFR versato: {formatCurrency(Number(p.state.tfrPaidEUR))} · Di cui
              TFR valorizzato:{" "}
              {p.manualValue
                ? "Non attribuibile dal valore manuale"
                : p.valuation.tfrValueEUR === null
                  ? "Non determinabile"
                  : formatCurrency(Number(p.valuation.tfrValueEUR))}{" "}
              (
              {p.valuation.tfrStatus === "complete"
                ? "Completo"
                : p.valuation.tfrStatus === "estimated"
                  ? "Stimato"
                  : "Attribuzione parziale o storico mancante"}
              ). Già incluso nel totale.
            </p>
          )}
          {p.state.components.some(
            (c) => c.instrument.assetClass === "pension",
          ) && (
            <details className="border-t border-divider py-2 text-sm text-secondary">
              <summary className="min-h-[44px] py-3 cursor-pointer text-primary">
                Comparti, composizione e contributi futuri
              </summary>
              <p>
                Le quote detenute rappresentano il possesso. Il riparto futuro
                distribuisce soltanto i prossimi contributi e non ribilancia le
                quote esistenti.
              </p>
              {p.opening.futureAllocation?.map((v) => (
                <p key={v.componentId}>
                  {p.state.components.find((c) => c.id === v.componentId)?.name}
                  : {v.percent}% dei prossimi contributi.
                </p>
              ))}
              {p.state.components.map((c) => (
                <p key={c.id} className="mt-2">
                  {c.name}:{" "}
                  {c.instrument.provider === "fonte"
                    ? "Un unico valore quota; azioni e obbligazioni sono una composizione interna, non quote aggiuntive."
                    : "Quote e NAV separati da ogni altro comparto."}
                  {c.instrument.internalMix
                    ?.map((v) => ` ${v.label}: ${v.percent}%.`)
                    .join("")}
                </p>
              ))}
            </details>
          )}
          {p.error && (
            <p role="status" className="text-sm text-secondary">
              {p.error} · Conservato l’ultimo valore completo.
            </p>
          )}
          <div className="flex flex-wrap gap-x-2">
            <button
              className={button}
              disabled={busy}
              onClick={() => void act({ action: "refresh" })}
            >
              Aggiorna ora
            </button>
            <button className={button} onClick={() => setView("manualValue")}>
              Inserisci valore
            </button>
            <button className={button} onClick={() => setView("realign")}>
              Riallinea
            </button>
            <button className={button} onClick={() => setView("assign")}>
              Assegna quote
            </button>
            <button className={button} onClick={() => setView("cost")}>
              Costo residuo
            </button>
            <button className={button} onClick={() => setView("allocation")}>
              Riparto futuro
            </button>
            <button className={button} onClick={() => setView("history")}>
              Registro operazioni
            </button>
          </div>
        </>
      ) : (
        <button
          className={button}
          disabled={!a.loaded}
          onClick={() => setView("connect")}
        >
          Collega quotazione
        </button>
      )}
      {(error || a.error) && (
        <p role="alert" className="text-sm text-red-500">
          {error || a.error}
        </p>
      )}
      {p && (p.status === "needs-review" || p.error?.includes("anomala")) && (
        <button className={button} onClick={() => setQuoteReview(true)}>
          Verifica nuova quotazione
        </button>
      )}
      {p &&
        quoteReview &&
        createPortal(
          <QuoteReviewSheet
            position={p}
            onClose={() => setQuoteReview(false)}
          />,
          document.body,
        )}
      {view === "connect" &&
        createPortal(
          <ConnectionSheet category={category} onClose={() => setView(null)} />,
          document.body,
        )}
      {p &&
        view &&
        view !== "connect" &&
        createPortal(
          <AutomaticOperationSheet
            key={view}
            position={p}
            kind={view}
            onClose={() => setView(null)}
          />,
          document.body,
        )}
    </section>
  );
}
type ConnectionProps = { category: CategoryDef; onClose: () => void };
type TitlePreview = {
  valuation: Valuation;
  prices: Record<string, Quote>;
  previewHash: string;
  afterCutoffCount?: number;
};

export function ConnectionSheet(props: ConnectionProps) {
  const [advanced, setAdvanced] = useState<Opening | true | null>(
    props.category.fundType === "pension" ? true : null,
  );
  return advanced
    ? <AdvancedConnectionSheet {...props} initialOpening={advanced === true ? undefined : advanced} />
    : <TitleConnectionSheet {...props} onAdvanced={setAdvanced} />;
}

function TitleConnectionSheet({ category, onClose, onAdvanced }: ConnectionProps & { onAdvanced: (opening: Opening) => void }) {
  const { investmentAutomation } = useSettings();
  const [componentId] = useState(() => crypto.randomUUID());
  const [ticker, setTicker] = useState("");
  const [units, setUnits] = useState("");
  const [cost, setCost] = useState("");
  const [date, setDate] = useState(() => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(new Date()));
  const [type, setType] = useState(category.fundType === "bond" ? "bond-etf" : "stock");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [preview, setPreview] = useState<TitlePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cleanedTicker = ticker.trim().toUpperCase();
  const symbol = !cleanedTicker || cleanedTicker.includes(":") ? cleanedTicker : "BIT:" + cleanedTicker;
  const validTicker = /^BIT:[A-Z0-9._-]{1,30}$/.test(symbol);
  const decimal = (value: string) => /^\d+(?:[.,]\d+)?$/.test(value.trim());
  const instrument: Instrument = {
    provider: "sheets",
    symbol,
    currency: "EUR",
    exchange: "BIT",
    assetClass: type === "bond-etf" ? "bond" : "equity",
    securityType: type === "stock" ? "stock" : "etf",
    pricingUnit: "unit",
  };
  const quantity = num(units.trim());
  const opening: Opening = {
    date,
    coveredThrough: date,
    tfrPaidEUR: "0",
    components: [{
      id: componentId,
      name: symbol,
      instrument,
      units: quantity,
      costEUR: cost.trim() ? num(cost.trim()) : null,
      tfrUnits: "0",
    }],
  };
  const run = async (action: "lookupTitleQuote" | "previewOpen" | "open") => {
    if (!investmentAutomation || busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "lookupTitleQuote") {
        const result = await investmentAutomation.call<{ quote: Quote }>({ action, instrument });
        setQuote(result.quote);
      } else if (action === "previewOpen") {
        const result = await investmentAutomation.call<TitlePreview>({ action, categoryId: category.id, opening });
        setQuote(result.prices[componentId]);
        setPreview(result);
      } else if (preview) {
        await investmentAutomation.call({
          action, categoryId: category.id, opening, prices: preview.prices, previewHash: preview.previewHash,
        });
        onClose();
      }
    } catch (e) {
      if (action === "open") setPreview(null);
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SheetShell open overlayZIndex={80} title="Collega quotazione" subtitle={category.label}
      onClose={onClose} saving={busy} draftSignature={JSON.stringify({ ticker, units, cost, date, type })}>
      {preview && quote ? (
        <div className="space-y-3" aria-live="polite">
          <h3 className="font-semibold">Conferma collegamento</h3>
          <p className="text-sm text-secondary">{symbol} · {units} quote · saldo al {date}</p>
          <TitleQuote quote={quote} />
          <p className="text-sm text-secondary">Controvalore</p>
          <p className="text-2xl font-semibold balance-num">{formatCurrency(Number(preview.valuation.valueEUR))}</p>
          {!!preview.afterCutoffCount && (
            <p className="text-sm text-secondary">Versamenti successivi al saldo inclusi e in attesa di quote: {preview.afterCutoffCount}.</p>
          )}
          <p className="text-sm text-secondary">
            {investmentAutomation?.config.enabled ? "La posizione seguirà gli aggiornamenti programmati." : "Per gli aggiornamenti programmati, attiva Valorizzazione automatica in Impostazioni → Investimenti."}
          </p>
          <div className="flex justify-between gap-2">
            <button type="button" className={button} disabled={busy} onClick={() => setPreview(null)}>Modifica</button>
            <button type="button" className={button} disabled={busy} onClick={() => void run("open")}>
              {busy ? "Collegamento…" : "Collega titolo"}
            </button>
          </div>
        </div>
      ) : (
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <Input label="Ticker" value={ticker} placeholder="Es. G o BIT:G"
            onChange={(value) => { setTicker(value); setQuote(null); setError(""); }} />
          <p className="text-sm text-secondary">Puoi usare la sigla di Borsa Italiana presente nel foglio Quotazioni.</p>
          <button type="button" className={button} disabled={!validTicker} onClick={() => void run("lookupTitleQuote")}>
            {busy ? "Attendi…" : quote ? "Ricontrolla quotazione" : "Cerca quotazione"}
          </button>
          {quote && <TitleQuote quote={quote} />}
          <Input label="Quantità detenuta" value={units} inputMode="decimal" onChange={setUnits} />
          <p className="text-sm text-secondary">Quote a fine giornata del {date.split("-").reverse().join("/")}.</p>
          <details className="border-y border-divider py-2">
            <summary className="min-h-[44px] py-3 cursor-pointer text-sm text-primary">Data, costo e tipo di titolo</summary>
            <div className="space-y-3 pb-2">
              <Input label="Data del saldo" type="date" value={date} onChange={setDate} />
              <p className="text-sm text-secondary">Indica le quote detenute a fine giornata, incluse le operazioni di quella data.</p>
              <Input label="Costo residuo (€), facoltativo" inputMode="decimal" value={cost} onChange={setCost} />
              <Choice label="Tipo di titolo" value={type} onChange={setType} options={[
                ["stock", "Azione"], ["etf", "ETF azionario"], ["bond-etf", "ETF obbligazionario · settimanale"],
              ]} />
            </div>
          </details>
          <div className="flex flex-wrap justify-between gap-2">
            <button type="button" className={button} onClick={() => onAdvanced(opening)}>Fondi, comparti e stime</button>
            <button type="button" className={button}
              disabled={!quote || !date || !decimal(units) || !(Number(quantity) > 0) || Boolean(cost.trim() && !decimal(cost))}
              onClick={() => void run("previewOpen")}>Verifica collegamento</button>
          </div>
        </fieldset>
      )}
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    </SheetShell>
  );
}

function TitleQuote({ quote }: { quote: Quote }) {
  const date = new Intl.DateTimeFormat("it-IT", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Rome",
  }).format(new Date(quote.asOf));
  const price = new Intl.NumberFormat("it-IT", {
    style: "currency", currency: "EUR", maximumFractionDigits: 8,
  }).format(Number(quote.priceEUR));
  return (
    <div role="status" className="border-y border-divider py-3 text-sm">
      <p className="font-semibold text-primary">Ultimo prezzo · {price}</p>
      <p className="text-secondary">{quote.source} · {date}</p>
    </div>
  );
}

function AdvancedConnectionSheet({
  category,
  onClose,
  initialOpening,
}: ConnectionProps & { initialOpening?: Opening }) {
  const { investmentAutomation: a } = useSettings();
  const [step, setStep] = useState(0),
    [date, setDate] = useState(initialOpening?.date || today()),
    [capital, setCapital] = useState(
      initialOpening
        ? (initialOpening.components[0]?.costEUR ?? "")
        : String(category.initialBalance ?? ""),
    ),
    [value, setValue] = useState(String(category.currentValue ?? "")),
    [tfr, setTfr] = useState(String(category.tfrAmount ?? 0));
  const [components, setComponents] = useState<OpeningComponent[]>([
    ...(initialOpening?.components[0]?.name ? initialOpening.components : [newComponent()]),
  ]);
  const [future, setFuture] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [preview, setPreview] = useState<{
      state: LedgerState;
      valuation: Valuation;
      prices: Record<string, Quote>;
      previewHash: string;
      afterCutoffCount?: number;
    } | null>(null);
  const update = (index: number, patch: Partial<OpeningComponent>) => {
    setComponents((cs) =>
      cs.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    );
    setPreview(null);
  };
  const opening: Opening = {
    date,
    components: components.map((c) => ({
      ...c,
      units: c.units === "" ? undefined : c.units,
      costEUR: c.costEUR === "" ? null : c.costEUR,
      priceDate: c.priceDate ?? date,
    })),
    tfrPaidEUR: num(tfr),
    coveredThrough: date,
    ...(Object.keys(future).length
      ? {
          futureAllocation: components.map((c) => ({
            componentId: c.id,
            percent: Number(future[c.id] ?? 0),
          })),
        }
      : {}),
  };
  const run = async (commit: boolean) => {
    setBusy(true);
    setError("");
    try {
      if (commit) {
        await a!.call({
          action: "open",
          categoryId: category.id,
          opening,
          prices: preview!.prices,
          previewHash: preview!.previewHash,
        });
        onClose();
      } else {
        const result = await a!.call<typeof preview>({
          action: "previewOpen",
          categoryId: category.id,
          opening,
        });
        setPreview(result);
        setStep(3);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <SheetShell
      open
      overlayZIndex={80}
      title="Collega quotazione"
      subtitle={`${category.label} · ${step + 1}/4`}
      onClose={onClose}
      saving={busy}
      draftSignature={JSON.stringify({ opening, capital, value })}
    >
      {step === 0 && (
        <>
          <Input
            label="Saldo iniziale alla fine del giorno"
            type="date"
            value={date}
            onChange={setDate}
          />
          <Input
            label="Capitale residuo complessivo (€), se noto"
            value={capital}
            onChange={(v) => {
              setCapital(v);
              if (components.length === 1)
                update(0, { costEUR: v ? num(v) : null });
            }}
          />
          <Input
            label="Controvalore del rendiconto (€)"
            value={value}
            onChange={setValue}
          />
          <p className="text-sm text-secondary">
            Il saldo comprende i movimenti fino a questa data. Non creiamo cassa
            e non aggiungiamo di nuovo il capitale già presente. Verifica il
            costo residuo sul rendiconto.
          </p>
        </>
      )}
      {step === 1 && (
        <>
          {components.map((c, i) => (
            <div key={c.id} className="border-b border-divider py-3 space-y-3">
              <Input
                label="Nome titolo o comparto"
                value={c.name}
                onChange={(name) => update(i, { name })}
              />
              <Choice
                label="Fonte"
                value={c.instrument.provider}
                onChange={(provider) =>
                  update(i, {
                    instrument: {
                      ...c.instrument,
                      provider: provider as "sheets" | "fonte" | "fideuram",
                      assetClass: provider === "sheets" ? "equity" : "pension",
                      symbol:
                        provider === "fonte"
                          ? "DINAMICO"
                          : provider === "fideuram"
                            ? "CRESCITA"
                            : "BIT:",
                    },
                  })
                }
                options={[
                  ["sheets", "Titolo / ETF · Google Sheets"],
                  ["fonte", "Fon.Te. Dinamico"],
                  ["fideuram", "Fideuram Vita"],
                ]}
              />
              {c.instrument.provider === "fideuram" ? (
                <Choice
                  label="Comparto"
                  value={c.instrument.symbol}
                  onChange={(symbol) =>
                    update(i, { instrument: { ...c.instrument, symbol } })
                  }
                  options={[
                    ["CRESCITA", "Crescita"],
                    ["MILLENNIALS", "Millennials"],
                  ]}
                />
              ) : c.instrument.provider === "sheets" ? (
                <Input
                  label="Ticker con borsa (es. BIT:G)"
                  value={c.instrument.symbol}
                  onChange={(symbol) =>
                    update(i, {
                      instrument: {
                        ...c.instrument,
                        symbol: symbol.toUpperCase(),
                      },
                    })
                  }
                />
              ) : (
                <p className="text-sm text-secondary">
                  Un comparto con una sola quota. La composizione interna non
                  crea altre quote.
                </p>
              )}
              {c.instrument.provider === "sheets" && (
                <Choice
                  label="Tipo strumento"
                  value={
                    c.instrument.assetClass === "bond"
                      ? "bond-etf"
                      : (c.instrument.securityType ?? "stock")
                  }
                  onChange={(v) =>
                    update(i, {
                      instrument: {
                        ...c.instrument,
                        assetClass: v === "bond-etf" ? "bond" : "equity",
                        securityType: v === "stock" ? "stock" : "etf",
                        pricingUnit: "unit",
                      },
                    })
                  }
                  options={[
                    ["stock", "Azione · dopo ogni seduta"],
                    ["etf", "ETF azionario · dopo ogni seduta"],
                    [
                      "bond-etf",
                      "ETF obbligazionario · settimanale, prezzo per quota",
                    ],
                  ]}
                />
              )}
              <Input
                label="ISIN (facoltativo)"
                value={c.instrument.isin ?? ""}
                onChange={(isin) =>
                  update(i, { instrument: { ...c.instrument, isin } })
                }
              />
              {components.length > 1 && (
                <button
                  className={button}
                  onClick={() =>
                    setComponents((cs) => cs.filter((_, n) => n !== i))
                  }
                >
                  Rimuovi comparto
                </button>
              )}
            </div>
          ))}
          <button
            disabled={components.length >= 12}
            className={button}
            onClick={() => setComponents((cs) => [...cs, newComponent()])}
          >
            + Aggiungi comparto
          </button>
        </>
      )}
      {step === 2 && (
        <>
          <Input
            label="TFR nominale versato (€)"
            value={tfr}
            onChange={setTfr}
          />
          {components.map((c, i) => (
            <div key={c.id} className="border-b border-divider py-3 space-y-3">
              <h3 className="font-semibold">{c.name || `Comparto ${i + 1}`}</h3>
              <Input
                label="Quote effettive (lascia vuoto per stimare)"
                value={c.units ?? ""}
                onChange={(units) => update(i, { units: num(units) })}
              />
              {!c.units && (
                <>
                  <Input
                    label="Controvalore del comparto alla data del saldo (€)"
                    value={c.valueEUR ?? (components.length === 1 ? value : "")}
                    onChange={(v) => update(i, { valueEUR: num(v) })}
                  />
                  <Input
                    label="Prezzo della stessa rilevazione (€)"
                    value={c.priceEUR ?? ""}
                    onChange={(v) =>
                      update(i, {
                        priceEUR: num(v),
                        valueEUR:
                          c.valueEUR ??
                          (components.length === 1 ? num(value) : undefined),
                      })
                    }
                  />
                  <p className="text-sm text-secondary">
                    La quantità sarà marcata come stimata. Prezzo e controvalore
                    devono avere la stessa data.
                  </p>
                </>
              )}
              <Input
                label="Costo residuo del comparto (€), vuoto se ignoto"
                value={c.costEUR ?? ""}
                onChange={(v) => update(i, { costEUR: v ? num(v) : null })}
              />
              <Input
                label="Quote attribuibili al TFR, vuoto se storico mancante"
                value={c.tfrUnits ?? ""}
                onChange={(v) =>
                  update(i, { tfrUnits: v ? num(v) : undefined })
                }
              />
              {components.length > 1 && (
                <Input
                  label="Riparto dei contributi futuri (%)"
                  value={future[c.id] ?? ""}
                  onChange={(v) => setFuture((f) => ({ ...f, [c.id]: v }))}
                />
              )}
            </div>
          ))}
        </>
      )}
      {step === 3 && preview && (
        <div className="space-y-3 text-sm">
          <h3 className="font-semibold text-base">
            Anteprima del collegamento
          </h3>
          <p>Saldo iniziale: {date} · nessun movimento di cassa.</p>
          <p>
            Controvalore: {formatCurrency(Number(preview.valuation.valueEUR))}
          </p>
          {preview.state.components.map((c) => (
            <p key={c.id}>
              {c.name} · {c.units} quote (
              {c.unitsQuality === "estimated" ? "stimate" : "effettive"}) ·
              costo{" "}
              {c.costEUR === null
                ? "ignoto"
                : formatCurrency(Number(c.costEUR))}
            </p>
          ))}
          <p className="text-secondary">
            {preview.valuation.sources.join(" · ")} ·{" "}
            {preview.valuation.asOf.slice(0, 10)}. Il collegamento non accende
            la sincronizzazione generale.
          </p>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      <div className="flex justify-between gap-2">
        {step > 0 ? (
          <button
            disabled={busy}
            className={button}
            onClick={() => {
              setStep((s) => s - 1);
              setPreview(null);
            }}
          >
            Indietro
          </button>
        ) : (
          <button className={button} onClick={onClose}>
            Annulla
          </button>
        )}
        <button
          disabled={busy}
          className={button}
          onClick={() =>
            step < 2 ? setStep((s) => s + 1) : void run(step === 3)
          }
        >
          {busy
            ? "Attendi…"
            : step < 2
              ? "Continua"
              : step === 2
                ? "Mostra anteprima"
                : "Conferma collegamento"}
        </button>
      </div>
    </SheetShell>
  );
}
export function AutomaticOperationSheet({
  position: p,
  kind,
  onClose,
  initialEventId,
  onBack,
}: {
  initialEventId?: string;
  onBack?: () => void;
  position: Position;
  kind:
    | "buy"
    | "sell"
    | "assign"
    | "realign"
    | "cost"
    | "manualValue"
    | "history"
    | "allocation";
  onClose: () => void;
}) {
  const { investmentAutomation: a, visibleAccounts } = useSettings();
  const events = useInvestmentEvents(a?.uid, p.categoryId, true);
  const [recurringView, setRecurringView] = useState(false);
  const recurringRequest = useRef<{ signature: string; ops: unknown[] } | null>(
    null,
  );
  const [date, setDate] = useState(today()),
    [reason, setReason] = useState(""),
    [account, setAccount] = useState(visibleAccounts[0]?.id ?? ""),
    [fee, setFee] = useState("0"),
    [feeAccount, setFeeAccount] = useState(""),
    [notes, setNotes] = useState(""),
    [value, setValue] = useState("");
  const [eventId, setEventId] = useState<string>(crypto.randomUUID()),
    [pending, setPending] = useState(""),
    [editingKind, setEditingKind] = useState(kind);
  const [alloc, setAlloc] = useState<
    Record<
      string,
      {
        amount: string;
        units: string;
        price: string;
        tfr: string;
        tfrUnits: string;
        cost: string;
      }
    >
  >({});
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [preview, setPreview] = useState<{
      effectiveValueEUR?: string;
      before: LedgerState;
      after: LedgerState;
      valuation: Valuation;
      cash: Record<string, unknown>[];
      revision: number;
      previewHash?: string;
    } | null>(null),
    [voided, setVoided] = useState(false);
  useEffect(() => {
    setPreview(null);
  }, [p.revision]);
  const change = (id: string, key: string, v: string) => {
    setAlloc((s) => ({ ...s, [id]: { ...s[id], [key]: num(v) } }));
    setPreview(null);
  };
  const k = editingKind;
  const event: InvestmentEvent = {
    id: eventId,
    kind: k === "history" ? "buy" : (k as InvestmentEvent["kind"]),
    date,
    reason,
    voided,
    pendingEventId: pending || undefined,
    allocations: p.state.components.flatMap((c) => {
      const f = alloc[c.id];
      if (!f || !Object.values(f).some(Boolean)) return [];
      return [
        {
          componentId: c.id,
          ...(f.amount ? { amountEUR: f.amount } : {}),
          ...(f.units ? { units: f.units } : {}),
          ...(f.price ? { priceEUR: f.price } : {}),
          ...(f.tfr ? { tfrEUR: f.tfr } : {}),
          ...(f.tfrUnits ? { tfrUnits: f.tfrUnits } : {}),
        },
      ];
    }),
  };
  const run = async (commit: boolean) => {
    setBusy(true);
    setError("");
    try {
      if (k === "allocation") {
        const data = {
          action: "allocation",
          categoryId: p.categoryId,
          expectedRevision: p.revision,
          preview: !commit,
          previewRevision: preview?.revision,
          futureAllocation: p.state.components.map((c) => ({
            componentId: c.id,
            percent: Number(alloc[c.id]?.amount ?? 0),
          })),
        };
        if (commit) {
          await a!.call(data);
          onClose();
        } else setPreview(await a!.call<typeof preview>(data));
        return;
      }
      if (k === "manualValue") {
        await a!.call({
          action: "manualValue",
          categoryId: p.categoryId,
          valueEUR: num(value),
          date,
          expectedRevision: p.revision,
        });
        onClose();
        return;
      }
      const data = {
        action: commit ? "event" : "previewEvent",
        categoryId: p.categoryId,
        event,
        cash: {
          account,
          feeEUR: num(fee) || "0",
          ...(feeAccount ? { feeAccount } : {}),
          notes,
          description:
            reason || p.opening.components.map((c) => c.name).join(" · "),
        },
        expectedRevision: p.revision,
        previewRevision: preview?.revision,
        previewHash: preview?.previewHash,
      };
      if (commit) {
        await a!.call(data);
        onClose();
      } else setPreview(await a!.call<typeof preview>(data));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  const edit = (e: (typeof events)[number], cancel = false) => {
    setEventId(e.id);
    setDate(e.date);
    setReason(e.reason ?? e.cash?.description ?? "");
    setAccount(e.cash?.account ?? account);
    setFee(e.cash?.feeEUR ?? "0");
    setFeeAccount(e.cash?.feeAccount ?? "");
    setNotes(e.cash?.notes ?? "");
    setPending(e.pendingEventId ?? "");
    setVoided(cancel);
    setEditingKind(e.kind as typeof kind);
    setAlloc(
      Object.fromEntries(
        e.allocations.map((v) => [
          v.componentId,
          {
            amount: v.amountEUR ?? "",
            units: v.units ?? "",
            price: v.priceEUR ?? "",
            tfr: v.tfrEUR ?? "",
            tfrUnits: v.tfrUnits ?? "",
            cost: "",
          },
        ]),
      ),
    );
    setPreview(null);
  };
  const initialized = useRef(false);
  useEffect(() => {
    if (initialEventId && !initialized.current) {
      const e = events.find((e) => e.id === initialEventId);
      if (e) {
        initialized.current = true;
        edit(e);
      }
    }
  }, [events, initialEventId]);

  if (recurringView)
    return (
      <InvestmentDepositSheet
        forceLegacy
        defaultRecurring
        open
        preselectCategory={p.categoryId}
        onBack={() => setRecurringView(false)}
        onClose={onClose}
        onSave={async (rows) => {
          const signature = JSON.stringify(rows);
          if (recurringRequest.current?.signature !== signature)
            recurringRequest.current = {
              signature,
              ops: rows.map((data) => ({ id: crypto.randomUUID(), data })),
            };
          await a!.call({
            action: "legacyOps",
            requestId: rows.find((r) => r.type === "investment" && r.seriesId)
              ?.seriesId,
            ops: recurringRequest.current.ops,
          });
        }}
      />
    );
  return (
    <SheetShell
      open
      overlayZIndex={80}
      onBack={onBack}
      title={
        voided
          ? "Annulla operazione"
          : k === "buy"
            ? "Versa"
            : k === "sell"
              ? "Disinvesti"
              : k === "assign"
                ? "Assegna quote"
                : k === "realign"
                  ? "Riallinea posizione"
                  : k === "allocation"
                    ? "Riparto dei contributi futuri"
                    : k === "cost"
                      ? "Rettifica costo residuo"
                      : k === "manualValue"
                        ? "Inserisci valore"
                        : "Registro operazioni"
      }
      onClose={onClose}
      saving={busy}
      draftSignature={JSON.stringify({
        event,
        fee,
        feeAccount,
        notes,
        account,
        value,
      })}
    >
      {k === "buy" && !voided && (
        <button className={button} onClick={() => setRecurringView(true)}>
          Programma versamento ricorrente
        </button>
      )}
      {k === "history" ? (
        <div className="divide-y divide-divider">
          {events.length === 0 && (
            <p className="text-sm text-secondary">
              Nessuna operazione dopo il saldo iniziale.
            </p>
          )}
          {events.map((e) => (
            <div key={e.id} className="py-3 text-sm">
              <p>
                {e.date} · {e.kind} {e.voided ? "· Annullata" : ""}
              </p>
              <div className="flex gap-2">
                <button className={button} onClick={() => edit(e)}>
                  Modifica occorrenza
                </button>
                {!e.voided && (
                  <button className={button} onClick={() => edit(e, true)}>
                    Annulla operazione
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          <Input
            label="Data"
            type="date"
            value={date}
            onChange={(v) => {
              setDate(v);
              setPreview(null);
            }}
          />
          {k === "manualValue" ? (
            <>
              <Input
                label="Controvalore dichiarato (€)"
                value={value}
                onChange={setValue}
              />
              <p className="text-sm text-secondary">
                Non cambia quote e costo. “Aggiorna ora” ripristina il valore
                calcolato dalla fonte.
              </p>
            </>
          ) : (
            <>
              {k === "assign" && (
                <Choice
                  label="Contributo in attesa"
                  value={pending}
                  onChange={(v) => {
                    setPending(v);
                    setPreview(null);
                  }}
                  options={[
                    ["", "Scegli un contributo"],
                    ...Array.from(
                      new Set(
                        Object.values(p.state.pending).map((v) => v.eventId),
                      ),
                    ).map(
                      (id) =>
                        [id, `${id.slice(0, 8)} · contributo da assegnare`] as [
                          string,
                          string,
                        ],
                    ),
                  ]}
                />
              )}
              {voided ? (
                <p className="text-sm text-secondary">
                  L’anteprima ricalcola anche i costi delle vendite successive.
                  Conferma per annullare cassa e quote di questa operazione.
                </p>
              ) : (
                p.state.components.map((c) => (
                  <div
                    key={c.id}
                    className="border-b border-divider py-3 space-y-2"
                  >
                    <h3 className="font-semibold">{c.name}</h3>
                    {["buy", "sell", "cost", "allocation"].includes(k) && (
                      <Input
                        label={
                          k === "allocation"
                            ? "Riparto futuro (%)"
                            : k === "cost"
                              ? "Costo residuo confermato (€)"
                              : "Importo effettivamente investito / incasso lordo (€)"
                        }
                        value={alloc[c.id]?.amount ?? ""}
                        onChange={(v) => change(c.id, "amount", v)}
                      />
                    )}
                    {!["cost", "allocation"].includes(k) && (
                      <Input
                        label="Quote effettive"
                        value={alloc[c.id]?.units ?? ""}
                        onChange={(v) => change(c.id, "units", v)}
                      />
                    )}
                    {["buy", "sell", "assign"].includes(k) && (
                      <Input
                        label="Prezzo di esecuzione (€), se noto"
                        value={alloc[c.id]?.price ?? ""}
                        onChange={(v) => change(c.id, "price", v)}
                      />
                    )}
                    {k === "buy" && (
                      <Input
                        label="Di cui TFR versato (€)"
                        value={alloc[c.id]?.tfr ?? ""}
                        onChange={(v) => change(c.id, "tfr", v)}
                      />
                    )}
                    {["buy", "assign", "realign", "sell"].includes(k) && (
                      <Input
                        label="Quote TFR effettive (facoltativo)"
                        value={alloc[c.id]?.tfrUnits ?? ""}
                        onChange={(v) => change(c.id, "tfrUnits", v)}
                      />
                    )}
                  </div>
                ))
              )}
              {k === "allocation" && (
                <p className="text-sm text-secondary">
                  Il totale deve essere 100%. Questo riparto vale per i prossimi
                  contributi e non cambia le quote detenute.
                </p>
              )}
              {k === "buy" && (
                <p className="text-sm text-secondary">
                  Se quote e prezzo mancano, il contributo resta in attesa di
                  assegnazione.
                </p>
              )}
              {k === "sell" && p.valuation.costEUR === null && (
                <p role="alert" className="text-sm text-red-500">
                  Prima di disinvestire, conferma il costo residuo da “Costo
                  residuo”.
                </p>
              )}
              {["buy", "sell"].includes(k) && (
                <>
                  <Choice
                    label={
                      k === "buy" ? "Conto di addebito" : "Conto di accredito"
                    }
                    value={account}
                    onChange={(v) => {
                      setAccount(v);
                      setPreview(null);
                    }}
                    options={[
                      ...(k === "buy"
                        ? [["", "TFR / contributo esterno"] as [string, string]]
                        : []),
                      ...visibleAccounts.map(
                        (v) => [v.id, v.label] as [string, string],
                      ),
                    ]}
                  />
                  <Input
                    label="Commissioni separate (€)"
                    value={fee}
                    onChange={(v) => {
                      setFee(v);
                      setPreview(null);
                    }}
                  />
                  <Choice
                    label="Conto commissioni"
                    value={feeAccount}
                    onChange={(v) => {
                      setFeeAccount(v);
                      setPreview(null);
                    }}
                    options={[
                      ["", "Stesso conto dell’operazione"],
                      ...visibleAccounts.map(
                        (v) => [v.id, v.label] as [string, string],
                      ),
                    ]}
                  />
                  <Input
                    label="Nota"
                    value={notes}
                    onChange={(v) => {
                      setNotes(v);
                      setPreview(null);
                    }}
                  />
                </>
              )}
              <Input
                label={
                  ["realign", "cost"].includes(k)
                    ? "Motivo obbligatorio"
                    : "Descrizione"
                }
                value={reason}
                onChange={(v) => {
                  setReason(v);
                  setPreview(null);
                }}
              />
              {k === "realign" && (
                <p className="text-sm text-secondary">
                  Nessun movimento di cassa. Il costo totale resta invariato;
                  puoi rettificarlo separatamente da “Costo residuo”.
                </p>
              )}
              {preview && (
                <div className="border-y border-divider py-3 text-sm space-y-2">
                  <h3 className="font-semibold">Prima → Dopo</h3>
                  {preview.after.components.map((c) => (
                    <p key={c.id}>
                      {c.name}:{" "}
                      {
                        preview.before.components.find((b) => b.id === c.id)
                          ?.units
                      }{" "}
                      →{" "}
                      {new Intl.NumberFormat("it-IT", {
                        maximumFractionDigits: 8,
                      }).format(Number(c.units))}{" "}
                      quote · costo {c.costEUR ?? "ignoto"} €
                    </p>
                  ))}
                  <p>
                    Controvalore:{" "}
                    {formatCurrency(
                      Number(p.manualValue?.valueEUR ?? p.valuation.valueEUR),
                    )}{" "}
                    →{" "}
                    {formatCurrency(
                      Number(
                        preview.effectiveValueEUR ?? preview.valuation.valueEUR,
                      ),
                    )}
                  </p>
                  <p>
                    {preview.cash.length
                      ? `${preview.cash.length} movimenti di cassa collegati`
                      : "Nessun nuovo movimento di cassa"}
                  </p>
                </div>
              )}
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-500">
              {error}
            </p>
          )}
          <div className="flex justify-between">
            <button className={button} onClick={onClose}>
              Annulla
            </button>
            <button
              className={button}
              disabled={busy || (k === "sell" && p.valuation.costEUR === null)}
              onClick={() => void run(k === "manualValue" || !!preview)}
            >
              {busy
                ? "Attendi…"
                : k === "manualValue"
                  ? "Salva valore"
                  : preview
                    ? "Conferma"
                    : "Mostra anteprima"}
            </button>
          </div>
        </>
      )}
    </SheetShell>
  );
}

function QuoteReviewSheet({
  position: p,
  onClose,
}: {
  position: Position;
  onClose: () => void;
}) {
  const { investmentAutomation: a } = useSettings();
  const [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [preview, setPreview] = useState<{
    before: string;
    after: string;
    revision: number;
    previewHash: string;
  } | null>(null);
  return (
    <SheetShell
      open
      overlayZIndex={80}
      title="Verifica nuova quotazione"
      onClose={onClose}
      saving={busy}
      draftSignature={reason}
    >
      <p className="text-sm text-secondary">
        Verifica eventuali split o operazioni societarie e riallinea prima le
        quote. La conferma accetta la nuova base di prezzo, senza movimenti di
        cassa.
      </p>
      <Input
        label="Motivo e rendiconto verificato"
        value={reason}
        onChange={setReason}
      />
      {preview && (
        <p className="text-sm text-primary">
          Prima {formatCurrency(Number(preview.before))} → dopo{" "}
          {formatCurrency(Number(preview.after))}. Quote detenute invariate.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-500">
          {error}
        </p>
      )}
      <div className="flex justify-between">
        <button className={button} onClick={onClose}>
          Annulla
        </button>
        <button
          disabled={busy || (!!preview && !reason.trim())}
          className={button}
          onClick={async () => {
            setBusy(true);
            setError("");
            try {
              if (preview) {
                await a!.call({
                  action: "acceptQuoteReview",
                  categoryId: p.categoryId,
                  expectedRevision: preview.revision,
                  previewHash: preview.previewHash,
                  reason,
                });
                onClose();
              } else
                setPreview(
                  await a!.call<typeof preview>({
                    action: "previewQuoteReview",
                    categoryId: p.categoryId,
                    expectedRevision: p.revision,
                  }),
                );
            } catch (e) {
              setError(message(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy
            ? "Attendi…"
            : preview
              ? "Conferma nuova base"
              : "Mostra anteprima"}
        </button>
      </div>
    </SheetShell>
  );
}
