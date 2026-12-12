// UI-facing adapter. Mutations go through the background writer so two side
// panels and browser context menus cannot overwrite each other's snapshots.
import { browser } from 'wxt/browser';
import type { StashEntry } from '@/src/domain/stash';
import { STASH_MESSAGE, type StashCommand, type StashReply } from './stash-protocol';

async function send(command: StashCommand) {
  const result = await browser.runtime.sendMessage({ type: STASH_MESSAGE, command }) as StashReply;
  if (!result?.ok) throw new Error(result?.error ?? 'Stow did not complete the action.');
  return result.result;
}

export const refreshStash = () => send({ action: 'refresh' });
export const stashTabById = (id: number) => send({ action: 'stash', tabIds: [id] });
export const recoverStashEntry = (id: string) => send({ action: 'recover', id });
export const deleteStashEntry = (id: string) => send({ action: 'delete', id });
export const restoreStashEntry = (entry: StashEntry) => send({ action: 'undo-delete', entry });
export const reorderStash = (id: string, index: number) => send({ action: 'reorder', id, index });

async function currentWindowId() {
  const window = await browser.windows.getCurrent();
  if (window.id === undefined) throw new Error('Could not identify this browser window.');
  return window.id;
}

export async function popRestoreById(id: string) {
  return send({ action: 'take', id, windowId: await currentWindowId() });
}
export async function copyRestore(entry: StashEntry) {
  return send({ action: 'copy', id: entry.id, windowId: await currentWindowId() });
}
export async function stashOtherTabs() {
  return send({ action: 'stash', others: true, windowId: await currentWindowId() });
}
