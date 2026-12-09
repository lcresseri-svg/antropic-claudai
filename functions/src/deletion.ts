import { onDocumentDeleted } from 'firebase-functions/v2/firestore';
import { Timestamp } from 'firebase-admin/firestore';
import { region } from 'firebase-functions/v1';
import { db } from './shared';

// ─────────────────────────────────────────────────────────────────────────────
// USER CLEANUP
//
// When a user document is deleted (e.g. via account deletion flow),
// delete all their transactions and settings to avoid orphaned data.
// ─────────────────────────────────────────────────────────────────────────────

export const settingsDeletionMarker = (uid: string) => db.collection('settingsDeletionMarkers').doc(uid);

async function purgeUserData(uid: string): Promise<void> {
  const removeOwned = async (collection: string, field: string) => {
    const docs = await db.collection(collection).where(field, '==', uid).get();
    for (let i = 0; i < docs.size; i += 400) {
      const batch = db.batch();
      for (const snap of docs.docs.slice(i, i + 400)) batch.delete(snap.ref);
      await batch.commit();
    }
  };

  await Promise.all([
    db.recursiveDelete(db.collection('users').doc(uid)),
    removeOwned('expenseTokens', 'uid'),
    removeOwned('feedback', 'userId'),
  ]);
  console.log('onUserDeleted: purged all data for user', uid);
}

export const onUserDeleted = onDocumentDeleted(
  { document: 'users/{userId}', region: 'europe-west1', timeoutSeconds: 540, memory: '512MiB', retry: true },
  event => purgeUserData(event.params.userId),
);

// Only a confirmed Firebase Auth deletion or a privileged root deletion can
// cascade into protected settings history. Legacy accounts can lack a root.
export const onSettingsUserDeleted = region('europe-west1').runWith({
  failurePolicy: true, timeoutSeconds: 540, memory: '512MB',
}).auth.user().onDelete(async user => {
  const root = db.collection('users').doc(user.uid);
  const handedOff = await db.runTransaction(async tx => {
    const exists = (await tx.get(root)).exists;
    // Keep an expiring tombstone past the lifetime of an already minted ID token.
    tx.set(settingsDeletionMarker(user.uid), { expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000) });
    if (exists) tx.delete(root);
    return exists;
  });
  if (!handedOff) await purgeUserData(user.uid);
});
