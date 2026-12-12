import { browser } from 'wxt/browser';
import { isStashable, sortByOrder, topOrderBase } from '@/src/domain/stash';
import { readLedger, writeLedger, type Ledger } from '@/src/storage/stash-ledger';
import type { StashCommand } from './stash-protocol';

const BINDINGS = 'stashTabBindingsV1';
type Bindings = Record<number, string>;

async function readBindings(): Promise<Bindings> {
  return (await browser.storage.session.get(BINDINGS))[BINDINGS] as Bindings ?? {};
}
async function writeBindings(bindings: Bindings): Promise<void> {
  await browser.storage.session.set({ [BINDINGS]: bindings });
}

// Both the side panels and the browser menu use this queue. There is no
// read-modify-write of the ledger in a side-panel document.
export function createStashWorker() {
  let tail: Promise<unknown> = Promise.resolve();
  let initialized = false;
  return (command: StashCommand) => {
    const run = tail.then(async () => {
      if (!initialized) {
        const live = new Set((await browser.tabs.query({})).flatMap((tab) => tab.id === undefined ? [] : [tab.id]));
        await reconcile(live);
        initialized = true;
      }
      return execute(command);
    });
    tail = run.catch(() => undefined);
    return run;
  };
}

async function reconcile(live: Set<number>) {
  const ledger = await readLedger();
  const bindings = await readBindings();
  for (const tabId of Object.keys(bindings).map(Number)) {
    if (!live.has(tabId)) delete bindings[tabId];
  }
  releaseUnbound(ledger, bindings);
  await writeLedger(ledger);
  await writeBindings(bindings);
}

function releaseUnbound(ledger: Ledger, bindings: Bindings) {
  const liveEntries = new Set(Object.values(bindings));
  const visible = new Set(ledger.entries.map((item) => item.id));
  // An entry already visible is safe to discard from recovery when its tab
  // has gone. Otherwise keep the original URL available in Recently taken out.
  ledger.recovery = ledger.recovery.flatMap((record) => {
    if (record.closedAt !== null || liveEntries.has(record.entry.id)) return [record];
    return visible.has(record.entry.id) ? [] : [{ ...record, closedAt: Date.now() }];
  });
}

async function execute(command: StashCommand) {
  const ledger = await readLedger();
  const bindings = await readBindings();
  switch (command.action) {
    case 'refresh':
      await writeLedger(ledger);
      return;
    case 'removed':
      if (!(command.tabId in bindings)) return;
      delete bindings[command.tabId];
      releaseUnbound(ledger, bindings);
      await writeLedger(ledger);
      await writeBindings(bindings);
      return;
    case 'copy':
    case 'take': {
      const entry = ledger.entries.find((item) => item.id === command.id);
      if (!entry) return;
      // While tabs.create is pending, the original remains in the main list.
      const tab = await browser.tabs.create({
        url: entry.url, active: true, windowId: command.windowId,
      });
      if (command.action === 'copy') return;
      if (tab.id === undefined) throw new Error('Opened the link, but could not identify the tab. The original was kept.');
      // If the worker stops here (or saving fails), the original stays
      // visible and the orphaned binding can safely reuse its ID.
      for (const id of Object.keys(bindings).map(Number)) {
        if (bindings[id] === entry.id) delete bindings[id];
      }
      bindings[tab.id] = entry.id;
      await writeBindings(bindings);
      ledger.entries = ledger.entries.filter((item) => item.id !== entry.id);
      ledger.recovery = ledger.recovery.filter((record) => record.entry.id !== entry.id);
      ledger.recovery.unshift({ entry, closedAt: null });
      await writeLedger(ledger);
      return;
    }
    case 'recover': {
      const record = ledger.recovery.find((r) => r.entry.id === command.id && r.closedAt !== null);
      if (!record || Date.now() - record.closedAt! >= 7 * 24 * 60 * 60 * 1000) {
        await writeLedger(ledger);
        return;
      }
      if (!ledger.entries.some((item) => item.id === command.id)) {
        ledger.entries.push(record.entry);
      }
      ledger.recovery = ledger.recovery.filter((r) => r !== record);
      await writeLedger(ledger);
      return;
    }
    case 'delete':
      ledger.entries = ledger.entries.filter((item) => item.id !== command.id);
      await writeLedger(ledger);
      return;
    case 'undo-delete':
      if (!ledger.entries.some((item) => item.id === command.entry.id)) ledger.entries.push(command.entry);
      await writeLedger(ledger);
      return;
    case 'reorder': {
      const shown = sortByOrder(ledger.entries);
      const from = shown.findIndex((entry) => entry.id === command.id);
      if (from < 0) return;
      const [moved] = shown.splice(from, 1);
      shown.splice(Math.max(0, Math.min(command.index, shown.length)), 0, moved);
      // Preserve slots for things currently out of the list. Renumber those
      // slots together with the visible items, not just the latter.
      const hidden = ledger.recovery.filter((r) => r.closedAt === null && !ledger.entries.some((e) => e.id === r.entry.id));
      const hiddenIds = new Set(hidden.map((r) => r.entry.id));
      let i = 0;
      sortByOrder([...ledger.entries, ...hidden.map((r) => r.entry)]).forEach((slot, order) => {
        if (hiddenIds.has(slot.id)) slot.order = order;
        else shown[i++].order = order;
      });
      ledger.entries = shown;
      await writeLedger(ledger);
      return;
    }
    case 'stash': {
      const tabs = command.others
        ? await browser.tabs.query({ windowId: command.windowId })
        : await Promise.all(command.tabIds.map((id) => browser.tabs.get(id).catch(() => null)));
      const targets = tabs.flatMap((tab) =>
        tab?.id !== undefined && (!command.others || (!tab.active && !tab.pinned)) ? [tab] : []);
      const reserve = [...ledger.entries, ...ledger.recovery.filter((r) => r.closedAt === null).map((r) => r.entry)];
      let order = topOrderBase(reserve, targets.length);
      const prepared: { id: number; url: string }[] = [];
      for (const tab of targets) {
        const url = tab.url || tab.pendingUrl;
        if (!url || !isStashable(url) || prepared.some((item) => item.id === tab.id)) continue;
        const binding = bindings[tab.id!];
        const prior = ledger.entries.find((e) => e.id === binding)
          ?? ledger.recovery.find((r) => r.entry.id === binding && r.closedAt === null)?.entry;
        const entry = {
          id: prior?.id ?? crypto.randomUUID(),
          order: prior?.order ?? order++,
          url, title: tab.title || url, favIconUrl: tab.favIconUrl,
          stashedAt: Date.now(),
        };
        ledger.entries = ledger.entries.filter((item) => item.id !== entry.id);
        ledger.entries.push(entry);
        ledger.recovery = ledger.recovery.filter((r) => r.entry.id !== entry.id);
        bindings[tab.id!] = entry.id;
        prepared.push({ id: tab.id!, url });
      }
      if (!prepared.length) return { saved: 0, skipped: targets.length, closeFailed: 0 };
      // Keep the binding for a failed close so retry replaces the same entry.
      // The ledger MUST be written successfully before any call to tabs.remove.
      await writeBindings(bindings);
      await writeLedger(ledger);
      const closed = await Promise.allSettled(prepared.map(async ({ id, url }) => {
        const latest = await browser.tabs.get(id);
        if ((latest.pendingUrl || latest.url) !== url) throw new Error('Tab navigated after it was saved.');
        await browser.tabs.remove(id);
      }));
      let closeFailed = 0;
      closed.forEach((result, i) => {
        if (result.status === 'fulfilled') delete bindings[prepared[i].id];
        else closeFailed++;
      });
      // Failure here cannot invalidate the completed save. onRemoved or the
      // next worker activation will reconcile a stale mapping.
      await writeBindings(bindings).catch(console.error);
      return { saved: prepared.length, skipped: targets.length - prepared.length, closeFailed };
    }
  }
}
