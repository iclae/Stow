import { createStashWorker } from '@/src/services/stash-worker';
import { STASH_MESSAGE, type StashCommand } from '@/src/services/stash-protocol';
import { runAutoSleep } from '@/src/services/auto-sleep';

const AUTO_SLEEP_ALARM = 'auto-sleep';

export default defineBackground(() => {
  const stash = createStashWorker();
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (message?.type !== STASH_MESSAGE || sender.id !== chrome.runtime.id ||
        !sender.url?.startsWith(chrome.runtime.getURL('sidepanel.html'))) return false;
    stash(message.command as StashCommand).then(
      (result) => respond({ ok: true, result }),
      (error: unknown) => respond({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    void stash({ action: 'removed', tabId }).catch(console.error);
  });

  chrome.tabs.onReplaced.addListener((_addedTabId, removedTabId) => {
    // A replacement ID is not safely interchangeable with the original.
    void stash({ action: 'removed', tabId: removedTabId }).catch(console.error);
  });

  // Register separately: older Chrome versions may reject the tab-strip
  // context, but the ordinary page menu must still remain available.
  chrome.runtime.onInstalled.addListener(() => {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'stow-stash-page', title: 'Stow: Stash this tab', contexts: ['page'],
        documentUrlPatterns: ['http://*/*', 'https://*/*'],
      }, () => { if (chrome.runtime.lastError) console.warn(chrome.runtime.lastError.message); });
      try {
        chrome.contextMenus.create({
          id: 'stow-stash-tab', title: 'Stow: Stash this tab',
          contexts: ['tab' as chrome.contextMenus.ContextType],
        }, () => {
          if (chrome.runtime.lastError) console.info('Tab-strip menu unavailable:', chrome.runtime.lastError.message);
        });
      } catch {
        // Some Chrome versions reject unsupported context names synchronously.
      }
    });
  });
  chrome.contextMenus.onClicked.addListener(({ menuItemId }, tab) => {
    if (menuItemId !== 'stow-stash-page' && menuItemId !== 'stow-stash-tab') return;
    if (tab?.id !== undefined) void stash({ action: 'stash', tabIds: [tab.id] }).catch(console.error);
  });

  // Open the side panel when the toolbar icon is clicked. sidePanel is a
  // Chrome-only API not present on the webextension-polyfill `browser`.
  chrome.sidePanel
    ?.setPanelBehavior({ openPanelOnActionClick: true })
    .catch((err) => console.error('setPanelBehavior failed', err));

  // Drive the Auto-sleep engine on a one-minute alarm (survives SW unloads).
  chrome.alarms.create(AUTO_SLEEP_ALARM, { periodInMinutes: 1 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === AUTO_SLEEP_ALARM) {
      runAutoSleep().catch((err) => console.error('auto-sleep failed', err));
    }
  });
});
