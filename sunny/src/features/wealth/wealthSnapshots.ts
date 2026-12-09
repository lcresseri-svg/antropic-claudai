/**
 * Firestore I/O for wealth snapshots — kept separate from the pure builder
 * (wealthSnapshotCore.ts) so the logic stays unit-testable without Firebase.
 */
import { doc, getDoc, runTransaction, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { WealthSnapshot, BackfillPlanEntry } from './wealthSnapshotCore';

export * from './wealthSnapshotCore';

/** A manual regeneration or reviewed backfill can update an existing snapshot. */
export async function saveWealthSnapshot(uid: string, snapshot: WealthSnapshot): Promise<void> {
  const batch = writeBatch(db);
  batch.set(doc(db, 'users', uid, 'meta', 'wealthSnapshotEdit'), { at: serverTimestamp() });
  batch.set(doc(db, 'users', uid, 'wealthSnapshots', snapshot.dateKey), snapshot);
  await batch.commit();
}

/** Opening Sunny can create the day's snapshot once, across all devices. */
export async function captureWealthSnapshotIfMissing(uid: string, snapshot: WealthSnapshot): Promise<void> {
  const ref = doc(db, 'users', uid, 'wealthSnapshots', snapshot.dateKey);
  await runTransaction(db, async tx => {
    if (!(await tx.get(ref)).exists()) tx.set(ref, snapshot);
  });
}

/** True when a snapshot already exists for the given day. */
export async function hasWealthSnapshot(uid: string, dateKey: string): Promise<boolean> {
  return (await getDoc(doc(db, 'users', uid, 'wealthSnapshots', dateKey))).exists();
}

/** APPLY a reviewed backfill plan. Sequential writes, skips 'missing' entries. */
export async function applyWealthBackfill(uid: string, plan: BackfillPlanEntry[]): Promise<number> {
  let written = 0;
  for (const entry of plan) {
    if (!entry.snapshot) continue;
    await saveWealthSnapshot(uid, entry.snapshot);
    written++;
  }
  return written;
}
