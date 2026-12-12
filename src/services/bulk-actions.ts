// Toolbar bulk operations. The eligibility decision lives entirely in the
// Sleep policy / Stash domain; this module only queries tabs and applies it.
import { browser } from 'wxt/browser';
import { isOneClickSleepEligible } from '@/src/domain/sleep-policy';
import { getLockedTabIds } from '@/src/lock/keep-awake';
import { toSleepCandidate } from './tabs';

/** Sleep every Tab in the current window except the active one (current window only). */
export async function sleepOtherTabs(): Promise<void> {
  const [tabs, lockedIds] = await Promise.all([
    browser.tabs.query({ currentWindow: true }),
    getLockedTabIds(),
  ]);
  const locked = new Set(lockedIds);
  for (const tab of tabs) {
    if (tab.id === undefined) continue;
    if (isOneClickSleepEligible(toSleepCandidate(tab, locked.has(tab.id), 0))) {
      await browser.tabs.discard(tab.id);
    }
  }
}
