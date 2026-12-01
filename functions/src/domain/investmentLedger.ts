import Decimal from "decimal.js";
Decimal.set({ precision: 36, rounding: Decimal.ROUND_HALF_UP });
export const dec = (value: string | number) => {
  const result = new Decimal(value);
  if (!result.isFinite() || result.abs().gt("1000000000000000"))
    throw new Error("Valore numerico non valido.");
  return result;
};
const money = (value: Decimal) => value.toDecimalPlaces(2).toString();
const positive = (value: string, name = "Importo") => {
  const n = dec(value);
  if (n.lte(0)) throw new Error(`${name} deve essere positivo.`);
  return n;
};
export const validDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(value + "T12:00:00Z").toISOString().slice(0, 10) === value;
export type AssetClass = "equity" | "bond" | "pension";
export interface Instrument {
  provider: "sheets" | "fonte" | "fideuram" | "manual";
  symbol: string;
  assetClass: AssetClass;
  currency: "EUR";
  isin?: string;
  exchange?: string;
  securityType?: "stock" | "etf" | "bond";
  pricingUnit?: "unit" | "percentOfPar";
  internalMix?: { label: string; percent: number }[];
}
export interface OpeningComponent {
  id: string;
  name: string;
  instrument: Instrument;
  units?: string;
  unitsQuality?: "actual" | "estimated";
  valueEUR?: string;
  priceEUR?: string;
  priceDate?: string;
  costEUR: string | null;
  tfrUnits?: string;
  tfrQuality?: "actual" | "estimated";
}
export interface Opening {
  date: string;
  components: OpeningComponent[];
  tfrPaidEUR: string;
  futureAllocation?: { componentId: string; percent: number }[];
  coveredThrough?: string;
}
export interface Component {
  id: string;
  name: string;
  instrument: Instrument;
  units: string;
  unitsQuality: "actual" | "estimated";
  costEUR: string | null;
  tfrUnits: string;
  tfrComplete: boolean;
  tfrQuality: "actual" | "estimated";
}
export interface Allocation {
  componentId: string;
  amountEUR?: string;
  units?: string;
  priceEUR?: string;
  tfrEUR?: string;
  tfrUnits?: string;
}
export interface InvestmentEvent {
  id: string;
  kind: "buy" | "sell" | "assign" | "realign" | "cost" | "manualValue";
  date: string;
  allocations: Allocation[];
  reason?: string;
  pendingEventId?: string;
  valueEUR?: string;
  voided?: boolean;
  revision?: number;
  sequence?: number;
}
export interface Quote {
  instrumentKey: string;
  priceEUR: string;
  asOf: string;
  period: string;
  source: string;
}
export interface LedgerState {
  components: Component[];
  pending: Record<
    string,
    { eventId: string; componentId: string; amountEUR: string; tfrEUR: string }
  >;
  pendingEUR: string;
  tfrPaidEUR: string;
  realizations: Record<
    string,
    { costEUR: string; proceedsEUR: string; gainEUR: string }
  >;
}
export interface Valuation {
  valueEUR: string;
  quotedEUR: string;
  pendingEUR: string;
  costEUR: string | null;
  tfrValueEUR: string | null;
  tfrStatus: "complete" | "partial" | "unknown" | "estimated";
  unitsEstimated: boolean;
  asOf: string;
  sources: string[];
  prices: Record<string, Quote>;
}
export interface Position {
  lastQuoteReview?: { reason: string; at: string };
  categoryId: string;
  mode: "manual" | "automatic";
  opening: Opening;
  revision: number;
  state: LedgerState;
  valuation: Valuation;
  prices: Record<string, Quote>;
  manualValue?: {
    valueEUR: string;
    date: string;
    ledgerRevision: number;
  } | null;
  updatedAt: string;
  lastSuccessAt?: string;
  lastAttemptAt?: string;
  status:
    | "ready"
    | "waiting-publication"
    | "source-error"
    | "unsupported"
    | "needs-review";
  error?: string;
  lastFinancialRevision?: number;
}
export const instrumentKey = (i: Instrument) => `${i.provider}:${i.symbol}`;
export function openPosition(opening: Opening): LedgerState {
  if (
    !validDate(opening.date) ||
    !opening.components.length ||
    opening.components.length > 12
  )
    throw new Error("Saldo iniziale o comparti non validi.");
  const ids = new Set<string>();
  const components = opening.components.map((input) => {
    if (
      !/^[a-zA-Z0-9_-]{1,80}$/.test(input.id) ||
      ids.has(input.id) ||
      !input.name.trim()
    )
      throw new Error("Identificativo comparto non valido o duplicato.");
    ids.add(input.id);
    if (
      input.instrument.currency !== "EUR" ||
      !["equity", "bond", "pension"].includes(input.instrument.assetClass) ||
      !["sheets", "fonte", "fideuram", "manual"].includes(
        input.instrument.provider,
      )
    )
      throw new Error("Strumento non supportato: v1 solo EUR.");
    let units: Decimal,
      quality = input.unitsQuality ?? "actual";
    if (input.units !== undefined) {
      units = dec(input.units);
    } else {
      if (input.priceDate !== opening.date)
        throw new Error(
          "Stima quote: controvalore e prezzo devono avere la stessa data.",
        );
      units = dec(input.valueEUR ?? "0").div(
        positive(input.priceEUR ?? "0", "Prezzo"),
      );
      quality = "estimated";
    }
    if (units.lt(0)) throw new Error("Quote negative.");
    const cost = input.costEUR === null ? null : dec(input.costEUR);
    if (cost?.lt(0)) throw new Error("Costo negativo.");
    const tfr = dec(input.tfrUnits ?? "0");
    if (tfr.lt(0) || tfr.gt(units))
      throw new Error("Quote TFR superiori alle quote detenute.");
    return {
      id: input.id,
      name: input.name.trim(),
      instrument: input.instrument,
      units: units.toString(),
      unitsQuality: quality,
      costEUR: cost?.toString() ?? null,
      tfrUnits: tfr.toString(),
      tfrComplete: input.tfrUnits !== undefined,
      tfrQuality: input.tfrQuality ?? "actual",
    } as Component;
  });
  if (opening.futureAllocation?.length) {
    if (
      opening.futureAllocation.some(
        (a) =>
          !ids.has(a.componentId) ||
          !Number.isFinite(a.percent) ||
          a.percent < 0,
      ) ||
      new Set(opening.futureAllocation.map((a) => a.componentId)).size !==
        opening.futureAllocation.length ||
      Math.abs(
        opening.futureAllocation.reduce((s, a) => s + a.percent, 0) - 100,
      ) > 0.000001
    )
      throw new Error("Il riparto futuro deve sommare 100%.");
  }
  if (dec(opening.tfrPaidEUR).lt(0)) throw new Error("TFR versato non valido.");
  return {
    components,
    pending: {},
    pendingEUR: "0",
    tfrPaidEUR: opening.tfrPaidEUR,
    realizations: {},
  };
}
function acquire(c: Component, amount: Decimal, a: Allocation) {
  const q =
    a.units !== undefined
      ? positive(a.units, "Quote")
      : amount.div(positive(a.priceEUR ?? "0", "Prezzo di esecuzione"));
  if (
    a.priceEUR !== undefined &&
    a.units !== undefined &&
    q.mul(positive(a.priceEUR)).minus(amount).abs().gt(".011")
  )
    throw new Error("Quote, prezzo e importo non coincidono.");
  const tq =
    a.tfrUnits !== undefined
      ? dec(a.tfrUnits)
      : q.mul(dec(a.tfrEUR ?? "0")).div(amount);
  if (tq.lt(0) || tq.gt(q))
    throw new Error("Attribuzione quote TFR non valida.");
  c.units = dec(c.units).plus(q).toString();
  c.costEUR =
    c.costEUR === null ? null : dec(c.costEUR).plus(amount).toString();
  c.tfrUnits = dec(c.tfrUnits).plus(tq).toString();
  if (a.tfrUnits === undefined && tq.gt(0)) c.tfrQuality = "estimated";
}
export function replayPosition(
  opening: Opening,
  events: InvestmentEvent[],
): LedgerState {
  const state = openPosition(opening),
    seen = new Set<string>();
  const active = events
    .filter((e) => !e.voided)
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        (a.sequence ?? 0) - (b.sequence ?? 0) ||
        a.id.localeCompare(b.id),
    );
  for (const event of active) {
    if (seen.has(event.id)) throw new Error("Operazione duplicata.");
    seen.add(event.id);
    if (!validDate(event.date) || event.date < opening.date || (event.date===opening.date&&!['realign','cost'].includes(event.kind)))
      throw new Error(
        "Operazione precedente al saldo iniziale: riallineamento necessario.",
      );
    if (event.kind === "manualValue") {
      if (dec(event.valueEUR ?? "-1").lt(0))
        throw new Error("Controvalore non valido.");
      continue;
    }
    if (
      !event.allocations.length ||
      new Set(event.allocations.map((a) => a.componentId)).size !==
        event.allocations.length
    )
      throw new Error("Allocazioni mancanti o duplicate.");
    if (["realign", "cost"].includes(event.kind) && !event.reason?.trim())
      throw new Error("Indica il motivo del riallineamento.");
    let costOut = dec(0),
      proceeds = dec(0);
    for (const a of event.allocations) {
      const c = state.components.find((c) => c.id === a.componentId);
      if (!c) throw new Error("Comparto non trovato.");
      if (event.kind === "buy") {
        const amount = positive(a.amountEUR ?? "0");
        const tfr = dec(a.tfrEUR ?? "0");
        if (tfr.lt(0) || tfr.gt(amount))
          throw new Error("TFR superiore al contributo.");
        state.tfrPaidEUR = dec(state.tfrPaidEUR).plus(tfr).toString();
        if (a.units === undefined && a.priceEUR === undefined) {
          state.pending[`${event.id}:${c.id}`] = {
            eventId: event.id,
            componentId: c.id,
            amountEUR: amount.toString(),
            tfrEUR: tfr.toString(),
          };
        } else acquire(c, amount, a);
      } else if (event.kind === "assign") {
        const key = `${event.pendingEventId}:${c.id}`,
          pending = state.pending[key];
        if (!pending) {
          if (events.some((e) => e.id === event.pendingEventId && e.voided))
            continue;
          throw new Error("Contributo da assegnare non disponibile.");
        }
        acquire(c, dec(pending.amountEUR), { ...a, tfrEUR: pending.tfrEUR });
        delete state.pending[key];
      } else if (event.kind === "sell") {
        if (c.costEUR === null)
          throw new Error("Conferma il costo residuo prima di disinvestire.");
        const price =
          a.priceEUR !== undefined
            ? positive(a.priceEUR, "Prezzo di esecuzione")
            : a.units !== undefined && a.amountEUR !== undefined
              ? positive(a.amountEUR).div(positive(a.units, "Quote"))
              : positive("0", "Prezzo di esecuzione");
        const q =
          a.units !== undefined
            ? positive(a.units, "Quote")
            : positive(a.amountEUR ?? "0").div(price);
        const held = dec(c.units);
        if (q.gt(held) || held.eq(0))
          throw new Error("Quote vendute superiori alle disponibili.");
        const cost = dec(c.costEUR).mul(q).div(held).toDecimalPlaces(2),
          cash = q.mul(price);
        if (
          a.amountEUR !== undefined &&
          cash.minus(a.amountEUR).abs().gt(".011")
        )
          throw new Error("Incasso e quote non coincidono.");
        const tq =
          a.tfrUnits !== undefined
            ? dec(a.tfrUnits)
            : dec(c.tfrUnits).mul(q).div(held);
        if (
          tq.lt(0) ||
          tq.gt(c.tfrUnits) ||
          tq.gt(q) ||
          dec(c.tfrUnits).minus(tq).gt(held.minus(q))
        )
          throw new Error("Quote TFR vendute non valide.");
        c.units = held.minus(q).toString();
        c.costEUR = dec(c.costEUR).minus(cost).toString();
        c.tfrUnits = dec(c.tfrUnits).minus(tq).toString();
        if (a.tfrUnits === undefined && tq.gt(0)) c.tfrQuality = "estimated";
        costOut = costOut.plus(cost);
        proceeds = proceeds.plus(cash);
      } else if (event.kind === "realign") {
        const q = dec(a.units ?? "-1");
        if (q.lt(0)) throw new Error("Quote non valide.");
        const tq = a.tfrUnits === undefined ? dec(c.tfrUnits) : dec(a.tfrUnits);
        if (tq.lt(0) || tq.gt(q))
          throw new Error("Riallinea anche le quote TFR.");
        c.units = q.toString();
        c.unitsQuality = "actual";
        c.tfrUnits = tq.toString();
        if (a.tfrUnits !== undefined) {
          c.tfrComplete = true;
          c.tfrQuality = "actual";
        }
      } else if (event.kind === "cost") {
        const amount = dec(a.amountEUR ?? "-1");
        if (amount.lt(0)) throw new Error("Costo non valido.");
        c.costEUR = amount.toString();
      } else throw new Error("Tipo operazione non valido.");
    }
    if (event.kind === "sell")
      state.realizations[event.id] = {
        costEUR: money(costOut),
        proceedsEUR: money(proceeds),
        gainEUR: dec(money(proceeds)).minus(money(costOut)).toString(),
      };
  }
  state.pendingEUR = money(
    Object.values(state.pending).reduce((s, p) => s.plus(p.amountEUR), dec(0)),
  );
  return state;
}
export function valuePosition(
  state: LedgerState,
  prices: Record<string, Quote>,
): Valuation {
  let total = dec(0),
    tfr = dec(0),
    cost = dec(0);
  const dates: string[] = [],
    periods = new Set<string>(),
    sources = new Set<string>();
  for (const c of state.components) {
    if (c.costEUR !== null) cost = cost.plus(c.costEUR);
    if (dec(c.units).eq(0)) continue;
    const quote = prices[c.id];
    if (!quote) throw new Error(`Quotazione mancante per ${c.name}.`);
    if (quote.instrumentKey !== instrumentKey(c.instrument))
      throw new Error("Quotazione di uno strumento diverso.");
    const price = positive(quote.priceEUR, "Quotazione");
    if (!quote.asOf || !Number.isFinite(Date.parse(quote.asOf)))
      throw new Error("Data quotazione mancante.");
    total = total.plus(dec(c.units).mul(price));
    tfr = tfr.plus(dec(c.tfrUnits).mul(price));
    dates.push(quote.asOf);
    periods.add(quote.period);
    sources.add(quote.source);
  }
  if (periods.size > 1)
    throw new Error(
      "Quotazioni di periodo diverso: conservato ultimo insieme completo.",
    );
  const complete = state.components.every((c) => c.tfrComplete),
    estimated = state.components.some((c) => c.tfrQuality === "estimated");
  return {
    valueEUR: money(total.plus(state.pendingEUR)),
    quotedEUR: money(total),
    pendingEUR: state.pendingEUR,
    costEUR: state.components.some((c) => c.costEUR === null)
      ? null
      : money(cost.plus(state.pendingEUR)),
    tfrValueEUR: complete || tfr.gt(0) ? money(tfr) : null,
    tfrStatus: !complete
      ? tfr.gt(0)
        ? "partial"
        : "unknown"
      : estimated
        ? "estimated"
        : "complete",
    unitsEstimated: state.components.some(
      (c) => c.unitsQuality === "estimated",
    ),
    asOf: dates.sort()[0] ?? "",
    sources: [...sources],
    prices,
  };
}
export function monthDueDate(month: string, day: number): string {
  if (
    !/^\d{4}-\d{2}$/.test(month) ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > 31
  )
    throw new Error("Giorno pensione non valido.");
  const [y, m] = month.split("-").map(Number);
  if (m < 1 || m > 12) throw new Error("Mese non valido.");
  return `${month}-${String(Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, "0")}`;
}
export const investmentValue = (
  market: number | null | undefined,
  capital: number,
) => market ?? capital;
