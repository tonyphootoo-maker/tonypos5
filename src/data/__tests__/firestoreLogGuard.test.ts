import { describe, expect, it } from 'vitest';
import { isBenignFirestoreMultiTabLog } from '../firestoreLogGuard';

describe('isBenignFirestoreMultiTabLog', () => {
  it('filters benign multi-tab primary lease and clock-skew diagnostics from @firebase/firestore', () => {
    expect(
      isBenignFirestoreMultiTabLog([
        "[2026-12-17T05:32:56.763Z]  @firebase/firestore: Firestore (13.3.0): Failed to obtain primary lease for action 'Backfill Indexes'.",
      ])
    ).toBe(true);

    expect(
      isBenignFirestoreMultiTabLog([
        "[2026-12-17T05:32:56.770Z]  @firebase/firestore: Firestore (13.3.0): Failed to obtain primary lease for action 'Collect garbage'.",
      ])
    ).toBe(true);

    expect(
      isBenignFirestoreMultiTabLog([
        "@firebase/firestore: Firestore (13.3.0): Failed to obtain primary lease for action 'maybeGarbageCollectMultiClientState'.",
      ])
    ).toBe(true);

    expect(
      isBenignFirestoreMultiTabLog([
        '@firebase/firestore: Firestore (13.3.0): Detected an update time that is in the future',
      ])
    ).toBe(true);
  });

  it('never suppresses real Firestore permission, quota, network, or app errors', () => {
    expect(
      isBenignFirestoreMultiTabLog([
        '@firebase/firestore: Firestore (13.3.0): Missing or insufficient permissions.',
      ])
    ).toBe(false);

    expect(
      isBenignFirestoreMultiTabLog([
        '@firebase/firestore: Firestore (13.3.0): Quota exceeded.',
      ])
    ).toBe(false);

    expect(
      isBenignFirestoreMultiTabLog([
        'Firestore Error:',
        new Error('PERMISSION_DENIED'),
      ])
    ).toBe(false);

    expect(
      isBenignFirestoreMultiTabLog([
        "Failed to obtain primary lease for action 'Collect garbage'.",
      ])
    ).toBe(false);
  });
});
