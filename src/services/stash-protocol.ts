import type { StashEntry } from '@/src/domain/stash';

export type StashCommand =
  | { action: 'refresh' }
  | { action: 'removed'; tabId: number }
  | { action: 'take' | 'copy'; id: string; windowId: number }
  | { action: 'stash'; others?: false; tabIds: number[] }
  | { action: 'stash'; others: true; windowId: number }
  | { action: 'recover' | 'delete'; id: string }
  | { action: 'reorder'; id: string; index: number }
  | { action: 'undo-delete'; entry: StashEntry };

export const STASH_MESSAGE = 'stow:stash:v1';
export interface StashResult { saved: number; skipped: number; closeFailed: number }
export type StashReply =
  | { ok: true; result?: StashResult }
  | { ok: false; error: string };
