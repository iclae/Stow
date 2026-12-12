import { useEffect } from 'react';
import { ledgerStore } from '@/src/storage/stash-ledger';
import { refreshStash } from '@/src/services/stash-actions';
import { stashStore } from '@/src/storage/storage';
import { useStore } from '@/src/storage/live-value';

/** Live, order-sorted view of the Stash, kept in sync via storage changes. */
export function useStash() {
  const legacy = useStore(stashStore);
  const ledger = useStore(ledgerStore);
  useEffect(() => { void refreshStash().catch(console.error); }, []);
  return {
    entries: ledger?.entries ?? legacy,
    recent: (ledger?.recovery ?? []).filter((record) => record.closedAt !== null),
  };
}
