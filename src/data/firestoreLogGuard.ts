const BENIGN_FIRESTORE_MULTI_TAB_FRAGMENTS = [
  'Detected an update time that is in the future',
  "Failed to obtain primary lease for action 'Backfill Indexes'",
  "Failed to obtain primary lease for action 'Collect garbage'",
  "Failed to obtain primary lease for action 'maybeGarbageCollectMultiClientState'",
] as const;

/**
 * Returns true only for known benign @firebase/firestore IndexedDB multi-tab
 * background maintenance / clock-skew diagnostics that Firestore emits right
 * before internally ignoring secondary-tab lease contention.
 *
 * Real Firestore errors (permissions, quota, network, missing indexes, etc.)
 * always return false and remain visible in console output.
 */
export function isBenignFirestoreMultiTabLog(args: unknown[]): boolean {
  const text = args
    .map((arg) => (typeof arg === 'string' ? arg : arg instanceof Error ? arg.message : ''))
    .join(' ');
  if (!text.includes('@firebase/firestore')) {
    return false;
  }
  return BENIGN_FIRESTORE_MULTI_TAB_FRAGMENTS.some((fragment) => text.includes(fragment));
}

export function installFirestoreMultiTabLogGuard(): void {
  if (typeof globalThis === 'undefined') return;
  const g = globalThis as typeof globalThis & { __kinposFirestoreLogGuard?: boolean };
  if (g.__kinposFirestoreLogGuard) return;
  g.__kinposFirestoreLogGuard = true;

  const origConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    if (isBenignFirestoreMultiTabLog(args)) {
      return;
    }
    origConsoleError(...args);
  };
}
