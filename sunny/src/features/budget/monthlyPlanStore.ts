import { doc, getDocFromServer, runTransaction } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { MonthlyPlanV2 } from './monthlyPlanV2';
import { PlanConflictError } from './monthlyBudgetStore';

const planDoc = (uid: string, month: string) => doc(db, 'users', uid, 'monthlyPlans', month);

export type SavedMonthlyPlan = MonthlyPlanV2 & { revision?: number };

export async function loadMonthlyPlan(uid: string, month: string): Promise<SavedMonthlyPlan | null> {
  const snap = await getDocFromServer(planDoc(uid, month));
  return snap.exists() ? snap.data() as SavedMonthlyPlan : null;
}

export async function saveMonthlyPlan(uid: string, plan: MonthlyPlanV2, expectedRevision: number | null): Promise<SavedMonthlyPlan> {
  return runTransaction(db, async tx => {
    const ref = planDoc(uid, plan.month);
    const snap = await tx.get(ref);
    const revision = snap.exists() ? snap.data().revision ?? 0 : null;
    if (revision !== expectedRevision) throw new PlanConflictError();
    const saved = { ...plan, revision: (revision ?? 0) + 1 };
    tx.set(ref, saved, { merge: true });
    return saved;
  });
}
