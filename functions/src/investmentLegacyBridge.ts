import { createHash } from "node:crypto";
import { isRecurringOverride } from "./domain/recurringProtection";
import { carryManualValue } from "./domain/investmentOperations";
import { db, ADMIN_UID } from "./shared";
import {
  Position,
  InvestmentEvent,
  replayPosition,
  valuePosition,
  dec,
} from "./domain/investmentLedger";
interface LegacyRow {
  type: string;
  category: string;
  account: string;
  date: string;
  amount: number;
  direction?: string;
  tfr?: number;
  recurring?: unknown;
  investmentOperationId?: string;
  investmentPositionId?: string;
  seriesId?: string;
  seriesOverride?: boolean;
  [key: string]: unknown;
}
export function pendingEventForRow(
  p: Position,
  id: string,
  row: LegacyRow,
): InvestmentEvent | null {
  if (
    row.type !== "investment" ||
    row.category !== p.categoryId ||
    row.recurring ||
    row.date > new Date().toISOString().slice(0, 10)
  )
    return null;
  if (row.date <= p.opening.date) return null;
  if (row.direction === "out")
    throw new Error(
      "Per disinvestire da una posizione collegata usa Disinvesti e le quote di esecuzione.",
    );
  const split =
    p.opening.futureAllocation ??
    (p.state.components.length === 1
      ? [{ componentId: p.state.components[0].id, percent: 100 }]
      : null);
  if (!split)
    throw new Error(
      "Definisci il riparto futuro prima di registrare contributi ricorrenti multicomparto.",
    );
  let amountLeft = dec(row.amount),
    tfrLeft = dec(row.tfr ?? 0);
  return {
    id: `legacy_${id}`,
    kind: "buy",
    date: row.date,
    sequence: Number(row.createdAt ?? 0),
    allocations: split
      .filter((v) => v.percent > 0)
      .map((v, n, all) => {
        const amount =
            n === all.length - 1
              ? amountLeft
              : dec(row.amount).mul(v.percent).div(100).toDecimalPlaces(2),
          tfr =
            n === all.length - 1
              ? tfrLeft
              : dec(row.tfr ?? 0)
                  .mul(v.percent)
                  .div(100)
                  .toDecimalPlaces(2);
        amountLeft = amountLeft.minus(amount);
        tfrLeft = tfrLeft.minus(tfr);
        return {
          componentId: v.componentId,
          amountEUR: amount.toString(),
          tfrEUR: tfr.toString(),
        };
      }),
  };
}
export async function legacyInvestmentMutation(
  ops: {
    id: string;
    data: LegacyRow | null;
    seriesTemplate?: LegacyRow;
    expectedTemplate?: LegacyRow;
    unlinkSeries?: string;
  }[],
  pendingOnly = false,
  requestId?: string,
) {
  if (!ops.length || ops.length > 180)
    throw new Error("Numero di modifiche non valido.");
  const root = db.doc(`users/${ADMIN_UID}`),
    txs = root.collection("transactions");
  const requestHash = createHash("sha256")
    .update(JSON.stringify(ops))
    .digest("hex");
  if (requestId && !/^[A-Za-z0-9_-]{1,100}$/.test(requestId))
    throw new Error("ID richiesta non valido.");
  await db.runTransaction(async (t) => {
    const receipt = requestId
      ? root.collection("investmentRequests").doc(requestId)
      : null;
    if (receipt) {
      const prior = await t.get(receipt);
      if (prior.exists) {
        if (prior.data()?.hash !== requestHash)
          throw new Error(
            "La richiesta è già stata salvata. Modifica la serie esistente dal registro.",
          );
        return;
      }
    }
    const [positions, settings, ...old] = await Promise.all([
      t.get(root.collection("investmentPositions")),
      t.get(root.collection("meta").doc("settings")),
      ...ops.map((o) => t.get(txs.doc(o.id))),
    ]);
    const ps = new Map(positions.docs.map((s) => [s.id, s.data() as Position]));
    const groupIds = new Set(
      [
        ...ops.map((o) => o.data?.groupId),
        ...old.map((s) => s.data()?.groupId),
      ].filter(Boolean) as string[],
    );
    const feeCandidates = new Map<string, any>();
    const groups = await Promise.all(
      [...groupIds].map((group) => t.get(txs.where("groupId", "==", group))),
    );
    for (const g of groups)
      for (const d of g.docs)
        if (d.data().type === "expense" && !d.data().recurring)
          feeCandidates.set(d.id, { id: d.id, ...d.data() });
    for (const o of ops) {
      if (!o.data) feeCandidates.delete(o.id);
      else if (o.data.type === "expense" && !o.data.recurring)
        feeCandidates.set(o.id, { id: o.id, ...o.data });
    }
    const feesFor = (row: LegacyRow) =>
      row.groupId
        ? [...feeCandidates.values()].filter(
            (f) => f.groupId === row.groupId && f.date === row.date,
          )
        : [];

    const categories = new Set(
        (settings.data()?.categories ?? []).map((c: { id: string }) => c.id),
      ),
      accounts = new Set(
        (settings.data()?.accounts ?? []).map((c: { id: string }) => c.id),
      );
    const events = new Map<string, InvestmentEvent[]>();
    for (const [key] of ps) {
      const e = await t.get(
        root.collection("investmentPositions").doc(key).collection("events"),
      );
      events.set(
        key,
        e.docs.map((d) => d.data() as InvestmentEvent),
      );
    }
    const priorCashByEvent = new Map(
      [...events].flatMap(([category, es]) =>
        es.map((e) => [category + ":" + e.id, (e as any).cash] as const),
      ),
    );
    const skipped = new Set<number>();
    const changed = new Set<string>(),
      eventWrites: {
        category: string;
        event: InvestmentEvent;
        row: LegacyRow;
      }[] = [];
    for (let n = 0; n < ops.length; n++) {
      const op = ops[n],
        prior = old[n].data() as LegacyRow | undefined,
        originalData = op.data;
      if (pendingOnly) {
        if (
          !prior ||
          prior.valuePending !== true ||
          prior.recurring ||
          prior.type !== "investment" ||
          prior.date > new Date().toISOString().slice(0, 10) ||
          !ps.has(prior.category)
        ) {
          skipped.add(n);
          continue;
        }
        op.data = { ...prior };
      }
      if (op.unlinkSeries) {
        if (!prior || prior.seriesId !== op.unlinkSeries) {
          skipped.add(n);
          continue;
        }
        const {
          seriesId: _series,
          recurring: _recurring,
          seriesMeta: _meta,
          ...fresh
        } = prior;
        op.data = fresh;
      }
      const data = op.data;
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(op.id))
        throw new Error("ID movimento non valido.");
      if (
        op.seriesTemplate &&
        prior &&
        (prior.seriesId !==
          (op.seriesTemplate.seriesId ?? op.seriesTemplate.id) ||
          isRecurringOverride(prior, op.seriesTemplate))
      ) {
        skipped.add(n);
        continue;
      }
      if (
        prior?.investmentOperationId &&
        !prior.investmentOperationId.startsWith("legacy_")
      )
        throw new Error(
          "Modifica questa operazione dal Registro operazioni della posizione.",
        );
      if (
        op.expectedTemplate &&
        prior &&
        (isRecurringOverride(prior, op.expectedTemplate) ||
          prior.seriesId !== op.expectedTemplate.seriesId ||
          prior.date !== op.expectedTemplate.date ||
          JSON.stringify(prior.recurring) !==
            JSON.stringify(op.expectedTemplate.recurring))
      )
        throw new Error("Serie cambiata. Riapri la modifica.");
      if (op.seriesTemplate && prior?.seriesOverride) continue;
      if (
        prior?.type === "refund" ||
        data?.type === "refund" ||
        prior?.creditCardSettlement ||
        data?.creditCardSettlement
      )
        throw new Error("Usa il modulo dedicato.");
      if (data?.type === "investment" && !ps.has(data.category))
        throw new Error(
          "Modifica separatamente le posizioni manuali e quelle collegate.",
        );
      if (
        data &&
        (!["investment", "income", "expense", "transfer"].includes(data.type) ||
          !Number.isFinite(data.amount) ||
          data.amount <= 0 ||
          data.amount > 1e9 ||
          !/^\d{4}-\d{2}-\d{2}$/.test(data.date) ||
          (!categories.has(data.category) &&
            !["altro", "__plusvalenza__", "__minusvalenza__"].includes(
              data.category,
            )) ||
          (data.account !== "" && !accounts.has(data.account)))
      )
        throw new Error("Movimento non valido.");
      for (const category of new Set(
        [prior?.category, data?.category].filter(Boolean) as string[],
      )) {
        const p = ps.get(category);
        if (!p) continue;
        if (
          prior &&
          prior.date <= p.opening.date &&
          !prior.recurring &&
          !pendingOnly
        )
          throw new Error(
            "Lo storico è incluso nel saldo iniziale: riallinea prima la posizione.",
          );
        const previous = events.get(category)!;
        const eventId = prior?.investmentOperationId ?? `legacy_${op.id}`;
        const oldEvent = previous.find((e) => e.id === eventId);
        if (oldEvent) {
          previous.splice(previous.indexOf(oldEvent), 1);
          const voidEvent = { ...oldEvent, voided: true };
          previous.push(voidEvent);
          eventWrites.push({ category, event: voidEvent, row: prior! });
        }
        if (data) {
          const event = pendingEventForRow(p, op.id, data);
          if (event) {
            event.id = eventId;
            event.sequence = oldEvent?.sequence ?? event.sequence;
            if (
              oldEvent &&
              !oldEvent.voided &&
              oldEvent.allocations.some((a) => a.units || a.priceEUR)
            )
              throw new Error(
                "Quote già assegnate: modifica dal Registro operazioni.",
              );
            const idx = previous.findIndex((e) => e.id === event.id);
            if (idx >= 0) previous.splice(idx, 1);
            previous.push(event);
            eventWrites.push({ category, event, row: data });
          }
        }
        changed.add(category);
      }
    }
    for (const key of changed) {
      const p = ps.get(key)!,
        state = replayPosition(p.opening, events.get(key)!);
      const next = {
        ...p,
        state,
        valuation: valuePosition(state, p.prices),
        manualValue: carryManualValue(
          p,
          valuePosition(state, p.prices),
          new Date().toISOString().slice(0, 10),
        ),
        revision: p.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      t.set(
        root.collection("investmentPositions").doc(key),
        JSON.parse(JSON.stringify(next)),
      );
      for(const component of state.components)t.set(root.collection('investmentPositions').doc(key).collection('components').doc(component.id),component);
      t.set(root.collection('investmentPositions').doc(key).collection('valuations').doc(String(next.revision)),{revision:next.revision,state,valuation:next.valuation,manualValue:next.manualValue??null,createdAt:next.updatedAt});
    }
    const siblingFor = (row: LegacyRow | null | undefined) =>
      row?.groupId
        ? ops.find(
            (o) =>
              o.data?.type === "investment" &&
              o.data.groupId === row.groupId &&
              o.data.date === row.date &&
              ps.has(o.data.category),
          )
        : undefined;
    for (const w of eventWrites)
      t.set(
        root
          .collection("investmentPositions")
          .doc(w.category)
          .collection("events")
          .doc(w.event.id),
        JSON.parse(
          JSON.stringify({
            ...w.event,
            cash: {
              account: w.row.account,
              feeEUR: feesFor(w.row)
                .reduce((sum, f) => sum + Number(f.amount), 0)
                .toFixed(2),
              ...(feesFor(w.row)[0]
                ? { feeAccount: feesFor(w.row)[0].account }
                : {}),
              description: w.row.description ?? "Versamento ricorrente",
              ...(w.row.seriesId ? { seriesId: w.row.seriesId } : {}),
              seriesOverride: w.row.seriesOverride ?? false,
            },
            sourceTransactionId: w.event.id.slice(7),
            sourceFeeTransactionIds: feesFor(w.row).map((f) => f.id),
          }),
        ),
      );
    for (let n = 0; n < ops.length; n++) {
      const op = ops[n],
        prior = old[n].data();
      if (skipped.has(n)) continue;
      if (op.seriesTemplate && prior?.seriesOverride) continue;
      if (op.data) {
        const data = { ...op.data };
        if (
          ps.has(data.category) &&
          data.type === "investment" &&
          !data.recurring
        ) {
          data.investmentPositionId = data.category;
          data.investmentOperationId =
            prior?.investmentOperationId ?? `legacy_${op.id}`;
        }
        const sibling =
          data.type === "expense" && !data.recurring
            ? siblingFor(data)
            : undefined;
        if (sibling) {
          data.investmentPositionId = sibling.data!.category;
          data.investmentOperationId = `legacy_${sibling.id}`;
        }
        delete data.valueEffect;
        delete data.valuePending;
        delete data.refundedTotal;
        if (
          data.type === "investment" &&
          data.date > new Date().toISOString().slice(0, 10) &&
          !data.recurring
        )
          data.valuePending = true;
        if (op.seriesTemplate)
          data.seriesOverride = prior?.seriesOverride ?? false;
        t.set(txs.doc(op.id), JSON.parse(JSON.stringify(data)));
      } else t.delete(txs.doc(op.id));
    }
    if (receipt)
      t.create(receipt, {
        hash: requestHash,
        createdAt: new Date().toISOString(),
      });
  });
}
