import { browser } from 'wxt/browser';
import { sortByOrder, type StashEntry } from '@/src/domain/stash';
import { liveValue } from './live-value';

const KEY = 'stashLedgerV1';
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
const RECENT_LIMIT = 20;

export interface Recovery {
  entry: StashEntry;
  // Null while a live tab holds it, or while its opening is being committed.
  closedAt: number | null;
}
export interface Ledger {
  entries: StashEntry[];
  recovery: Recovery[];
}

export const ledgerStore = liveValue('local', KEY, (raw) => raw as Ledger | undefined);

export async function readLedger(): Promise<Ledger> {
  const stored = await browser.storage.local.get([KEY, 'stash']);
  return stored[KEY] ? structuredClone(stored[KEY] as Ledger) : {
    entries: sortByOrder((stored.stash as StashEntry[] | undefined) ?? []),
    recovery: [],
  };
}

/** Store the visible and recoverable sets together. Only the background writes. */
export async function writeLedger(ledger: Ledger, now = Date.now()): Promise<void> {
  const active = ledger.recovery.filter((record) => record.closedAt === null);
  const recent = ledger.recovery
    .filter(({ closedAt }) => closedAt !== null && now - closedAt < SEVEN_DAYS)
    .sort((a, b) => b.closedAt! - a.closedAt!)
    .slice(0, RECENT_LIMIT);
  await browser.storage.local.set({ [KEY]: {
    entries: sortByOrder(ledger.entries),
    recovery: [...active, ...recent],
  } });
}
