import { defineBackground } from 'wxt/sandbox';
import { normalizeBossUrl } from '../src/core/storage';

const RETURN_MAP_KEY = 'cx_boss_return_map_v1';

interface BossJumpMessage {
  type: 'cx-boss-jump';
  originUrl?: unknown;
  bossUrl?: unknown;
}

type ReturnMap = Record<string, string>;

async function loadReturnMap(): Promise<ReturnMap> {
  try {
    const result = await chrome.storage.local.get(RETURN_MAP_KEY);
    const raw = result?.[RETURN_MAP_KEY];
    if (raw && typeof raw === 'object') {
      return { ...(raw as ReturnMap) };
    }
  } catch {
    // Ignore storage read errors.
  }
  return {};
}

async function saveReturnMap(map: ReturnMap): Promise<void> {
  try {
    await chrome.storage.local.set({ [RETURN_MAP_KEY]: map });
  } catch {
    // Ignore storage write errors.
  }
}

function isSafeReturnUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'chrome-extension:'
    );
  } catch {
    return false;
  }
}

export default defineBackground(() => {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;
    const msg = message as BossJumpMessage;
    if (msg.type !== 'cx-boss-jump') return false;

    const tabId = sender.tab?.id;
    const targetUrl = normalizeBossUrl(msg.bossUrl, '');
    if (tabId === undefined || !targetUrl) {
      sendResponse({ ok: false });
      return false;
    }

    void (async () => {
      if (isSafeReturnUrl(msg.originUrl)) {
        const map = await loadReturnMap();
        map[String(tabId)] = msg.originUrl;
        await saveReturnMap(map);
      }
      await chrome.tabs.update(tabId, { url: targetUrl });
      sendResponse({ ok: true });
    })();
    return true;
  });

  chrome.commands?.onCommand.addListener((command, tab) => {
    if (command !== 'boss-toggle') return;

    void (async () => {
      let tabId = tab?.id;
      if (tabId === undefined) {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        tabId = active?.id;
      }
      if (tabId === undefined) return;

      const map = await loadReturnMap();
      const returnUrl = map[String(tabId)];
      if (returnUrl && isSafeReturnUrl(returnUrl)) {
        delete map[String(tabId)];
        await saveReturnMap(map);
        await chrome.tabs.update(tabId, { url: returnUrl });
        return;
      }

      try {
        await chrome.tabs.sendMessage(tabId, { type: 'cx-boss-trigger' });
      } catch {
        // Active tab does not host the reader script; ignore.
      }
    })();
  });

  chrome.tabs?.onRemoved.addListener((tabId) => {
    void (async () => {
      const map = await loadReturnMap();
      if (!(String(tabId) in map)) return;
      delete map[String(tabId)];
      await saveReturnMap(map);
    })();
  });
});
