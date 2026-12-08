import { materializeRecurringTransactions } from "./recurring";
import { patchInvestmentAccounts } from "./investmentBulkPatch";
import {
  legacyInvestmentMutation,
  pendingEventForRow,
} from "./investmentLegacyBridge";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { createHash } from "node:crypto";
import { db, ADMIN_UID, logError } from "./shared";
import {
  Opening,
  Instrument,
  Position,
  InvestmentEvent,
  Quote,
  openPosition,
  replayPosition,
  valuePosition,
  dec,
  validDate,
  instrumentKey,
} from "./domain/investmentLedger";
import {
  cashRows,
  CashOperation,
  applyEvent,
} from "./domain/investmentOperations";
import { duePeriod, validateInstrument } from "./domain/investmentSources";
import { fetchInvestmentQuote } from "./investmentQuotes";
const runtime = {
  region: "europe-west1",
  serviceAccount: "sunny-qoutes@sunny-a2a98.iam.gserviceaccount.com",
  timeoutSeconds: 120,
  memory: "512MiB" as const,
};
const clean = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const id = (s: unknown) => {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(s))
    throw new Error("Identificativo non valido.");
  return s;
};
const user = () => db.doc(`users/${ADMIN_UID}`);
const configRef = () => user().collection("meta").doc("investmentAutomation");
const positionRef = (category: string) =>
  user().collection("investmentPositions").doc(id(category));
interface Settings {
  categories: {
    id: string;
    kind: string;
    label?: string;
    initialBalance?: number;
  }[];
  accounts: { id: string }[];
}
export function assertInvestmentAdmin(uid: string | undefined) {
  if (uid !== ADMIN_UID)
    throw new HttpsError("permission-denied", "Anteprima riservata all’admin.");
}
async function latestTitleQuote(instrument: Instrument): Promise<Quote> {
  const quote = await fetchInvestmentQuote(instrument, "");
  if (Date.now() - Date.parse(quote.asOf) > 7 * 86400000) {
    throw new Error("La quotazione risale a più di sette giorni fa. Aggiorna il foglio Quotazioni e riprova.");
  }
  return quote;
}

async function getPrices(
  opening: Opening,
  periods?: Record<string, string>,
): Promise<Record<string, Quote>> {
  const prices: Record<string, Quote> = {};
  await Promise.all(
    opening.components.map(async (c) => {
      const period =
        periods?.[c.id] ??
        (c.instrument.assetClass === "pension" ? "" : opening.date);
      prices[c.id] = await fetchInvestmentQuote(c.instrument, period);
    }),
  );
  return prices;
}
function snapshot(position: Position) {
  return {
    revision: position.revision,
    state: position.state,
    valuation: position.valuation,
    manualValue: position.manualValue ?? null,
    lastQuoteReview: position.lastQuoteReview ?? null,
    createdAt: position.updatedAt,
  };
}
async function savePosition(
  trx: FirebaseFirestore.Transaction,
  ref: FirebaseFirestore.DocumentReference,
  p: Position,
) {
  trx.set(ref, clean(p));
  for (const c of p.state.components)
    trx.set(ref.collection("components").doc(c.id), clean(c));
  trx.set(
    ref.collection("valuations").doc(String(p.revision)),
    clean(snapshot(p)),
  );
}
export async function refresh(
  category: string,
  scheduled = false,
  configRevision?: number,
) {
  const ref = positionRef(category),
    before = await ref.get();
  if (!before.exists) throw new Error("Posizione non collegata.");
  const p = before.data() as Position;
  if (scheduled && p.mode !== "automatic") return;
  const cfg = await configRef().get();
  const now = new Date();
  const periods = Object.fromEntries(
    p.state.components.map((c) => [
      c.id,
      scheduled
        ? duePeriod(
            c.instrument.assetClass,
            now,
            cfg.data()?.pensionDay ?? 15,
            c.instrument.exchange ?? "BIT",
          )
        : c.instrument.assetClass === "pension"
          ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
              .toISOString()
              .slice(0, 7)
          : now.toISOString().slice(0, 10),
    ]),
  );
  if (Object.values(periods).some((v) => !v)) return;
  const key = createHash("sha256")
    .update(category + JSON.stringify(periods))
    .digest("hex");
  const job = db.collection("investmentSyncJobs").doc(key);
  if (scheduled) {
    const leased = await db.runTransaction(async (t) => {
      const j = await t.get(job);
      if (j.data()?.complete || j.data()?.leaseUntil > Date.now()) return false;
      t.set(
        job,
        {
          leaseUntil: Date.now() + 150000,
          attempts: (j.data()?.attempts ?? 0) + 1,
          category,
          periods,
          lastAttemptAt: now.toISOString(),
        },
        { merge: true },
      );
      return true;
    });
    if (!leased) return;
  }
  try {
    if (
      scheduled &&
      p.state.components.every(
        (c) => p.prices[c.id]?.period >= (periods[c.id] ?? ""),
      )
    ) {
      await job.set(
        { complete: true, leaseUntil: 0, completedAt: now.toISOString() },
        { merge: true },
      );
      return;
    }
    const prices = await getPrices(
      p.opening,
      periods as Record<string, string>,
    );
    for (const c of p.state.components) {
      const previous = p.prices[c.id];
      if (
        previous &&
        dec(c.units).gt(0) &&
        dec(prices[c.id].priceEUR)
          .div(previous.priceEUR)
          .minus(1)
          .abs()
          .gt(".5")
      )
        throw new Error(
          "Variazione anomala: verifica operazioni societarie e riallinea le quote.",
        );
    }

    await db.runTransaction(async (trx) => {
      const [latest, settings] = await Promise.all([
        trx.get(ref),
        trx.get(configRef()),
      ]);
      const current = latest.data() as Position;
      if (
        scheduled &&
        (!settings.data()?.enabled ||
          settings.data()?.revision !== configRevision ||
          current.mode !== "automatic")
      )
        return;
      if (current.revision !== p.revision)
        throw new Error("Posizione cambiata: ripeti l’aggiornamento.");
      const next: Position = {
        ...current,
        prices,
        valuation: valuePosition(current.state, prices),
        manualValue: null,
        revision: current.revision + 1,
        updatedAt: now.toISOString(),
        lastSuccessAt: now.toISOString(),
        lastAttemptAt: now.toISOString(),
        status: "ready",
        error: "",
      };
      await savePosition(trx, ref, next);
      if (scheduled)
        trx.set(
          job,
          { complete: true, leaseUntil: 0, completedAt: now.toISOString() },
          { merge: true },
        );
      for (const c of current.state.components) {
        const q = prices[c.id];
        const r = db
          .collection("investmentInstruments")
          .doc(
            createHash("sha256")
              .update(instrumentKey(c.instrument))
              .digest("hex"),
          );
        trx.set(r, clean(c.instrument), { merge: true });
        trx.set(
          r.collection("quotes").doc(
            createHash("sha256")
              .update(q.asOf + q.priceEUR)
              .digest("hex"),
          ),
          q,
        );
      }
    });
  } catch (error) {
    await db.runTransaction(async (t) => {
      const [latest, cfg] = await Promise.all([t.get(ref), t.get(configRef())]);
      if (
        scheduled &&
        (!cfg.data()?.enabled || cfg.data()?.revision !== configRevision)
      )
        return;
      if (latest.data()?.revision === p.revision)
        t.update(ref, {
          status:
            error instanceof Error && /anomala/.test(error.message)
              ? "needs-review"
              : error instanceof Error &&
                  /pubblicat|seduta attesa/.test(error.message)
                ? "waiting-publication"
                : "source-error",
          lastAttemptAt: now.toISOString(),
          error:
            error instanceof Error ? error.message : "Fonte non disponibile",
        });
      if (scheduled)
        t.set(
          job,
          { leaseUntil: 0, error: "Fonte non disponibile" },
          { merge: true },
        );
    });
    throw error;
  }
}
export const investmentAutomation = onCall(runtime, async (request) => {
  assertInvestmentAdmin(request.auth?.uid);
  if (JSON.stringify(request.data ?? {}).length > 60000)
    throw new HttpsError("invalid-argument", "Richiesta troppo grande.");
  const d = request.data ?? {};
  try {
    if (d.action === "catchUpRecurring") {
      await materializeRecurringTransactions(ADMIN_UID, true);
      return { ok: true };
    }
    if (d.action === "bulkPatch") {
      await patchInvestmentAccounts(d.ids, d.patch);
      return { ok: true };
    }
    if (d.action === "reconcilePending") {
      await legacyInvestmentMutation(
        d.ids.map((id: string) => ({ id, data: null })),
        true,
      );
      return { ok: true };
    }
    if (d.action === "legacyOps") {
      await legacyInvestmentMutation(d.ops, false, d.requestId);
      return { ok: true };
    }
    if (d.action === "config") {
      if (
        typeof d.enabled !== "boolean" ||
        !Number.isInteger(d.pensionDay) ||
        d.pensionDay < 1 ||
        d.pensionDay > 31
      )
        throw new Error("Configurazione non valida.");
      await db.runTransaction(async (t) => {
        const old = await t.get(configRef());
        if (d.expectedRevision !== (old.data()?.revision ?? 0))
          throw new Error("Configurazione cambiata. Riapri la schermata.");
        t.set(configRef(), {
          enabled: d.enabled,
          pensionDay: d.pensionDay,
          revision: (old.data()?.revision ?? 0) + 1,
          updatedAt: new Date().toISOString(),
        });
      });
      return { ok: true };
    }
    if (d.action === "lookupTitleQuote") {
      const instrument = d.instrument as Instrument | undefined;
      if (instrument?.provider !== "sheets") {
        throw new Error("Cerca un titolo o ETF presente nel foglio Quotazioni.");
      }
      return { quote: await latestTitleQuote(instrument) };
    }
    const ref = positionRef(d.categoryId);
    if (d.action === "previewOpen" || d.action === "open") {
      const opening = d.opening as Opening;
      const todayRome = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(new Date());
      if (opening.date > todayRome) throw new Error("La data del saldo non può essere futura.");
      let state = openPosition(opening);
      for (const c of opening.components) validateInstrument(c.instrument);
      const sourceQuery = user().collection("transactions");
      const includedSources = (snapshot: FirebaseFirestore.QuerySnapshot) => {
        const all = snapshot.docs.map((doc) => ({
          id: doc.id,
          ...doc.data(),
        })) as any[];
        return all
          .filter(
            (row) =>
              row.category === d.categoryId &&
              row.type === "investment" &&
              !row.recurring &&
              row.date > opening.date &&
              row.date <= new Date().toISOString().slice(0, 10),
          )
          .map((row) => ({
            row,
            fees: row.groupId
              ? all.filter(
                  (f) =>
                    f.type === "expense" &&
                    !f.recurring &&
                    f.groupId === row.groupId &&
                    f.date === row.date,
                )
              : [],
          }));
      };
      const captured = includedSources(await sourceQuery.get());
      const seed = { categoryId: d.categoryId, opening, state } as Position;
      const openingEvents = captured.map(({ row, fees }) => ({
        event: pendingEventForRow(seed, row.id, row)!,
        row,
        fees,
      }));
      state = replayPosition(
        opening,
        openingEvents.map((v) => v.event),
      );
      const sourceFingerprint = JSON.stringify(captured);
      const title = opening.components.length === 1 ? opening.components[0] : undefined;
      const prices = title?.instrument.provider === "sheets"
        ? { [title.id]: await latestTitleQuote(title.instrument) }
        : await getPrices(opening);
      const valuation = valuePosition(state, prices);
      const previewHash = createHash("sha256")
        .update(JSON.stringify({ opening, prices, sourceFingerprint }))
        .digest("hex");
      if (d.action === "previewOpen")
        return {
          state,
          valuation,
          prices,
          previewHash,
          afterCutoffCount: openingEvents.length,
        };
      // Commit exactly the observations reviewed by the user; validate each observation again.
      const confirmedPrices = d.prices as Record<string, Quote>;
      if (
        createHash("sha256")
          .update(
            JSON.stringify({
              opening,
              prices: confirmedPrices,
              sourceFingerprint,
            }),
          )
          .digest("hex") !== d.previewHash
      )
        throw new Error("Anteprima non valida.");
      for (const c of state.components) {
        const q = confirmedPrices[c.id];
        if (
          !q ||
          q.instrumentKey !== instrumentKey(c.instrument) ||
          Date.now() - Date.parse(q.asOf) > 400 * 86400000
        )
          throw new Error("Quotazione anteprima non valida.");
      }
      // Never trust client prices: the source observations must still match those just retrieved.
      if (JSON.stringify(prices) !== JSON.stringify(confirmedPrices))
        throw new Error("Quotazione cambiata: aggiorna l’anteprima.");
      const p: Position = {
        categoryId: d.categoryId,
        opening,
        state,
        prices,
        valuation,
        mode: "automatic",
        revision: 1,
        manualValue: null,
        status: "ready",
        updatedAt: new Date().toISOString(),
        lastSuccessAt: new Date().toISOString(),
      };
      await db.runTransaction(async (t) => {
        const [existing, settings, freshSource] = await Promise.all([
          t.get(ref),
          t.get(user().collection("meta").doc("settings")),
          t.get(sourceQuery),
        ]);
        if (JSON.stringify(includedSources(freshSource)) !== sourceFingerprint)
          throw new Error("Movimenti cambiati: aggiorna l’anteprima.");
        if (existing.exists) throw new Error("Posizione già collegata.");
        const cats = (settings.data()?.categories ??
          []) as Settings["categories"];
        if (!cats.some((c) => c.id === d.categoryId && c.kind === "investment"))
          throw new Error("Categoria investimento non trovata.");
        if (openingEvents.reduce((s, e) => s + 2 + e.fees.length, 0) > 450)
          throw new Error(
            "Troppi movimenti dopo il saldo: scegli un rendiconto più recente.",
          );
        for (const { event, row, fees } of openingEvents) {
          t.set(
            ref.collection("events").doc(event.id),
            clean({
              ...event,
              sourceTransactionId: row.id,
              sourceFeeTransactionIds: fees.map((f) => f.id),
              cash: {
                account: row.account ?? "",
                feeEUR: fees.reduce((s, f) => s + f.amount, 0).toFixed(2),
                ...(fees[0] ? { feeAccount: fees[0].account } : {}),
                description: row.description ?? "Versamento esistente",
                notes: row.notes ?? "",
                ...(row.statsSpreadMonths
                  ? { statsSpreadMonths: row.statsSpreadMonths }
                  : {}),
                ...(row.seriesId ? { seriesId: row.seriesId } : {}),
                seriesOverride: row.seriesOverride ?? false,
              },
            }),
          );
          for (const source of [row, ...fees])
            t.update(user().collection("transactions").doc(source.id), {
              investmentPositionId: d.categoryId,
              investmentOperationId: event.id,
            });
        }
        await savePosition(t, ref, p);
      });
      return { ok: true };
    }
    if (d.action === "previewQuoteReview" || d.action === "acceptQuoteReview") {
      const snap = await ref.get();
      if (!snap.exists) throw new Error("Posizione non trovata.");
      const p = snap.data() as Position;
      if (p.revision !== d.expectedRevision)
        throw new Error("Posizione cambiata: aggiorna l’anteprima.");
      const prices = await getPrices(p.opening);
      const valuation = valuePosition(p.state, prices);
      const previewHash = createHash("sha256")
        .update(JSON.stringify({ revision: p.revision, prices }))
        .digest("hex");
      if (d.action === "previewQuoteReview")
        return {
          before: p.manualValue?.valueEUR ?? p.valuation.valueEUR,
          after: valuation.valueEUR,
          prices,
          previewHash,
          revision: p.revision,
        };
      if (
        d.previewHash !== previewHash ||
        typeof d.reason !== "string" ||
        !d.reason.trim()
      )
        throw new Error("Conferma anteprima e motivo della rettifica.");
      await db.runTransaction(async (t) => {
        const fresh = await t.get(ref);
        if (fresh.data()?.revision !== p.revision)
          throw new Error("Posizione cambiata.");
        await savePosition(t, ref, {
          ...p,
          prices,
          valuation,
          manualValue: null,
          status: "ready",
          error: "",
          revision: p.revision + 1,
          updatedAt: new Date().toISOString(),
          lastQuoteReview: {
            reason: d.reason.trim(),
            at: new Date().toISOString(),
          },
        });
      });
      return { ok: true };
    }
    if (d.action === "refresh") {
      await refresh(d.categoryId);
      return { ok: true };
    }
    const eventsRef = ref.collection("events");
    return await db.runTransaction(async (t) => {
      const [snap, eventsSnap, settingsSnap] = await Promise.all([
        t.get(ref),
        t.get(eventsRef),
        t.get(user().collection("meta").doc("settings")),
      ]);
      if (!snap.exists) throw new Error("Posizione non collegata.");
      const p = snap.data() as Position;
      if (p.revision !== d.expectedRevision)
        throw new Error("Posizione cambiata. Riapri l’anteprima.");
      if (d.action === "allocation") {
        const opening = { ...p.opening, futureAllocation: d.futureAllocation };
        openPosition(opening);
        if (d.preview)
          return {
            effectiveValueEUR: p.manualValue?.valueEUR ?? p.valuation.valueEUR,
            before: p.state,
            after: p.state,
            valuation: p.valuation,
            cash: [],
            revision: p.revision,
          };
        if (d.previewRevision !== p.revision)
          throw new Error("Aggiorna l’anteprima.");
        await savePosition(t, ref, {
          ...p,
          opening,
          revision: p.revision + 1,
          updatedAt: new Date().toISOString(),
        });
        return { ok: true };
      }
      if (d.action === "mode") {
        if (!["manual", "automatic"].includes(d.mode))
          throw new Error("Modalità non valida.");
        if (d.mode === "automatic" && p.manualValue && !d.confirmManualValue)
          throw new Error(
            "Conferma l’anteprima del passaggio dal valore manuale a quello calcolato.",
          );
        const next = {
          ...p,
          mode: d.mode,
          manualValue: d.mode === "automatic" ? null : (p.manualValue ?? null),
          revision: p.revision + 1,
          updatedAt: new Date().toISOString(),
        };
        await savePosition(t, ref, next);
        return { ok: true };
      }
      if (d.action === "manualValue") {
        if (
          !validDate(d.date) || d.date<p.opening.date ||
          d.date > new Date().toISOString().slice(0, 10) ||
          dec(d.valueEUR).lt(0)
        )
          throw new Error("Valore o data non validi.");
        const next: Position = {
          ...p,
          mode: "manual",
          manualValue: {
            valueEUR: dec(d.valueEUR).toFixed(2),
            date: d.date,
            ledgerRevision: p.revision + 1,
          },
          revision: p.revision + 1,
          updatedAt: new Date().toISOString(),
        };
        await savePosition(t, ref, next);
        return { ok: true };
      }
      if (!["previewEvent", "event"].includes(d.action))
        throw new Error("Azione sconosciuta.");
      const event = d.event as InvestmentEvent;
      id(event.id);
      if (event.date > new Date().toISOString().slice(0, 10))
        throw new Error("Registra le quote solo dopo l’esecuzione.");
      const old = eventsSnap.docs.find((e) => e.id === event.id)?.data();
      event.sequence = old?.sequence ?? p.revision + 1;
      event.revision = (old?.revision ?? 0) + 1;
      const events = eventsSnap.docs.map((e) => e.data() as InvestmentEvent);
      const next = applyEvent(p, events, event);
      const cash = (
        d.cash || old?.cash
          ? {
              ...old?.cash,
              ...d.cash,
              ...(old?.cash?.seriesId
                ? { seriesId: old.cash.seriesId, seriesOverride: true }
                : {}),
            }
          : undefined
      ) as CashOperation | undefined;
      const settings = settingsSnap.data() as Settings;
      if (["buy", "sell"].includes(event.kind)) {
        if (
          !cash ||
          typeof cash.description !== "string" ||
          cash.description.length > 200 ||
          (!settings.accounts.some((a) => a.id === cash.account) &&
            cash.account !== "") ||
          (cash.feeAccount !== undefined &&
            !settings.accounts.some((a) => a.id === cash.feeAccount))
        )
          throw new Error("Conto o descrizione non validi.");
        if (event.kind === "sell" && !cash.account)
          throw new Error("Seleziona il conto di accredito.");
      }
      const all = events.filter((e) => e.id !== event.id).concat(event);
      const generated = new Map<string, Record<string, unknown>[]>();
      for (const e of all) {
        if (!["buy", "sell"].includes(e.kind)) continue;
        const c =
          e.id === event.id
            ? cash
            : eventsSnap.docs.find((v) => v.id === e.id)?.data().cash;
        if (!c) throw new Error("Dati cassa mancanti.");
        generated.set(
          e.id,
          cashRows(next, e, {
            ...c,
            ...(c.seriesId &&
            all.some(
              (a) =>
                a.kind === "assign" && a.pendingEventId === e.id && !a.voided,
            )
              ? { seriesOverride: true }
              : {}),
          }),
        );
      }
      const previewHash = createHash("sha256")
        .update(
          JSON.stringify(
            clean({
              event,
              cash: cash ?? null,
              revision: p.revision,
              after: next.state,
            }),
          ),
        )
        .digest("hex");
      if (d.action === "previewEvent")
        return clean({
          previewHash,
          effectiveValueEUR:
            next.manualValue?.valueEUR ?? next.valuation.valueEUR,
          before: p.state,
          after: next.state,
          valuation: next.valuation,
          cash: generated.get(event.id) ?? [],
          revision: p.revision,
        });
      if (d.previewRevision !== p.revision || d.previewHash !== previewHash)
        throw new Error("Conferma prima l’anteprima aggiornata.");
      const financial = user().collection("transactions");
      const prev = await t.get(
        financial.where("investmentPositionId", "==", d.categoryId),
      );
      const legacySources = eventsSnap.docs.filter(
        (e) => e.data().sourceTransactionId,
      );
      const legacyDocs = await Promise.all(
        legacySources.flatMap((e) =>
          [
            e.data().sourceTransactionId,
            ...(e.data().sourceFeeTransactionIds ?? []),
          ].map((sourceId) => t.get(financial.doc(sourceId))),
        ),
      );
      const wanted = new Map<string, Record<string, unknown>>();
      for (const [eventId, rows] of generated) {
        const metadata = eventsSnap.docs.find((e) => e.id === eventId)?.data();
        const sourceIds = metadata?.sourceTransactionId
          ? [
              metadata.sourceTransactionId,
              ...(metadata.sourceFeeTransactionIds ?? []),
            ]
          : [];
        rows.forEach((row, n) => {
          const sourceId = sourceIds[n];
          const original = sourceId
            ? legacyDocs.find((s) => s.id === sourceId)?.data()
            : undefined;
          const key = sourceId ?? `auto_${eventId}_${n}`;
          let payload: Record<string, unknown> =
            original && eventId !== event.id
              ? { ...original }
              : {
                  ...original,
                  ...row,
                  ...(original?.groupId ? { groupId: original.groupId } : {}),
                  createdAt: original?.createdAt ?? Date.now(),
                };
          if(row.seriesOverride&&row.seriesId)payload.seriesOverride=true;
          if (eventId === event.id && cash?.notes === "") delete payload.notes;
          wanted.set(key, payload);
        });
        // Multiple historical fee rows retain their distinct accounts and identities until explicit editing.
        if (eventId !== event.id)
          for (const sourceId of sourceIds.slice(rows.length)) {
            const original = legacyDocs.find((s) => s.id === sourceId)?.data();
            if (original) wanted.set(sourceId, original);
          }
      }
      // Replaying history may change later sales; update only rows whose financial fields changed.
      let writes = 0;
      for (const oldDoc of legacyDocs) {
        if (oldDoc.exists && !prev.docs.some((d) => d.id === oldDoc.id)) {
          const row = wanted.get(oldDoc.id);
          if (row) {
            row.createdAt = oldDoc.data()?.createdAt ?? row.createdAt;
            t.set(oldDoc.ref, clean(row));
            wanted.delete(oldDoc.id);
          } else t.delete(oldDoc.ref);
          writes++;
        }
      }
      const ownedEvents = new Set(all.map((e) => e.id));
      for (const oldRow of prev.docs) {
        if (!ownedEvents.has(oldRow.data().investmentOperationId)) continue;
        const row = wanted.get(oldRow.id);
        if (!row) {
          t.delete(oldRow.ref);
          writes++;
        } else {
          row.createdAt = oldRow.data().createdAt ?? row.createdAt;
          if (
            JSON.stringify(clean(row)) !== JSON.stringify(clean(oldRow.data()))
          ) {
            t.set(oldRow.ref, clean(row));
            writes++;
          }
          wanted.delete(oldRow.id);
        }
      }
      for (const [key, row] of wanted) {
        t.set(financial.doc(key), clean(row));
        writes++;
      }
      if (writes > 400)
        throw new Error(
          "Troppe operazioni successive da ricalcolare: suddividi la rettifica.",
        );
      t.set(
        eventsRef.doc(event.id),
        clean({
          ...event,
          ...(cash ? { cash } : {}),
          ...(old?.sourceTransactionId
            ? {
                sourceTransactionId: old.sourceTransactionId,
                sourceFeeTransactionIds: old.sourceFeeTransactionIds ?? [],
              }
            : {}),
        }),
      );
      await savePosition(t, ref, next);
      return { ok: true };
    });
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    logError("investmentAutomation", error);
    throw new HttpsError(
      "failed-precondition",
      error instanceof Error ? error.message : "Operazione non riuscita.",
    );
  }
});
export const syncInvestmentValuations = onSchedule(
  { ...runtime, schedule: "*/30 * * * *", timeZone: "UTC" },
  async () => {
    const cfg = await configRef().get();
    if (!cfg.data()?.enabled) return;
    const positions = await user().collection("investmentPositions").get();
    for (const p of positions.docs) {
      try {
        await refresh(p.id, true, cfg.data()?.revision);
      } catch (error) {
        logError("syncInvestmentValuations", error);
      }
    }
  },
);
