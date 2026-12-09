/* Browser-owned entry points. This worker never reads page content directly. */
const MENU = {
  text: 'cloak-hide-selection',
  element: 'cloak-hide-element',
  cover: 'cloak-cover-tab',
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: MENU.text, title: 'HidePole · Hide selected text', contexts: ['selection'] });
    chrome.contextMenus.create({
      id: MENU.element, title: 'HidePole · Hide this element',
      contexts: ['page', 'link', 'image', 'video', 'audio', 'editable'],
    });
    chrome.contextMenus.create({ id: MENU.cover, title: 'HidePole · Cover this tab', contexts: ['page'] });
  });
});

function send(tabId, message) {
  if (Number.isInteger(tabId)) chrome.tabs.sendMessage(tabId, message, { frameId: 0 }).catch(() => {});
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || (info.frameId != null && info.frameId !== 0)) return;
  const kind = Object.keys(MENU).find((key) => MENU[key] === info.menuItemId);
  if (kind === 'cover') send(tab.id, { type: 'cloak:cover', on: true });
  if (kind === 'text' || kind === 'element') {
    send(tab.id, { type: 'cloak:context-mask', kind, page: info.pageUrl, text: info.selectionText });
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'cover-tab') return;
  if (!tab) [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  send(tab?.id, { type: 'cloak:cover', on: true });
});

const sessionKey = (id) => 'tab:' + id;

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!['cloak:read-tab', 'cloak:save-tab'].includes(message?.type)) return;
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) return;
  let origin;
  try { origin = new URL(sender.url).origin; } catch (_) { return; }
  const key = sessionKey(sender.tab.id);
  if (message.type === 'cloak:read-tab') {
    chrome.storage.session.get(key).then((stored) => {
      const entry = stored[key];
      reply({ ok: true, masks: entry?.origin === origin ? entry.masks : [], paused: entry?.origin === origin && entry.paused });
    }, () => reply({ ok: false }));
  } else {
    if (!Array.isArray(message.masks) || message.masks.length > 200) { reply({ ok: false }); return; }
    const write = message.masks.length
      ? chrome.storage.session.set({ [key]: { origin, masks: message.masks, paused: message.paused === true } })
      : chrome.storage.session.remove(key);
    write.then(() => reply({ ok: true }), () => reply({ ok: false }));
  }
  return true;
});

chrome.tabs.onRemoved.addListener((id) => {
  chrome.storage.session.remove(sessionKey(id)).catch(() => {});
});
