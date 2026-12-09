/* HidePole popup — the approved design, wired to the engine.
 *
 * Integrity rules:
 * - The engine is the only writer for a tab. The popup never writes storage
 *   and never messages the page directly.
 * - "Protected" is shown only when the engine responds on this tab, says it
 *   is ready, protection is on, masks exist and every active mask matched.
 * - Everything else is neutral grey or amber. Saved storage is display data,
 *   not proof that content is hidden right now.
 */

const I = {
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.9 4.2A9.5 9.5 0 0 1 12 4c6.5 0 10 8 10 8a18 18 0 0 1-2.2 3M6.6 6.6C3.8 8.6 2 12 2 12s3.5 8 10 8a9.7 9.7 0 0 0 5.4-1.6M2 2l20 20"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10z"/><path d="m9 11.5 2 2 4-4.5"/></svg>',
  shieldPause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10z"/><path d="M10 9v6M14 9v6"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>',
  card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M2 10h20"/></svg>',
  box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="3" stroke-dasharray="4 3"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>',
  type: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5h16v2"/><path d="M9 20h6M12 5v15"/></svg>',
  hash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/></svg>',
};

function iconFor(type, kind) {
  if (kind === 'region' || /box|region/i.test(type)) return I.box;
  if (kind === 'column' || /column/i.test(type)) return I.grid;
  if (kind === 'account' || /account|header/i.test(type)) return I.card;
  if (/number/i.test(type)) return I.hash;
  if (/text picked/i.test(type)) return I.type;
  return I.user;
}

const SEED = [
  { id: 's1', name: 'Sharma Textiles', type: 'Name · everywhere', kind: 'name', text: 'Sharma Textiles', on: true },
  { id: 's2', name: 'Campaign column', type: 'Column · this site', kind: 'column', match: 'campaign', on: true },
  { id: 's3', name: 'Priya', type: 'Name · everywhere', kind: 'name', text: 'Priya', on: true },
];

const $ = (s) => document.querySelector(s);
const hasChrome = typeof chrome !== 'undefined' && !!(chrome.storage && chrome.runtime);
const preview = !hasChrome;

let state = { protected: false, style: 'Redacted', masks: [] };
let status = null;
let connected = false;
let supported = false;
let origin = '';
let tabId = null;
let pingTimer = 0;
let storageTimer = 0;

const card = $('#statusCard');
const toolsButton = $('#pageTools');
const presetFallback = $('#presetFallback');
let fallbackTool = '';
const sw = $('#mainSwitch');
const listEl = document.querySelector('[data-mask-list]');
const wordEl = document.querySelector('[data-status-word]');
const subEl = document.querySelector('[data-status-sub]');
const pillEl = document.querySelector('[data-mask-count]');
const noteEl = document.querySelector('[data-mask-note]');
const listCountEl = document.querySelector('[data-list-count]');
const hideInput = $('#hideInput');
const hideBtn = $('#hideBtn');
const presets = $('#presets');
const maskScope = $('#maskScope');
const showText = $('#showText');
const undoButton = $('#undo');
const coverButton = $('#cover');
const setupList = $('#setupList');
const foot = $('#foot');
const footLock = $('#footLock');
const footText = $('#footText');
const toastEl = document.querySelector('[data-toast]');
const shieldBadge = $('#shieldBadge');

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const uid = () => 'm' + Math.random().toString(36).slice(2, 8);

function clean(v, max) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}
function safeId(v, i) {
  const s = clean(v, 48);
  return /^[A-Za-z0-9_-]{1,48}$/.test(s) ? s : 'm' + i;
}
function inferKind(m) {
  if (m && m.kind) return m.kind;
  const t = (m && m.type) || '';
  if (/column/i.test(t)) return 'column';
  if (/account|header/i.test(t)) return 'account';
  if (/box|region|area/i.test(t)) return 'region';
  if (/name/i.test(t)) return 'name';
  return 'element';
}
function defaultType(kind) {
  if (kind === 'column') return 'Column · this site';
  if (kind === 'account') return 'Header · this site';
  if (kind === 'region') return 'Box · this site';
  if (kind === 'name') return 'Name · everywhere';
  return 'Picked · this site';
}
function defaultName(kind) {
  if (kind === 'column') return 'Campaign column';
  if (kind === 'account') return 'Account name';
  if (kind === 'region') return 'Boxed area';
  if (kind === 'name') return 'Client name';
  return 'Picked element';
}

function normalizeStored(s) {
  const masks = (s && Array.isArray(s.masks) ? s.masks : []).slice(0, 200).map((m, i) => {
    if (!m || typeof m !== 'object') return null;
    const kind = inferKind(m);
    return {
      id: safeId(m.id, i),
      name: clean(m.name, 120) || defaultName(kind),
      type: clean(m.type, 80) || defaultType(kind),
      kind,
      on: m.on !== false,
      matched: false,
    };
  }).filter(Boolean);
  return {
    protected: !!(s && s.protected === true),
    style: s && /^(Redacted|Blur|Frosted)$/.test(s.style) ? s.style : 'Redacted',
    masks,
  };
}

function snapshotState(s) {
  if (!s || typeof s !== 'object') return null;
  return {
    protected: s.protected !== false,
    style: /^(Redacted|Blur|Frosted)$/.test(s.style) ? s.style : 'Redacted',
    masks: (Array.isArray(s.masks) ? s.masks : []).slice(0, 200).map((m, i) => {
      if (!m || typeof m !== 'object') return null;
      const kind = inferKind(m);
      return {
        id: safeId(m.id, i),
        name: clean(m.name, 120) || defaultName(kind),
        type: clean(m.type, 80) || defaultType(kind),
        kind,
        on: m.on !== false,
        matched: !!m.matched,
        scope: ['tab', 'page', 'site'].includes(m.scope) ? m.scope : 'site',
        style: ['Redacted', 'Blur', 'Frosted'].includes(m.style) ? m.style : '',
      };
    }).filter(Boolean),
  };
}

function activeMasks() { return state.masks.filter((m) => m.on !== false); }

function isVerified() {
  const s = status;
  return !!(connected && s && s.engine && s.ready && !s.pending && !s.error &&
    !s.saveError && !s.revealing && !s.visualOnly && s.style === 'Redacted' && s.protected && s.count > 0 && s.unmatched === 0);
}

function deriveView() {
  const on = state.protected;
  const active = activeMasks();
  const n = active.length;
  const s = status;

  if (!supported && !connected) {
    return {
      tone: 'paused', word: 'Not this page',
      sub: 'Chrome blocks extensions on this page. Open a normal website to use HidePole.',
      pill: 'Nothing to protect here', note: 'open a dashboard', noteWarn: false,
      canToggle: false,
    };
  }
  if (preview) {
    return {
      tone: 'warn', word: 'Preview',
      sub: 'Open HidePole from the installed extension to protect a real tab.',
      pill: state.masks.length + ' sample mask' + (state.masks.length === 1 ? '' : 's'),
      note: 'design preview', noteWarn: false,
      canToggle: false,
    };
  }
  if (!connected) {
    return {
      tone: 'warn', word: 'Not connected',
      sub: 'Reload this tab so HidePole can confirm it is protecting the page.',
      pill: 'Not protecting', note: 'reload this tab', noteWarn: true,
      canToggle: false,
    };
  }
  if (s?.covered) {
    return {
      tone: 'protected', word: 'Tab covered', sub: 'An opaque cover is over the page.',
      pill: 'Cover on', note: '', noteWarn: false, canToggle: false,
    };
  }
  if (s && s.saveError) {
    return {
      tone: 'warn', word: 'Not saved',
      sub: 'Masks are applied, but changes could not be saved on this device.',
      pill: (s.count || 0) + ' mask' + (s.count === 1 ? '' : 's') + ' active',
      note: 'save failed', noteWarn: true,
      canToggle: false,
    };
  }
  if (s && s.error) {
    return {
      tone: 'warn', word: 'Needs reload',
      sub: s.error,
      pill: 'Not protecting', note: 'reload this tab', noteWarn: true,
      canToggle: false,
    };
  }
  if (s && (s.pending || !s.ready)) {
    return {
      tone: 'warn', word: 'Checking',
      sub: 'Confirming that every mask is on the page. Wait before sharing.',
      pill: 'Checking…', note: 'please wait', noteWarn: false,
      canToggle: false,
    };
  }
  if (!on) {
    return {
      tone: 'paused', word: state.masks.length ? 'Paused' : 'Off',
      sub: 'Turn on HidePole for this site to use its masks and page tools.',
      pill: '0 masks active',
      note: state.masks.length + ' saved mask' + (state.masks.length === 1 ? '' : 's') + ' kept',
      noteWarn: true,
      canToggle: true,
    };
  }
  if (n === 0) {
    return {
      tone: 'paused', word: 'Ready',
      sub: 'Pick something to hide, draw a box, or enter text.',
      pill: '0 masks active', note: 'nothing hidden yet', noteWarn: false,
      canToggle: true,
    };
  }
  if (s && s.unmatched > 0) {
    const matched = Math.max(0, n - s.unmatched);
    return {
      tone: 'warn', word: 'Check masks',
      sub: s.unmatched + ' active mask' + (s.unmatched === 1 ? '' : 's') +
        ' did not match this page. Do not share yet.',
      pill: matched + ' of ' + n + ' matched', note: 'not fully hidden', noteWarn: true,
      canToggle: true,
    };
  }
  if (s && s.revealing) {
    return {
      tone: 'warn', word: 'Revealing', sub: 'Masks are temporarily lifted.',
      pill: 'Previewing values', note: 'wait before sharing', noteWarn: true, canToggle: true,
    };
  }
  if (s && (s.visualOnly || s.style !== 'Redacted')) {
    return {
      tone: 'warn', word: 'Visual masks',
      sub: 'Blur and Frosted can leave text readable. Use Redacted for sharing.',
      pill: n + ' masks active', note: 'check the audience view', noteWarn: true, canToggle: true,
    };
  }
  if (isVerified()) {
    return {
      tone: 'protected', word: 'Protected',
      sub: 'Check the audience view before sharing.',
      pill: n + ' mask' + (n === 1 ? '' : 's') + ' applied', note: 'on this page', noteWarn: false,
      canToggle: true,
    };
  }
  return {
    tone: 'warn', word: 'Checking',
    sub: 'Waiting for the engine to verify this tab. Do not share yet.',
    pill: 'Not verified', note: 'please wait', noteWarn: true,
    canToggle: false,
  };
}

function render() {
  const v = deriveView();
  card.classList.remove('protected', 'paused', 'warn');
  card.classList.add(v.tone === 'protected' ? 'protected' : v.tone === 'warn' ? 'warn' : 'paused');

  shieldBadge.innerHTML = v.tone === 'protected' ? I.shield : v.tone === 'warn' ? I.warn : I.shieldPause;
  sw.setAttribute('aria-checked', String(!!state.protected && connected && supported && !preview));
  sw.disabled = !v.canToggle;

  wordEl.textContent = v.word;
  subEl.textContent = v.sub;
  pillEl.textContent = v.pill;
  noteEl.textContent = v.note;
  noteEl.classList.toggle('warn', !!v.noteWarn);

  const actionsOff = !v.canToggle || !state.protected || !connected || (status && status.pending) || (status && status.error);
  document.querySelectorAll('[data-tool]').forEach((btn) => { btn.disabled = !!actionsOff || !status?.toolbarReady; });
  maskScope.disabled = !!actionsOff;
  showText.disabled = !!actionsOff;
  undoButton.disabled = !connected || !status?.canUndo || !!status?.error || !!status?.covered;
  coverButton.disabled = !connected || !status?.ready;
  coverButton.textContent = status?.covered ? 'Uncover tab' : 'Cover tab';
  $('#saveSetup button').disabled = !!actionsOff || !state.masks.some((m) => m.scope !== 'tab');
  toolsButton.hidden = preview || !connected;
  toolsButton.disabled = !!actionsOff || !status?.toolbarReady;
  toolsButton.textContent = status?.toolbarVisible ? 'Hide page tools' : 'Show page tools';
  toolsButton.setAttribute('aria-pressed', String(!!status?.toolbarVisible));
  presetFallback.hidden = !!actionsOff || !fallbackTool;
  presetFallback.textContent = fallbackTool === 'column' ? 'Choose the column on the page' : 'Pick the account name on the page';
  presetFallback.disabled = !status?.toolbarReady;
  hideInput.disabled = !!actionsOff;
  hideBtn.disabled = actionsOff;
  presets.classList.toggle('disabled', actionsOff);
  presets.querySelectorAll('button').forEach((button) => { button.disabled = !!actionsOff; });
  $('#hideSection').style.opacity = actionsOff ? '.55' : '1';
  $('#presetSection').style.opacity = actionsOff ? '.55' : '1';

  const styleWarn = state.style !== 'Redacted' || status?.visualOnly;
  foot.classList.toggle('warn', v.tone === 'warn' || !!styleWarn);
  footLock.innerHTML = v.tone === 'warn' || styleWarn ? I.warn : I.lock;
  if (!supported) footText.textContent = 'Open a normal webpage to use HidePole.';
  else if (!connected) footText.textContent = 'Reload the tab to reconnect HidePole.';
  else if (!state.protected) footText.textContent = 'Enable HidePole to set up masks on this site.';
  else if (styleWarn) footText.textContent = 'Use Redacted when values must be unreadable.';
  else footText.textContent = 'Masks stay on this device.';

  listCountEl.textContent = String(state.masks.length);
  setStyleSeg();
  const activeElement = document.activeElement;
  if (!listEl.contains(activeElement)) renderList();
}

function setStyleSeg() {
  document.querySelectorAll('#seg .segbtn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-style') === state.style);
  });
}

function renderList() {
  listEl.innerHTML = '';
  if (!state.masks.length) {
    const d = document.createElement('div');
    d.style.cssText = 'text-align:center;padding:14px 10px;font-size:12px;color:var(--muted);font-weight:600;border:1px dashed var(--border);border-radius:14px;background:var(--surface)';
    d.textContent = 'No masks yet — add one above.';
    listEl.appendChild(d);
    return;
  }
  state.masks.forEach((m) => {
    const row = document.createElement('div');
    row.className = 'mask-row';
    const id = esc(m.id);
    const life = m.scope === 'tab' ? 'This tab' : m.scope === 'page' ? 'This page' : 'This site';
    const availability = !m.on ? ' · Paused' : status?.ready && state.protected && !m.matched ? ' · Check match' : '';
    row.innerHTML =
      `<span class="m-ico">${iconFor(m.type, m.kind)}</span>` +
      `<span style="min-width:0"><span class="m-name">${esc(m.name)}</span><span class="m-type">${life + availability}</span></span>` +
      `<span class="mask-actions" style="margin-left:auto">` +
        (m.kind === 'region' ? `<button class="page-tools" data-edit="${id}" ${m.matched ? '' : 'disabled'}>Edit box</button>
          <select aria-label="Box style" data-box-style="${id}">${['', 'Redacted', 'Blur', 'Frosted'].map((style) =>
            `<option value="${style}" ${(m.style || '') === style ? 'selected' : ''}>${style || 'Site style'}</option>`).join('')}</select>` : '') +
        `<button class="row-btn ${m.on ? 'on' : ''}" data-eye="${id}" aria-label="${m.on ? 'Pause mask' : 'Resume mask'}">${m.on ? I.eye : I.eyeOff}</button>` +
        `<button class="row-btn del" data-del="${id}" aria-label="Delete mask">${I.trash}</button></span>`;
    listEl.appendChild(row);
  });
}

function toast(msg) {
  toastEl.innerHTML = `${I.check}<span></span>`;
  toastEl.querySelector('span').textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastEl._h);
  toastEl._h = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

function applySnapshot(s) {
  const next = snapshotState(s);
  if (!next) return false;
  connected = true;
  status = s;
  state = next;
  if (s.origin && typeof s.origin === 'string') {
    if (s.origin !== origin) fallbackTool = '';
    const changed = origin !== s.origin;
    origin = s.origin;
    if (changed) setSite(origin + '/');
  }
  render();
  return true;
}

function loseConnection() {
  connected = false;
  status = null;
  render();
}

function ping(attempts, done) {
  if (!hasChrome || tabId == null || typeof chrome.tabs.sendMessage !== 'function') {
    if (done) done(false);
    return;
  }
  try {
    chrome.tabs.sendMessage(tabId, { type: 'cloak:ping' }, (resp) => {
      const err = chrome.runtime.lastError;
      if (err || !resp || !resp.engine) {
        if (attempts > 0) {
          setTimeout(() => ping(attempts - 1, done), 200);
          return;
        }
        loseConnection();
        if (done) done(false);
        return;
      }
      applySnapshot(resp);
      if (done) done(true);
    });
  } catch (_) {
    loseConnection();
    if (done) done(false);
  }
}

function schedulePing() {
  clearTimeout(pingTimer);
  pingTimer = setTimeout(() => ping(0), 120);
}

function sendToEngine(msg, cb) {
  if (!hasChrome || tabId == null) {
    toast('Reload this tab so HidePole can connect.');
    if (cb) cb(null);
    return;
  }
  try {
    chrome.tabs.sendMessage(tabId, msg, (resp) => {
      const err = chrome.runtime.lastError;
      if (err || !resp || !resp.engine) {
        loseConnection();
        toast('HidePole is not running on this tab. Reload it.');
        if (cb) cb(null);
        return;
      }
      applySnapshot(resp);
      if (cb) cb(resp);
    });
  } catch (_) {
    loseConnection();
    toast('HidePole is not running on this tab. Reload it.');
    if (cb) cb(null);
  }
}

/* theme */
if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) $('#popup').classList.add('light');

function loadLocal() {
  try {
    const raw = localStorage.getItem('cloak_state_v1');
    if (raw) return normalizeStored(JSON.parse(raw));
  } catch (_) {}
  return normalizeStored({
    protected: true,
    style: 'Redacted',
    masks: typeof structuredClone === 'function' ? structuredClone(SEED) : JSON.parse(JSON.stringify(SEED)),
  });
}
function saveLocal() { try { localStorage.setItem('cloak_state_v1', JSON.stringify(state)); } catch (_) {} }

/* events */
function openTool(tool, id) {
  sendToEngine({ type: 'cloak:show-tools', visible: true, scope: maskScope.value, tool, id }, (resp) => {
    if (resp?.ok) window.close();
    else if (resp) toast('Could not open this tool on the page.');
  });
}

document.querySelectorAll('[data-tool]').forEach((button) => {
  button.addEventListener('click', () => openTool(button.dataset.tool));
});

maskScope.addEventListener('change', () => {
  sendToEngine({ type: 'cloak:tool-scope', scope: maskScope.value });
});

showText.addEventListener('click', () => {
  const section = $('#hideSection');
  section.hidden = !section.hidden;
  showText.setAttribute('aria-expanded', String(!section.hidden));
  if (!section.hidden) hideInput.focus();
});

undoButton.addEventListener('click', () => {
  sendToEngine({ type: 'cloak:undo' }, (resp) => toast(resp?.ok ? 'Undid last mask change' : 'Could not undo this change'));
});

coverButton.addEventListener('click', () => {
  const on = !status?.covered;
  sendToEngine({ type: 'cloak:cover', on }, (resp) => {
    if (on && resp?.covered) window.close();
  });
});

function drawSetups(setups) {
  setupList.replaceChildren();
  for (const setup of setups) {
    const row = document.createElement('div');
    row.className = 'setup-row';
    const name = document.createElement('span');
    name.textContent = setup.name;
    row.append(name);
    for (const [action, label] of [['apply', 'Apply'], ['delete', 'Delete']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'page-tools';
      button.textContent = label;
      button.addEventListener('click', () => setupAction(action, { id: setup.id }));
      row.append(button);
    }
    setupList.append(row);
  }
}

function setupAction(action, payload, done) {
  sendToEngine({ type: 'cloak:setup', action, ...payload }, (resp) => {
    if (Array.isArray(resp?.setups)) drawSetups(resp.setups);
    if (!resp?.ok) toast({
      duplicate: 'A setup with that name already exists.',
      limit: 'Delete a saved setup before adding another.',
      'other-page': 'This setup has no masks for this page.',
    }[resp?.reason] || 'Could not use that setup. Check that HidePole is enabled.');
    else if (action !== 'list') toast({ save: 'Setup saved', apply: 'Setup applied', delete: 'Setup deleted' }[action]);
    if (resp?.ok && done) done();
  });
}

$('#setups').addEventListener('toggle', (event) => {
  if (event.target.open && connected && status?.ready && !status?.error) setupAction('list');
});
$('#saveSetup').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const input = form.elements.namedItem('name');
  if (input.value.trim()) setupAction('save', { name: input.value.trim() }, () => { input.value = ''; });
});

toolsButton.addEventListener('click', () => {
  const visible = !status?.toolbarVisible;
  sendToEngine({ type: 'cloak:show-tools', visible, scope: maskScope.value }, (resp) => {
    if (resp?.ok && visible) window.close();
  });
});

presetFallback.addEventListener('click', () => {
  if (!fallbackTool) return;
  openTool(fallbackTool);
});

sw.addEventListener('click', () => {
  if (preview) { toast('Open HidePole from the installed extension'); return; }
  if (!connected) { toast('Reload this tab so HidePole can connect.'); return; }
  const next = !state.protected;
  sendToEngine({ type: 'cloak:set-protected', value: next, scope: maskScope.value }, (resp) => {
    if (!resp) return;
    if (!resp.ok) { toast('Could not change protection'); return; }
    toast(next ? 'HidePole enabled for this site' : 'Protection paused');
  });
});

document.querySelector('[data-add-form]').addEventListener('submit', (e) => {
  e.preventDefault();
  if (preview) { toast('Open HidePole from the installed extension'); return; }
  const val = (hideInput.value || '').trim();
  if (!val) { hideInput.focus(); return; }
  sendToEngine({ type: 'cloak:add-name', text: val, scope: maskScope.value }, (resp) => {
    if (!resp) return;
    if (!resp.ok) { toast('Enter at least two characters'); hideInput.focus(); return; }
    hideInput.value = '';
    toast(resp.masks?.some((mask) => mask.kind === 'name' && mask.on && !mask.matched)
      ? 'Added. Check unmatched text on this page.' : 'Text hidden');
    listEl.scrollTop = listEl.scrollHeight;
  });
});

presets.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-preset]');
  if (!btn) return;
  if (preview) { toast('Open HidePole from the installed extension'); return; }
  if (!connected) { toast('Reload this tab so HidePole can connect.'); return; }
  const name = btn.getAttribute('data-preset');
  fallbackTool = '';
  render();
  const val = (hideInput.value || '').trim();
  if (name === 'Client name' && !val) {
    hideInput.focus();
    toast('Type the client name first');
    return;
  }
  sendToEngine({ type: 'cloak:add-preset', preset: name, text: name === 'Client name' ? val : '' }, (resp) => {
    if (!resp) return;
    if (!resp.ok) {
      if (resp.reason === 'unmatched') {
        fallbackTool = name === 'Campaign column' ? 'column' : 'pick';
        render();
        toast('No reliable match. Choose the target on the page.');
        return;
      }
      toast(name === 'Client name' ? 'Type at least two characters' : 'Could not add that preset');
      return;
    }
    if (name === 'Client name') hideInput.value = '';
    const kind = name === 'Campaign column' ? 'column' : name === 'Account name' ? 'account' : 'name';
    toast(resp.masks?.some((mask) => mask.kind === kind && mask.on && !mask.matched)
      ? 'Saved. Check unmatched masks on this page.' : name + ' hidden');
  });
});

listEl.addEventListener('click', (e) => {
  const edit = e.target.closest('[data-edit]');
  if (edit) { openTool('edit', edit.dataset.edit); return; }
  const eye = e.target.closest('[data-eye]');
  const del = e.target.closest('[data-del]');
  if (preview) { toast('Open HidePole from the installed extension'); return; }
  if (eye) {
    const m = state.masks.find((x) => x.id === eye.getAttribute('data-eye'));
    if (!m) return;
    sendToEngine({ type: 'cloak:toggle-mask', id: m.id, on: m.on === false }, (resp) => {
      if (!resp) return;
      renderList();
      toast(!resp.ok ? 'Could not change that mask' : m.on === false ? 'Mask resumed' : 'Mask paused');
    });
  } else if (del) {
    const id = del.getAttribute('data-del');
    if (!id) return;
    sendToEngine({ type: 'cloak:remove-mask', id }, (resp) => {
      if (!resp) return;
      renderList();
      toast(resp.ok ? 'Mask removed · Undo available' : 'Could not delete that mask');
    });
  }
});

listEl.addEventListener('change', (event) => {
  const select = event.target.closest('[data-box-style]');
  if (!select) return;
  sendToEngine({ type: 'cloak:box-style', id: select.dataset.boxStyle, style: select.value }, (resp) => {
    if (resp) toast(resp.ok ? 'Box style updated' : 'Could not change box style');
  });
});

$('#seg').addEventListener('click', (e) => {
  const b = e.target.closest('.segbtn');
  if (!b) return;
  const style = b.getAttribute('data-style');
  if (!style) return;
  if (preview) {
    state.style = style;
    saveLocal();
    render();
    toast('Mask style: ' + style);
    return;
  }
  if (!connected) { toast('Reload this tab so HidePole can connect.'); return; }
  sendToEngine({ type: 'cloak:set-style', style }, (resp) => {
    if (!resp) return;
    if (!resp.ok) { toast('Could not change the mask style'); return; }
    toast(style === 'Redacted' ? 'Mask style: Redacted' : style + ' can still be readable');
  });
});

$('#openSettings').addEventListener('click', () => {
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage();
});

function setSite(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    supported = supportedHost(host, u.protocol);
    const chip = $('#supportChip');
    chip.classList.toggle('off', !supported);
    chip.lastChild.textContent = supported ? 'Supported' : 'Not supported';

    const platforms = [
      [/(^|\.)facebook\.com$/, 'M', 'd', 'Meta Ads', (page) => page.hostname === 'adsmanager.facebook.com' || page.pathname.startsWith('/adsmanager')],
      [/^ads\.google\.com$/, 'G', 'g', 'Google Ads'],
      [/^analytics\.google\.com$/, 'G', 'o', 'Google Analytics'],
      [/^(?:advertising\.amazon\.|ads\.amazon\.com$)/, 'A', 'd', 'Amazon Ads'],
      [/^admin\.shopify\.com$/, 'S', 'g', 'Shopify Admin'],
      [/\.myshopify\.com$/, 'S', 'g', 'Shopify Admin', (page) => /^\/admin(?:\/|$)/.test(page.pathname)],
    ];
    const platform = platforms.find(([pattern, , , , route]) => pattern.test(host) && (!route || route(u)));
    const [, letter, color, label] = platform || [null, host[0]?.toUpperCase() || '?', 'd', host || 'Local file'];
    const fav = $('#fav');
    fav.textContent = letter;
    fav.className = 'fav ' + color;
    $('#dom').textContent = host || 'Local file';
    $('#ctx').textContent = platform ? label : 'Web page';
    $('#dom').title = host;
  } catch (_) {}
}

/* HidePole runs on any normal web page. Chrome blocks extensions on its own
   pages and the Web Store, so those stay "Not supported". */
function supportedHost(host, protocol) {
  if (protocol && protocol !== 'http:' && protocol !== 'https:' && protocol !== 'file:') return false;
  if (!host) return protocol === 'file:';
  return !/^(?:chromewebstore\.google\.com|chrome\.google\.com)$/i.test(host);
}

if (hasChrome && chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (origin && !changes['cloak:' + origin]) return;
    clearTimeout(storageTimer);
    storageTimer = setTimeout(() => schedulePing(), 100);
  });
}

async function loadStored() {
  if (!hasChrome || !origin) return false;
  try {
    const key = 'cloak:' + origin;
    const r = await chrome.storage.local.get(key);
    state = normalizeStored(r && r[key]);
    return true;
  } catch (_) { return false; }
}

async function boot() {
  if (!hasChrome) {
    state = loadLocal();
    supported = true;
    $('#dom').textContent = 'ads.manager.facebook.com';
    render();
    return;
  }

  try {
    const tabs = chrome.tabs && chrome.tabs.query ? await chrome.tabs.query({ active: true, currentWindow: true }) : [];
    const tab = tabs && tabs[0];
    tabId = tab && tab.id != null ? tab.id : null;
    if (tab && tab.url) {
      try {
        origin = new URL(tab.url).origin;
        setSite(tab.url);
      } catch (_) { origin = ''; }
    }
  } catch (_) { tabId = null; }

  /* Without a URL (no tabs permission) a real tab may still be supported;
     let the engine's reply decide. Never show a false green either way. */
  if (tabId != null && !origin) supported = true;

  /* Display saved rows while the engine check is in flight. */
  if (origin) await loadStored();
  render();

  if (tabId == null) { supported = false; render(); return; }
  ping(2, (ok) => {
    if (!ok && origin) {
      /* Keep saved rows visible but never green. */
      loadStored().then(() => render());
    }
  });
}

boot();
