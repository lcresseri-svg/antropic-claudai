import { db, ADMIN_UID } from "./shared";
/** Cash-account edits preserve quantity/cost and update a linked operation as a unit. */
export async function patchInvestmentAccounts(
  ids: string[],
  patch: Record<string, unknown>,
) {
  if (
    !Array.isArray(ids) ||
    ids.length > 180 ||
    !ids.length ||
    Object.keys(patch).some((k) => k !== "account") ||
    typeof patch.account !== "string"
  )
    throw new Error(
      "Per cambiare tipo o categoria di una posizione collegata, usa il suo registro e il riallineamento.",
    );
  const root = db.doc(`users/${ADMIN_UID}`),
    col = root.collection("transactions");
  await db.runTransaction(async (t) => {
    const [settings, ...snaps] = await Promise.all([
      t.get(root.collection("meta").doc("settings")),
      ...ids.map((id) => t.get(col.doc(id))),
    ]);
    if (
      !(settings.data()?.accounts ?? []).some(
        (a: { id: string }) => a.id === patch.account,
      )
    )
      throw new Error("Conto non valido.");
    const writes = new Map<string, Record<string, unknown>>(),
      events = new Map<
        string,
        {
          ref: FirebaseFirestore.DocumentReference;
          cash: Record<string, unknown>;
        }
      >(),
      positions = new Map<string, FirebaseFirestore.DocumentSnapshot>();
    for (const s of snaps) {
      if (!s.exists) continue;
      const row = s.data()!;
      if (row.type === "refund" || row.creditCardSettlement || row.refundOf)
        throw new Error(
          "Usa il modulo dedicato per rimborsi e addebiti automatici.",
        );
      if (!row.investmentPositionId || !row.investmentOperationId) {
        writes.set(s.id, { account: patch.account });
        continue;
      }
      const eventRef = root
        .collection("investmentPositions")
        .doc(row.investmentPositionId)
        .collection("events")
        .doc(row.investmentOperationId);
      const [event, position, siblings] = await Promise.all([
        t.get(eventRef),
        t.get(eventRef.parent.parent!),
        t.get(
          col.where("investmentOperationId", "==", row.investmentOperationId),
        ),
      ]);
      if (!event.exists)
        throw new Error("Contributo futuro: modifica il conto dal suo modulo.");
      const cash = {
        ...(events.get(eventRef.path)?.cash ?? event.data()!.cash),
      };
      const fee = row.type === "expense" && row.category === "altro";
      if (fee) cash.feeAccount = patch.account;
      else {
        cash.account = patch.account;
        cash.seriesOverride = true;
      }
      events.set(eventRef.path, { ref: eventRef, cash });
      positions.set(position.ref.path, position);
      for (const sibling of siblings.docs) {
        const r = sibling.data(),
          isFee = r.type === "expense" && r.category === "altro";
        if (fee ? sibling.id === s.id : !isFee || !cash.feeAccount)
          writes.set(sibling.id, {
            account: patch.account,
            seriesOverride: true,
          });
      }
    }
    if (writes.size + events.size + positions.size > 450)
      throw new Error("Suddividi la selezione in gruppi più piccoli.");
    for (const [id, data] of writes) t.update(col.doc(id), data);
    for (const e of events.values()) t.update(e.ref, { cash: e.cash });
    for (const p of positions.values())
      t.update(p.ref, {
        revision: (p.data()?.revision ?? 0) + 1,
        updatedAt: new Date().toISOString(),
      });
  });
}
