import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { readLedger, writeLedger } from '@/src/storage/stash-ledger';
import { createStashWorker } from './stash-worker';

const entry = (id: string, order = 0) => ({
  id, order, title: id, url: `https://example.com/${id}`, stashedAt: 1,
});

async function seed(...entries: ReturnType<typeof entry>[]) {
  await browser.storage.local.set({ stash: entries });
  return createStashWorker();
}

afterEach(() => vi.restoreAllMocks());

describe('stash background writer', () => {
  it('migrates old entries, then replaces only the original entry and preserves its slot', async () => {
    const stash = await seed(entry('first', 0), entry('episode-1', 1), entry('last', 2));
    await stash({ action: 'take', id: 'episode-1', windowId: 1 });
    expect((await readLedger()).entries.map((e) => e.id)).toEqual(['first', 'last']);
    const [tab] = await browser.tabs.query({ url: 'https://example.com/episode-1' });
    await browser.tabs.update(tab.id!, { url: 'https://example.com/episode-2' });
    await stash({ action: 'reorder', id: 'last', index: 0 });
    await stash({ action: 'stash', tabIds: [tab.id!] });
    const ledger = await readLedger();
    expect(ledger.entries.map(({ id }) => id)).toEqual(['last', 'episode-1', 'first']);
    expect(ledger.entries[1].url).toBe('https://example.com/episode-2');
    expect(ledger.recovery).toEqual([]);
  });

  it('treats a copied or independently opened identical URL as a new entry', async () => {
    const stash = await seed(entry('same'));
    await stash({ action: 'copy', id: 'same', windowId: 1 });
    const [tab] = await browser.tabs.query({ url: 'https://example.com/same' });
    await stash({ action: 'stash', tabIds: [tab.id!] });
    const ledger = await readLedger();
    expect(ledger.entries).toHaveLength(2);
    expect(ledger.entries.every((item) => item.url === entry('same').url)).toBe(true);
    expect(ledger.entries[1].id).toBe('same');
  });

  it('leaves the original visible when opening a tab fails', async () => {
    const stash = await seed(entry('original'));
    vi.spyOn(browser.tabs, 'create').mockRejectedValueOnce(new Error('open failed'));
    await expect(stash({ action: 'take', id: 'original', windowId: 1 })).rejects.toThrow('open failed');
    expect((await readLedger()).entries).toEqual([entry('original')]);
  });

  it('does not close a tab when saving fails', async () => {
    const stash = await seed();
    await stash({ action: 'refresh' });
    const tab = await browser.tabs.create({ url: 'https://example.com/safe' });
    vi.spyOn(browser.storage.local, 'set').mockRejectedValueOnce(new Error('quota'));
    await expect(stash({ action: 'stash', tabIds: [tab.id!] })).rejects.toThrow('quota');
    expect(await browser.tabs.get(tab.id!)).toBeDefined();
    expect((await readLedger()).entries).toEqual([]);
  });

  it('keeps the saved entry when closing fails and retries without duplication', async () => {
    const stash = await seed();
    const tab = await browser.tabs.create({ url: 'https://example.com/safe' });
    vi.spyOn(browser.tabs, 'remove').mockRejectedValueOnce(new Error('close failed'));
    expect(await stash({ action: 'stash', tabIds: [tab.id!] })).toEqual({ saved: 1, skipped: 0, closeFailed: 1 });
    const [saved] = (await readLedger()).entries;
    expect(await browser.tabs.get(tab.id!)).toBeDefined();
    await stash({ action: 'stash', tabIds: [tab.id!] });
    expect((await readLedger()).entries.map((e) => e.id)).toEqual([saved.id]);
  });

  it('keeps the mapping across worker wake, but never guesses after session storage is cleared', async () => {
    const stash = await seed(entry('original'));
    await stash({ action: 'take', id: 'original', windowId: 1 });
    const [tab] = await browser.tabs.query({ url: 'https://example.com/original' });
    await createStashWorker()({ action: 'refresh' });
    expect((await readLedger()).recovery[0].closedAt).toBeNull();
    await browser.storage.session.clear();
    const afterRestart = createStashWorker();
    await afterRestart({ action: 'stash', tabIds: [tab.id!] });
    expect((await readLedger()).entries[0].id).not.toBe('original');
    expect((await readLedger()).recovery[0].closedAt).not.toBeNull();
    await afterRestart({ action: 'recover', id: 'original' });
    expect((await readLedger()).entries.map((e) => e.id)).toContain('original');
    expect((await readLedger()).recovery).toEqual([]);
  });

  it('serializes simultaneous saves and double clicks', async () => {
    const stash = await seed();
    const a = await browser.tabs.create({ url: 'https://example.com/a' });
    const b = await browser.tabs.create({ url: 'https://example.com/b' });
    await Promise.all([
      stash({ action: 'stash', tabIds: [a.id!] }),
      stash({ action: 'stash', tabIds: [b.id!] }),
      stash({ action: 'stash', tabIds: [a.id!] }),
    ]);
    expect((await readLedger()).entries.map((e) => e.url).sort()).toEqual([
      'https://example.com/a', 'https://example.com/b',
    ]);
  });

  it('caps only closed recovery records, never main entries or live checkouts', async () => {
    const now = Date.now();
    await writeLedger({
      entries: [entry('permanent')],
      recovery: [
        ...Array.from({ length: 24 }, (_, i) => ({ entry: entry(`recent-${i}`), closedAt: now - i * 1000 })),
        { entry: entry('expired'), closedAt: now - 8 * 24 * 60 * 60 * 1000 },
        { entry: entry('live'), closedAt: null },
      ],
    }, now);
    const ledger = await readLedger();
    expect(ledger.entries).toEqual([entry('permanent')]);
    expect(ledger.recovery.map((record) => record.entry.id)).toEqual([
      'live', ...Array.from({ length: 20 }, (_, i) => `recent-${i}`),
    ]);
  });
});
