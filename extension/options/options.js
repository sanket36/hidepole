/* HidePole settings — lists every saved dashboard, lets you clear one or all.
 * Reads chrome.storage.local only; no network. */

const PREFIX = 'cloak:';
const $ = (s) => document.querySelector(s);

const els = {
  list: $('#siteList'),
  empty: $('#emptyState'),
  count: $('#siteCount'),
  toast: $('#toast'),
  version: $('#version'),
  exportBtn: $('#exportBtn'),
};

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function toast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toast._h);
  toast._h = setTimeout(() => els.toast.classList.remove('show'), 2000);
}

function infoFor(origin) {
  let host = origin;
  try { host = new URL(origin).hostname.replace(/^www\./, ''); } catch (_) {}
  if (/facebook/.test(host)) return { host, letter: 'M', cls: 'fb', label: 'Meta Ads' };
  if (/ads\.google/.test(host)) return { host, letter: 'G', cls: 'gg', label: 'Google Ads' };
  if (/google/.test(host)) return { host, letter: 'G', cls: 'gg', label: 'Google' };
  if (/amazon/.test(host)) return { host, letter: 'A', cls: 'am', label: 'Amazon Ads' };
  if (/shopify/.test(host)) return { host, letter: 'S', cls: 'sp', label: 'Shopify admin' };
  return { host, letter: host[0] ? host[0].toUpperCase() : '?', cls: 'ot', label: 'Dashboard' };
}

function activeCount(value) {
  if (!value || !Array.isArray(value.masks)) return 0;
  return value.masks.filter((m) => m && m.on !== false).length;
}

function render(sites) {
  els.count.textContent = sites.length ? sites.length + (sites.length === 1 ? ' dashboard' : ' dashboards') : 'none yet';
  els.empty.hidden = sites.length > 0;
  els.list.innerHTML = '';
  sites.forEach(({ origin, value }) => {
    const info = infoFor(origin);
    const count = activeCount(value);
    const row = document.createElement('div');
    row.className = 'site-row';
    row.innerHTML =
      '<div class="site-fav ' + info.cls + '">' + esc(info.letter) + '</div>' +
      '<div class="site-main">' +
        '<div class="site-host">' + esc(info.host) + '</div>' +
        '<div class="site-meta">' + esc(info.label) + ' · ' + count + ' mask' + (count === 1 ? '' : 's') +
          (value && value.protected === false ? ' · paused' : '') + '</div>' +
      '</div>' +
      '<div class="site-actions">' +
        '<button class="btn-ghost" data-open="' + esc(origin) + '">Open</button>' +
        '<button class="btn-ghost" data-clear="' + esc(origin) + '">Clear masks</button>' +
      '</div>';
    els.list.appendChild(row);
  });
}

function load() {
  chrome.storage.local.get(null, (all) => {
    const sites = Object.keys(all)
      .filter((k) => k.indexOf(PREFIX) === 0)
      .map((k) => ({ origin: k.slice(PREFIX.length), value: all[k] }))
      .sort((a, b) => infoFor(a.origin).host.localeCompare(infoFor(b.origin).host));
    render(sites);
  });
}

els.list.addEventListener('click', (e) => {
  const clearBtn = e.target.closest('[data-clear]');
  const openBtn = e.target.closest('[data-open]');
  if (clearBtn) {
    const origin = clearBtn.getAttribute('data-clear');
    const key = PREFIX + origin;
    chrome.storage.local.get(key, (r) => {
      const value = r[key];
      if (!value) return load();
      value.masks = [];
      chrome.storage.local.set({ [key]: value }, () => {
        toast('Masks cleared on ' + infoFor(origin).host);
        load();
      });
    });
    return;
  }
  if (openBtn) {
    const origin = openBtn.getAttribute('data-open');
    try { chrome.tabs.create({ url: origin }); } catch (_) {}
  }
});

els.exportBtn.addEventListener('click', () => {
  chrome.storage.local.get(null, (all) => {
    const out = {};
    Object.keys(all).filter((k) => k.indexOf(PREFIX) === 0).forEach((k) => { out[k] = all[k]; });
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'hidepole-masks.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Exported hidepole-masks.json');
  });
});

try {
  const m = chrome.runtime.getManifest();
  if (m && m.version) els.version.textContent = 'v' + m.version;
} catch (_) {}

load();
