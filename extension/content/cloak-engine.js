/* HidePole engine — applies saved masks per site, keeps them applied across
 * re-renders, and coordinates with the popup + on-page toolbar.
 * Runs in the isolated content-script world. No network calls.
 *
 * Integrity model:
 * - The engine is the only writer for this tab. Popup commands and toolbar
 *   commands both go through it, so the UI cannot claim "saved" before the
 *   write is confirmed.
 * - MutationObserver callbacks run before paint, so added/changed content is
 *   re-masked in the same frame instead of after a 300 ms debounce.
 * - Status is engine-verified. The popup never treats saved storage as proof
 *   that a mask is live on the current page.
 */
(function () {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.runtime || !chrome.runtime.id) return;
  if (window.__cloakEngine) return;
  window.__cloakEngine = true;

  const ORIGIN = location.origin;
  const KEY = 'cloak:' + ORIGIN;
  const STYLE_CLASS = {
    Redacted: 'cloak-style-redacted',
    Blur: 'cloak-style-blur',
    Frosted: 'cloak-style-frosted',
  };
  const REVEAL_CLASS = 'cloak-reveal';
  const HOST_ID = '__cloak_host';
  const GUARD_ID = '__cloak_guard';
  const BUS_KEY = '__cloakBusV1';
  /* Page-localStorage flag: "this origin has active masks". Read
     synchronously at document_start so pre-hide only blanks pages that can
     actually show a mask. Holds no names. */
  const ARM_KEY = '__cloak_armed_v1';
  const STARTUP_MAX_MS = 2500;
  const REVEAL_MAX_MS = 2000;
  const LIMITS = {
    masks: 200,
    text: 300,
    name: 120,
    type: 80,
    selector: 600,
    match: 80,
    id: 48,
    rect: 20000,
  };

  let state = { protected: false, style: 'Redacted', masks: [], rev: 0 };
  let applying = false;
  let mo = null;
  let started = false;
  let pending = true;
  let ready = false;
  let revealing = false;
  let watchdog = 0;
  let revealTimer = 0;
  let guard = null;
  let guardRoot = null;
  let saveError = false;
  let lastError = '';
  let lastApplyMs = 0;
  let armed = false;
  let tabMasks = [];
  let tabPaused = false;
  let tabWrite = Promise.resolve();
  let cover = null;
  let contextTarget = null;
  let scope = 'site';
  const undoStack = [];
  const SETUPS_KEY = 'cloak-setup:' + ORIGIN;
  let toolbarVisible = false;
  let toolbarReady = false;
  let results = new Map();
  let elementTargets = new Map();
  let writeQueue = [];
  let writing = false;

  /* ---------------------------------------------------------- private bus */

  const bus = (function () {
    const listeners = new Map();
    const api = {
      lastStatus: null,
      on(type, fn) {
        if (typeof fn !== 'function') return;
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      off(type, fn) {
        const arr = listeners.get(type);
        if (!arr) return;
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      },
      emit(type, detail) {
        if (type === 'status') api.lastStatus = detail;
        const arr = listeners.get(type);
        if (arr) arr.slice().forEach((fn) => { try { fn(detail); } catch (_) {} });
      },
    };
    return api;
  })();
  try { window[BUS_KEY] = bus; } catch (_) {}

  /* ---------------------------------------------------------------- state */

  function inferKind(mask) {
    if (mask && mask.kind) return mask.kind;
    const t = (mask && mask.type) || '';
    if (/column/i.test(t)) return 'column';
    if (/account|header/i.test(t)) return 'account';
    if (/box|region|area/i.test(t)) return 'region';
    if (/name/i.test(t)) return 'name';
    return 'element';
  }

  function clean(v, max) {
    if (typeof v !== 'string') return '';
    return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
  }

  function finite(v, max) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 && n <= max ? n : 0;
  }

  function safeId(v, i) {
    const s = clean(v, LIMITS.id);
    return /^[A-Za-z0-9_-]{1,48}$/.test(s) ? s : 'm' + i;
  }

  function validRect(r) {
    if (!r || typeof r !== 'object') return null;
    const x = Number(r.x);
    const y = Number(r.y);
    const w = Number(r.w);
    const h = Number(r.h);
    if (![x, y, w, h].every(Number.isFinite)) return null;
    if (w <= 0 || h <= 0 || w > LIMITS.rect || h > LIMITS.rect) return null;
    if (Math.abs(x) > LIMITS.rect * 2 || Math.abs(y) > LIMITS.rect * 2) return null;
    return { x: x, y: y, w: w, h: h };
  }

  function defaultName(kind) {
    if (kind === 'name') return 'Client name';
    if (kind === 'column') return 'Campaign column';
    if (kind === 'account') return 'Account name';
    if (kind === 'region') return 'Boxed area';
    return 'Picked element';
  }

  function defaultType(kind) {
    if (kind === 'name') return 'Name · everywhere';
    if (kind === 'column') return 'Column · this site';
    if (kind === 'account') return 'Header · this site';
    if (kind === 'region') return 'Box · this site';
    return 'Picked · this site';
  }

  function normalize(s) {
    const safe = {
      protected: !!(s && s.protected === true),
      style: s && Object.hasOwn(STYLE_CLASS, s.style) ? s.style : 'Redacted',
      masks: [],
      rev: s && Number.isFinite(Number(s.rev)) ? Math.max(0, Math.floor(Number(s.rev))) : 0,
    };
    if (s && Array.isArray(s.masks)) {
      safe.masks = s.masks.slice(0, LIMITS.masks).map((m, i) => {
        if (!m || typeof m !== 'object' || Array.isArray(m)) return null;
        const kind = inferKind(m);
        if (!STYLE_CLASS[safe.style] || ['name', 'column', 'account', 'element', 'region'].indexOf(kind) < 0) return null;
        const out = {
          id: safeId(m.id, i),
          name: clean(m.name, LIMITS.name) || defaultName(kind),
          type: clean(m.type, LIMITS.type) || defaultType(kind),
          kind: kind,
          on: m.on !== false,
        };
        if (typeof m.page === 'string' && m.page.startsWith('/') && m.page.length <= 1000) out.page = m.page;
        if (m.similar === true) out.similar = true;
        if (kind === 'name') {
          out.text = clean(m.text || m.name, LIMITS.text);
          if (m.exact === true) out.exact = true;
          if (out.text.length < 2) return null;
        } else if (kind === 'column') {
          out.match = clean(m.match, LIMITS.match) || 'campaign';
          if (m.scope) out.scope = clean(m.scope, LIMITS.selector);
        } else if (kind === 'element') {
          out.selector = clean(m.selector, LIMITS.selector);
          out.tag = clean(m.tag, 20).toLowerCase();
          out.text = clean(m.text, LIMITS.text);
          if (!out.selector && !out.text) return null;
        } else if (kind === 'region') {
          out.rect = validRect(m.rect);
          if (Object.hasOwn(STYLE_CLASS, m.style)) out.style = m.style;
          if (!out.rect) return null;
          out.docW = finite(m.docW, LIMITS.rect * 2);
          out.docH = finite(m.docH, LIMITS.rect * 2);
        }
        return out;
      }).filter(Boolean);
      const seen = new Set();
      safe.masks = safe.masks.filter((m) => {
        if (seen.has(m.id)) return false;
        seen.add(m.id);
        return true;
      });
    }
    return safe;
  }

  function pageKey() {
    // Preserve hash-router pages without saving URL query parameters.
    return (location.pathname + (location.hash.startsWith('#/') ? location.hash.split('?')[0] : '')).slice(0, 1000);
  }

  function pageMasks() {
    const path = pageKey();
    return state.masks.filter((mask) => !mask.page || mask.page === path);
  }

  function enabled() { return !tabPaused && (state.protected || tabMasks.length > 0); }

  function visibleMasks() {
    if (!enabled()) return [];
    return (state.protected ? pageMasks().concat(tabMasks) : tabMasks).filter((m) => m.on !== false);
  }

  function saveTab(cb) {
    const masks = structuredClone(tabMasks);
    const paused = tabPaused;
    tabWrite = tabWrite.then(() => chrome.runtime.sendMessage({ type: 'cloak:save-tab', masks, paused }))
      .then((result) => !!result?.ok, () => false)
      .then((ok) => {
        saveError = !ok;
        emitStatus();
        if (cb) cb(ok);
      });
  }

  async function readTab() {
    if (typeof chrome.runtime.sendMessage !== 'function') return true;
    try {
      const saved = await chrome.runtime.sendMessage({ type: 'cloak:read-tab' });
      if (!saved?.ok) return false;
      tabMasks = normalize({ masks: saved.masks }).masks;
      tabPaused = saved.paused === true;
      return true;
    } catch (_) { return false; }
  }

  function scopeFor(value) {
    return ['tab', 'page', 'site'].includes(value) ? value : 'site';
  }

  function showCover(on) {
    if (!on) {
      if (cover) { cover.remove(); cover = null; }
      emitStatus();
      return;
    }
    if (cover?.isConnected) return;
    setReveal(false);
    const dialog = document.createElement('dialog');
    dialog.id = '__cloak_cover';
    const inner = document.createElement('div');
    inner.style.cssText = 'display:grid;place-content:center;text-align:center;gap:16px;padding:24px;font:600 18px system-ui;color:#f4f5f9';
    const label = document.createElement('p');
    label.textContent = 'HidePole · Tab covered';
    const restore = document.createElement('button');
    restore.textContent = 'Uncover tab';
    restore.style.cssText = 'padding:10px 16px;border-radius:10px;background:#2fbf71;color:#081e13;border:0;font:inherit;cursor:pointer';
    restore.addEventListener('click', (e) => { if (e.isTrusted) showCover(false); });
    dialog.addEventListener('cancel', (e) => e.preventDefault());
    inner.append(label, restore);
    dialog.append(inner);
    document.documentElement.append(dialog);
    cover = dialog;
    try { dialog.showModal(); }
    catch (_) { dialog.open = true; }
    emitStatus();
  }

  function core(s) {
    return { protected: s.protected, style: s.style, masks: s.masks };
  }

  function sameState(a, b) {
    try { return JSON.stringify(core(a)) === JSON.stringify(core(b)); } catch (_) { return false; }
  }

  function load(cb) {
    let done = false;
    const finish = (ok) => { if (done) return; done = true; cb(ok); };
    try {
      chrome.storage.local.get(KEY, (r) => {
        const err = chrome.runtime.lastError;
        if (err) { finish(false); return; }
        state = normalize(r && r[KEY]);
        finish(true);
      });
    } catch (_) { finish(false); }
  }

  function statusSnapshot() {
    const active = visibleMasks();
    const maskStatus = pageMasks().concat(tabMasks).map((m) => ({
      scope: tabMasks.includes(m) ? 'tab' : m.page ? 'page' : 'site',
      style: m.kind === 'region' ? m.style || '' : undefined,
      id: m.id,
      name: m.name,
      type: m.type,
      kind: inferKind(m),
      on: m.on !== false,
      matched: (results.get(m.id) || 0) > 0,
    }));
    const applied = active.filter((m) => (results.get(m.id) || 0) > 0).length;
    return {
      engine: true,
      origin: ORIGIN,
      ready: ready,
      toolbarReady: toolbarReady,
      toolbarVisible: enabled() && toolbarVisible,
      covered: !!cover?.isConnected,
      visualOnly: active.some((mask) => (mask.style || state.style) !== 'Redacted'),
      canUndo: undoStack.length > 0,
      pending: pending,
      protected: enabled(),
      style: state.style,
      count: active.length,
      total: maskStatus.length,
      applied: applied,
      unmatched: active.length - applied,
      revealing: revealing,
      saveError: saveError,
      error: lastError,
      lastApplyMs: Math.round(lastApplyMs),
      masks: maskStatus,
    };
  }

  function emitStatus() {
    try { bus.emit('status', statusSnapshot()); } catch (_) {}
  }

  /* ----------------------------------------------------------- anti-flash */

  function shouldPrehide() {
    try { return localStorage.getItem(ARM_KEY) === '1'; } catch (_) { return false; }
  }

  function setArmed(on) {
    const next = !!on;
    if (next === armed) return;
    armed = next;
    try {
      if (next) localStorage.setItem(ARM_KEY, '1');
      else localStorage.removeItem(ARM_KEY);
    } catch (_) {}
  }

  function prehide() {
    try { document.documentElement.classList.add('__cloak_pending'); } catch (_) {}
  }

  function reveal() {
    const html = document.documentElement;
    if (!html) return;
    html.classList.remove('__cloak_pending');
    ready = true;
    pending = false;
    clearTimeout(watchdog);
  }

  function showGuard(message) {
    if (!document.documentElement) {
      setTimeout(() => showGuard(message), 50);
      return;
    }
    if (!guard) {
      const host = document.createElement('div');
      host.id = GUARD_ID;
      host.setAttribute('role', 'alert');
      host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;';
      guardRoot = host.attachShadow({ mode: 'closed' });
      guardRoot.innerHTML =
        '<style>' +
        ':host{all:initial}' +
        '.cover{position:fixed;inset:0;background:#0a0a0c;color:#f4f5f9;display:flex;align-items:center;justify-content:center;padding:24px;' +
        'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif;}' +
        '.card{width:min(420px,100%);border:1px solid #2d3142;border-radius:22px;background:#17181f;padding:26px;box-shadow:0 24px 70px rgba(0,0,0,.5)}' +
        '.brand{font-size:12px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:#9ba0b4;margin-bottom:16px}' +
        'h1{font-size:22px;line-height:1.15;letter-spacing:-.02em;margin:0 0 8px}' +
        'p{font-size:14px;line-height:1.55;color:#c9ccda;margin:0 0 14px}' +
        'button{height:42px;padding:0 18px;border:0;border-radius:13px;background:#2fbf71;color:#0b2417;font:inherit;font-weight:800;cursor:pointer}' +
        '.hint{font-size:11.5px;color:#9ba0b4;margin:14px 0 0}' +
        '</style>' +
        '<div class="cover"><div class="card"><div class="brand">HidePole</div>' +
        '<h1>Protection didn\'t load</h1><p id="guard-msg"></p>' +
        '<button id="guard-reload" type="button">Reload page</button>' +
        '<p class="hint">If this keeps happening, turn HidePole off for this site in chrome://extensions.</p>' +
        '</div></div>';
      guardRoot.getElementById('guard-reload').addEventListener('click', () => location.reload());
      guard = host;
    }
    const msg = guardRoot && guardRoot.getElementById('guard-msg');
    if (msg) msg.textContent = message;
    try { document.documentElement.appendChild(guard); } catch (_) {}
  }

  function clearGuard() {
    if (guard) { try { guard.remove(); } catch (_) {} }
    guard = null;
    guardRoot = null;
  }

  function whenBody(cb) {
    if (document.body) { cb(); return; }
    if (!document.documentElement) { setTimeout(() => whenBody(cb), 10); return; }
    let done = false;
    const obs = new MutationObserver(() => go());
    function go() {
      if (done || !document.body) return;
      done = true;
      try { obs.disconnect(); } catch (_) {}
      document.removeEventListener('DOMContentLoaded', go);
      cb();
    }
    try { obs.observe(document.documentElement, { childList: true, subtree: true }); } catch (_) {}
    document.addEventListener('DOMContentLoaded', go, { once: true });
  }

  /* -------------------------------------------------------------- styling */

  function setStyleClass() {
    const html = document.documentElement;
    if (!html) return;
    Object.keys(STYLE_CLASS).forEach((k) => html.classList.remove(STYLE_CLASS[k]));
    html.classList.add(STYLE_CLASS[state.style] || STYLE_CLASS.Redacted);
  }

  function clearDom() {
    document.querySelectorAll('.cloak-el').forEach((el) => el.classList.remove('cloak-el'));
    document.querySelectorAll('.cloak-box').forEach((el) => el.remove());
    document.querySelectorAll('span.cloak-m').forEach((sp) => {
      const p = sp.parentNode;
      if (!p) return;
      p.replaceChild(document.createTextNode(sp.textContent || ''), sp);
      if (p.normalize) p.normalize();
    });
  }

  /* ------------------------------------------------------------- matching */

  function skipTextNode(node) {
    const el = node.parentElement;
    if (!el) return true;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEXTAREA' ||
        tag === 'INPUT' || tag === 'SELECT' || tag === 'OPTION') return true;
    if (el.closest('.cloak-m, #__cloak_cover') || el.closest('#' + HOST_ID) || el.closest('#' + GUARD_ID)) return true;
    if (el.closest('[contenteditable="true"]')) return true;
    return false;
  }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function textNodesIn(root) {
    if (!root) return [];
    if (root.nodeType === 3) return skipTextNode(root) ? [] : [root];
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return [];
    if (root.nodeType === 1 && (root.closest('.' + 'cloak-m') || root.closest('#' + HOST_ID) || root.closest('#' + GUARD_ID))) return [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (skipTextNode(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    let n;
    while ((n = walker.nextNode())) nodes.push(n);
    return nodes;
  }

  function maskWithRe(nodes, re) {
    let count = 0;
    nodes.forEach((node) => {
      const t = node.textContent;
      if (!t) return;
      re.lastIndex = 0;
      if (!re.test(t)) { re.lastIndex = 0; return; }
      re.lastIndex = 0;
      const parent = node.parentElement;
      if (parent && parent.closest('.cloak-el')) {
        let m;
        while ((m = re.exec(t))) {
          count++;
          if (m.index === re.lastIndex) re.lastIndex++;
        }
        return;
      }
      const frag = document.createDocumentFragment();
      let last = 0;
      let local = 0;
      let m;
      while ((m = re.exec(t))) {
        if (m.index > last) frag.appendChild(document.createTextNode(t.slice(last, m.index)));
        const span = document.createElement('span');
        span.className = 'cloak-m';
        span.textContent = m[0];
        frag.appendChild(span);
        last = m.index + m[0].length;
        local++;
        if (m.index === re.lastIndex) re.lastIndex++;
      }
      if (!local) return;
      if (last < t.length) frag.appendChild(document.createTextNode(t.slice(last)));
      if (node.parentNode) {
        node.parentNode.replaceChild(frag, node);
        count += local;
      }
    });
    return count;
  }

  function maskWords(mask, root) {
    const text = clean(String(mask.text || mask.name || ''), LIMITS.text);
    if (text.length < 2) return 0;
    const nodes = textNodesIn(root);
    if (!nodes.length) return 0;

    const phraseRe = new RegExp('(?<![\\p{L}\\p{N}])(' + text.split(/\s+/).map(escapeRe).join('\\s+') + ')(?![\\p{L}\\p{N}])', 'giu');
    let count = maskWithRe(nodes, phraseRe);

    /* If a multi-word name is split by inline markup, mask the capitalised
       words separately as a fallback. This over-masks slightly but closes a
       real leak: "Sharma" in one span and "Textiles" in another. */
    if (!mask.exact && /\s/.test(text)) {
      const tokens = text.split(/\s+/)
        .filter((t, i, arr) => t.length >= 3 && arr.indexOf(t) === i)
        .slice(0, 6);
      if (tokens.length > 1) {
        const tokenRe = new RegExp('(?<![\\p{L}\\p{N}])(' + tokens.map(escapeRe).join('|') + ')(?![\\p{L}\\p{N}])', 'giu');
        count += maskWithRe(nodes, tokenRe);
      }
    }
    return count;
  }

  const TABLE = 'table, [role="table"], [role="grid"], [role="treegrid"]';
  const ROW = '[role="row"]';
  const HEADER = 'th, [role="columnheader"]';
  const CELL = '[role="gridcell"], [role="cell"], [role="rowheader"]';
  const COLUMN_KEYS = ['data-column-key', 'data-column-id', 'data-field'];
  const COLUMN_KEY_SELECTOR = COLUMN_KEYS.map((key) => '[' + key + ']').join(',');

  function columnLabel(value) {
    return value.toLowerCase().replace(/[_–-]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function matchesColumn(value, want) {
    const label = columnLabel(value);
    return label === want || (want === 'campaign' && label === 'campaign name');
  }

  function headerMatches(el, want) {
    return [el.getAttribute('aria-label'), el.getAttribute('title'), textOf(el)]
      .some((text) => text && matchesColumn(text, want));
  }

  function collect(root, selector) {
    const out = [];
    if (!root) return out;
    if (root.nodeType === 1 && root.matches(selector)) out.push(root);
    if (root.querySelectorAll) root.querySelectorAll(selector).forEach((el) => out.push(el));
    return out;
  }

  function closestTable(el) {
    return el && el.closest ? el.closest(TABLE) : null;
  }

  function visualColumn(cells, target) {
    let col = 0;
    for (const cell of cells) {
      if (cell === target) return col;
      col += Number(cell.colSpan) || 1;
    }
    return -1;
  }

  function cellAtVisualColumn(cells, col) {
    let start = 0;
    for (const cell of cells) {
      const span = Number(cell.colSpan) || 1;
      if (col >= start && col < start + span) return cell;
      start += span;
    }
    return null;
  }

  function maskNativeTable(table, want, targets) {
    const rows = Array.from(table.rows);
    const headers = (table.tHead ? Array.from(table.tHead.rows) : rows)
      .flatMap((row) => Array.from(row.cells).filter((cell) => cell.tagName === 'TH'));
    const matching = headers.filter((header) => headerMatches(header, want));
    if (matching.length !== 1 || matching[0].colSpan > 1) return;
    const [header] = matching;
    const col = visualColumn(header.parentElement.cells, header);
    rows.forEach((row) => {
      if (row === header.parentElement || row.closest('thead')) return;
      const cells = Array.from(row.cells).filter((cell) => cell.tagName === 'TD');
      const cell = cells.find((item) => header.id && (item.getAttribute('headers') || '').split(/\s+/).includes(header.id))
        || cellAtVisualColumn(row.cells, col);
      if (cell && cell.tagName === 'TD' && cell.colSpan === 1) targets.add(cell);
    });
  }

  function columnKey(el) {
    for (const key of COLUMN_KEYS) {
      const value = el.getAttribute(key);
      if (value) return columnLabel(value);
    }
    return '';
  }

  function maskAriaTable(table, want, targets) {
    const rows = collect(table, ROW).filter((row) => closestTable(row) === table);
    const headers = collect(table, HEADER).filter((header) => closestTable(header) === table && header.getClientRects().length);
    const matching = headers.filter((header) => headerMatches(header, want));
    if (matching.length !== 1) return;
    const [header] = matching;
    if ((Number(header.getAttribute('aria-colspan')) || 1) > 1) return;
    const headerRow = header.closest(ROW);
    const colIndex = header.getAttribute('aria-colindex');
    const key = columnKey(header);

    rows.forEach((row) => {
      if (row === headerRow || row.querySelector(HEADER)) return;
      const cells = collect(row, CELL).filter((cell) => cell.closest(ROW) === row);
      const explicit = cells.filter((cell) => (key && columnKey(cell) === key) ||
        (colIndex && cell.getAttribute('aria-colindex') === colIndex));
      if (explicit.length === 1) { targets.add(explicit[0]); return; }
      if (explicit.length || (colIndex && cells.some((cell) => cell.hasAttribute('aria-colindex')))) return;
      if (!headerRow) return;
      const logicalHeaderCells = Array.from(headerRow.children).filter((cell) => cell.matches(HEADER + ',' + CELL));
      const index = logicalHeaderCells.indexOf(header);
      if (index !== -1 && cells.length === logicalHeaderCells.length) {
        targets.add(cells[index]);
        return;
      }
      // Some virtual grids omit the selection column or wrap their headers.
      // Require a unique rendered cell aligned with the actual header.
      const rect = header.getBoundingClientRect();
      const aligned = cells.filter((cell) => {
        const box = cell.getBoundingClientRect();
        return box.width > 0 && Math.abs(rect.left - box.left) <= 6 && Math.abs(rect.right - box.right) <= 6;
      });
      if (aligned.length === 1) targets.add(aligned[0]);
    });
  }

  function maskColumn(mask, root, probe) {
    const want = columnLabel(mask.match || 'campaign');
    const targets = new Set();
    const tables = new Set(collect(root, TABLE));
    const near = closestTable(root);
    if (near) tables.add(near);
    let scope = null;
    if (mask.scope) {
      try {
        const matches = document.querySelectorAll(mask.scope);
        if (matches.length !== 1) return 0;
        scope = matches[0];
      } catch (_) { return 0; }
    }
    for (const table of tables) {
      if (scope && table !== scope) continue;
      if (table.tagName === 'TABLE') maskNativeTable(table, want, targets);
      else maskAriaTable(table, want, targets);
      // Column keys also cover dashboards with div-based virtual cells.
      collect(table, COLUMN_KEY_SELECTOR).forEach((cell) => {
        if (closestTable(cell) === table && !cell.closest(HEADER) &&
            !cell.matches(TABLE + ',' + ROW) && matchesColumn(columnKey(cell), want)) targets.add(cell);
      });
    }
    if (!probe) targets.forEach((cell) => cell.classList.add('cloak-el'));
    return targets.size;
  }

  const ACCOUNT_SWITCHERS = [
    '[data-testid*="account-switcher" i]', '[data-testid*="account-selector" i]',
    '[data-testid*="ad-account-switch" i]', '[data-testid*="store-switcher" i]',
    '[data-test-id*="account-switcher" i]', '[data-qa*="account-switcher" i]',
    '[aria-label*="switch account" i]', '[aria-label*="switch ad account" i]',
    '[aria-label*="account switcher" i]', '[aria-label*="select account" i]',
    '[aria-label*="choose account" i]', '[aria-label*="select ad account" i]',
    '[aria-label*="ad account" i][aria-haspopup]', '[title*="switch account" i]',
    '[aria-label*="switch store" i]', '[aria-label*="store switcher" i]',
  ].join(',');
  const SWITCHER_CONTROLS = 'button, [role="button"], [role="combobox"], [aria-haspopup]';

  function maskAccount(root, probe) {
    const targets = new Set(collect(root, ACCOUNT_SWITCHERS));
    const parent = root.closest && root.closest(ACCOUNT_SWITCHERS);
    if (parent) targets.add(parent);

    // Meta's top account control can show the account number with no label.
    // Require the number of the account actually selected in Ads Manager.
    if (location.hostname === 'adsmanager.facebook.com') {
      const account = new URL(location.href).searchParams.get('act') || '';
      if (/^\d{5,25}$/.test(account)) {
        const number = new RegExp('(?:^|[^0-9])' + account + '(?:$|[^0-9])');
        const controls = new Set(collect(root, SWITCHER_CONTROLS));
        const nearest = root.closest && root.closest(SWITCHER_CONTROLS);
        if (nearest) controls.add(nearest);
        controls.forEach((el) => {
          const box = el.getBoundingClientRect();
          if (box.width && box.height && box.top >= 0 && box.top < 220 &&
              number.test([textOf(el), el.getAttribute('aria-label'), el.title].join(' '))) targets.add(el);
        });
      }
    }
    const valid = [...targets].filter((el) => validTarget(el) && el.getClientRects().length);
    if (!probe) valid.forEach((el) => el.classList.add('cloak-el'));
    return valid.length;
  }

  function textOf(el) {
    return String((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
  }

  function validTarget(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el === document.body || el === document.documentElement || el.closest('#__cloak_cover') || el.id === HOST_ID || el.id === GUARD_ID) return null;
    if (el.closest('#' + HOST_ID) || el.closest('#' + GUARD_ID)) return null;
    return el;
  }

  function resolveElement(mask) {
    const want = String(mask.text || '').replace(/\s+/g, ' ').trim();
    let candidates = [];
    if (mask.selector) {
      try { candidates = Array.from(document.querySelectorAll(mask.selector)); } catch (_) { candidates = []; }
    }
    if (candidates.length === 1) return validTarget(candidates[0]);
    if (candidates.length > 1) {
      if (!want) return null;
      const exact = candidates.filter((el) => textOf(el) === want);
      return exact.length === 1 ? validTarget(exact[0]) : null;
    }
    if (!want) return null;
    const tag = (mask.tag || '*').toUpperCase();
    let els = [];
    try { els = Array.from(document.querySelectorAll(tag === '*' ? '*' : tag.toLowerCase())); } catch (_) {}
    const exact = els.filter((el) => !el.children.length && textOf(el) === want);
    return exact.length === 1 ? validTarget(exact[0]) : null;
  }

  function maskElement(mask, root) {
    if (mask.similar) {
      const targets = collect(document, mask.selector).filter(validTarget);
      if (!targets.length || targets.length > LIMITS.masks) return 0;
      const matching = targets.filter((el) => !root || root === el || root.contains(el));
      matching.forEach((el) => el.classList.add('cloak-el'));
      return matching.length;
    }
    let target = elementTargets.get(mask.id);
    if (!target || !target.isConnected) {
      target = resolveElement(mask);
      if (!target) return 0;
      elementTargets.set(mask.id, target);
    }
    if (root && root.nodeType === 1 && root !== target && !root.contains(target)) return 0;
    target.classList.add('cloak-el');
    return 1;
  }

  function renderRegions() {
    if (!document.body) return new Set();
    const docW = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth, window.innerWidth);
    const docH = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, window.innerHeight);
    const wanted = new Map();
    if (enabled()) {
      visibleMasks().forEach((m) => {
        if (inferKind(m) !== 'region' || m.on === false || !m.rect) return;
        wanted.set(m.id, m);
      });
    }
    document.querySelectorAll('.cloak-box').forEach((box) => {
      if (!wanted.has(box.getAttribute('data-cloak-id'))) box.remove();
    });
    const rendered = new Set();
    wanted.forEach((m, id) => {
      let box = null;
      try { box = document.querySelector('.cloak-box[data-cloak-id="' + cssEscape(id) + '"]'); } catch (_) {}
      if (!box) {
        box = document.createElement('div');
        box.className = 'cloak-box';
        box.setAttribute('data-cloak-id', id);
        box.title = 'HidePole mask';
        (document.body || document.documentElement).appendChild(box);
      }
      if (m.style) box.dataset.cloakStyle = m.style;
      else delete box.dataset.cloakStyle;
      const r = m.rect;
      const sx = m.docW ? docW / m.docW : 1;
      const sy = m.docH ? docH / m.docH : 1;
      box.style.cssText = 'left:' + (r.x * sx) + 'px;top:' + (r.y * sy) + 'px;' +
        'width:' + (r.w * sx) + 'px;height:' + (r.h * sy) + 'px;';
      rendered.add(id);
    });
    return rendered;
  }

  /* --------------------------------------------------------------- apply */

  function applyMask(mask, root) {
    const kind = inferKind(mask);
    if (kind === 'name') return maskWords(mask, root);
    if (kind === 'column') return maskColumn(mask, root);
    if (kind === 'account') return maskAccount(root);
    if (kind === 'element') return maskElement(mask, root);
    return 0;
  }

  function apply() {
    if (!document.body) return false;
    const t0 = performance.now();
    applying = true;
    unobserve();
    clearDom();
    if (enabled()) {
      setStyleClass();
    } else {
      toolbarVisible = false;
      revealing = false;
      clearTimeout(revealTimer);
      document.documentElement.classList.remove(...Object.values(STYLE_CLASS), REVEAL_CLASS);
    }
    results = new Map();
    elementTargets = new Map();
    if (enabled()) {
      visibleMasks().forEach((mask) => {
        if (mask.on === false) return;
        const n = applyMask(mask, document.body);
        if (n > 0) results.set(mask.id, n);
      });
    }
    const rendered = renderRegions();
    if (enabled()) {
      visibleMasks().forEach((mask) => {
        if (inferKind(mask) === 'region' && mask.on !== false && rendered.has(mask.id)) results.set(mask.id, 1);
      });
    }
    applying = false;
    if (visibleMasks().length) observe();
    // The page flag is only a startup hint. Tab-only masks never set it.
    setArmed(state.protected && state.masks.some((m) => m.on !== false));
    if (!revealing) document.documentElement.classList.remove(REVEAL_CLASS);
    lastApplyMs = performance.now() - t0;
    pending = false;
    emitStatus();
    return true;
  }

  function setReveal(on) {
    if (on) {
      if (!enabled() || cover?.isConnected) return;
      revealing = true;
      document.documentElement.classList.add(REVEAL_CLASS);
      clearTimeout(revealTimer);
      revealTimer = setTimeout(() => setReveal(false), REVEAL_MAX_MS);
    } else {
      revealing = false;
      document.documentElement.classList.remove(REVEAL_CLASS);
      clearTimeout(revealTimer);
    }
    emitStatus();
  }

  function isOwnNode(n) {
    if (!n || n.nodeType !== 1) return false;
    return n.id === HOST_ID || n.id === GUARD_ID || n.id === '__cloak_cover' ||
      !!n.closest('#' + HOST_ID) || !!n.closest('#' + GUARD_ID) ||
      n.classList.contains('cloak-box') || n.classList.contains('__cloak_boxsel');
  }

  function isOwnMutation(r) {
    if (isOwnNode(r.target)) return true;
    for (let i = 0; i < r.addedNodes.length; i++) {
      if (isOwnNode(r.addedNodes[i])) return true;
    }
    for (let i = 0; i < r.removedNodes.length; i++) {
      if (isOwnNode(r.removedNodes[i])) return true;
    }
    return false;
  }

  function isMaskableRoot(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === HOST_ID || el.id === GUARD_ID) return false;
    if (el.closest('#' + HOST_ID) || el.closest('#' + GUARD_ID)) return false;
    if (el.classList.contains('cloak-box') || el.classList.contains('cloak-m')) return false;
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'LINK' ||
        el.tagName === 'META' || el.tagName === 'HEAD' || el.tagName === 'TITLE') return false;
    return true;
  }

  function minimizeRoots(roots) {
    const uniq = [];
    roots.forEach((el) => { if (el && uniq.indexOf(el) < 0) uniq.push(el); });
    return uniq.filter((el, i) => !uniq.some((other, j) => j !== i && other.contains(el)));
  }

  function structuralRemoval(record) {
    for (let i = 0; i < record.removedNodes.length; i++) {
      const n = record.removedNodes[i];
      if (n.nodeType !== 1) continue;
      try {
        if (n.matches('table, thead, tbody, tr, td, th, [role="table"], [role="grid"], [role="treegrid"], [role="row"], [role="gridcell"], [role="cell"], [role="columnheader"], .cloak-el, .cloak-m')) return true;
      } catch (_) {}
      for (const el of elementTargets.values()) {
        if (n === el || (n.contains && n.contains(el))) return true;
      }
    }
    return false;
  }

  function reconcile(records) {
    if (!document.body || !enabled()) return;
    const t0 = performance.now();
    const roots = [];
    let bodyReplaced = false;
    let structural = false;

    records.forEach((r) => {
      if (r.type === 'childList' && r.target === document.documentElement) {
        for (let i = 0; i < r.addedNodes.length; i++) {
          if (r.addedNodes[i] === document.body) bodyReplaced = true;
        }
      }
      if (r.type === 'childList' && structuralRemoval(r)) structural = true;
      if (r.type === 'characterData') {
        if (r.target.parentElement) roots.push(r.target.parentElement);
      } else if (r.type === 'childList') {
        r.addedNodes.forEach((n) => {
          if (n.nodeType === 3 && n.parentElement) roots.push(n.parentElement);
          else if (n.nodeType === 1) roots.push(n);
        });
      } else if (r.type === 'attributes') {
        roots.push(r.target);
      }
    });

    if (bodyReplaced || structural || records.some((r) => r.type === 'attributes' &&
        ['aria-colindex', 'aria-colspan', 'role', 'aria-label', 'data-column-key', 'data-column-id', 'data-field'].includes(r.attributeName))) {
      apply();
      return;
    }

    const list = minimizeRoots(roots.filter(isMaskableRoot));
    if (!list.length) {
      setStyleClass();
      if (!revealing) document.documentElement.classList.remove(REVEAL_CLASS);
      return;
    }
    if (list.length > 60) {
      apply();
      return;
    }

    applying = true;
    unobserve();
    list.forEach((root) => {
      visibleMasks().forEach((mask) => {
        if (mask.on === false) return;
        const n = applyMask(mask, root);
        if (n > 0) results.set(mask.id, (results.get(mask.id) || 0) + n);
      });
    });
    const rendered = renderRegions();
    visibleMasks().forEach((mask) => {
      if (inferKind(mask) === 'region' && mask.on !== false && rendered.has(mask.id)) results.set(mask.id, 1);
    });
    setStyleClass();
    if (!revealing) document.documentElement.classList.remove(REVEAL_CLASS);
    applying = false;
    observe();
    lastApplyMs = performance.now() - t0;
    emitStatus();
  }

  function observe() {
    if (mo || !document.documentElement) return;
    mo = new MutationObserver((records) => {
      if (applying) return;
      const external = records.filter((r) => !isOwnMutation(r));
      if (external.length) reconcile(external);
    });
    try {
      mo.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'role', 'aria-colindex', 'aria-colspan',
          'aria-label', 'data-column-key', 'data-column-id', 'data-field'],
      });
    } catch (_) {}
  }

  function unobserve() {
    if (mo) {
      try { mo.disconnect(); } catch (_) {}
      mo = null;
    }
  }

  /* ------------------------------------------------------------- picking */

  function cssEscape(v) {
    if (window.CSS && CSS.escape) return CSS.escape(v);
    return String(v).replace(/[^a-zA-Z0-9_\u00a0-\uffff-]/g, (c) => '\\' + c);
  }

  function uniqueSelector(sel) {
    try { return document.querySelectorAll(sel).length === 1; } catch (_) { return false; }
  }

  function selectorFor(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id && uniqueSelector('#' + cssEscape(el.id))) return '#' + cssEscape(el.id);

    const attrs = ['data-testid', 'data-test-id', 'data-test', 'name', 'aria-label'];
    for (let i = 0; i < attrs.length; i++) {
      const v = el.getAttribute(attrs[i]);
      if (v && v.length < 80) {
        const safe = v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const sel = el.tagName.toLowerCase() + '[' + attrs[i] + '="' + safe + '"]';
        if (uniqueSelector(sel)) return sel;
      }
    }

    const parts = [];
    let node = el;
    for (let depth = 0; node && node.nodeType === 1 && depth < 6; depth++) {
      let part = node.tagName.toLowerCase();
      if (node.id && uniqueSelector('#' + cssEscape(node.id))) {
        parts.unshift('#' + cssEscape(node.id));
        break;
      }
      const parent = node.parentElement;
      if (parent) {
        const sibs = Array.from(parent.children).filter((c) => c.tagName === node.tagName);
        if (sibs.length > 1) part += ':nth-of-type(' + (sibs.indexOf(node) + 1) + ')';
      }
      parts.unshift(part);
      if (!parent || parent === document.body) {
        if (parent === document.body) parts.unshift('body');
        break;
      }
      node = parent;
    }
    const sel = parts.join(' > ');
    return uniqueSelector(sel) ? sel : '';
  }

  function labelFor(el) {
    const aria = el && el.getAttribute ? el.getAttribute('aria-label') : '';
    return clean(aria || 'Picked element', LIMITS.name) || 'Picked element';
  }

  function buildElementMask(el, intent, word) {
    if (!validTarget(el) || !el.isConnected) return null;
    const tag = el.tagName.toLowerCase();
    const nameWord = clean(String(word || '').replace(/\s+/g, ' '), LIMITS.text);
    if (intent === 'name' && nameWord.length >= 2) {
      return {
        id: uid(),
        name: 'Hidden text',
        type: 'Text · ' + nameWord.length + ' characters',
        kind: 'name',
        text: nameWord,
        on: true,
      };
    }
    const selector = selectorFor(el);
    const text = textOf(el).slice(0, LIMITS.text);
    if (!selector && !text) return null;
    return {
      id: uid(),
      name: labelFor(el),
      type: 'Picked · this site',
      kind: 'element',
      selector: selector,
      tag: tag,
      text: text,
      on: true,
    };
  }

  function uid() { return 'm' + Math.random().toString(36).slice(2, 9); }

  /* ------------------------------------------------------- write pipeline */

  function applyOp(s, op) {
    if (!op) return;
    if (op.type === 'add') {
      if (!s.masks.some((m) => m.id === op.mask.id)) s.masks.push(op.mask);
      if (!s.protected) s.protected = true;
    } else if (op.type === 'add-or-resume') {
      const existing = s.masks.find((m) => {
        if (inferKind(m) !== inferKind(op.mask)) return false;
        if (inferKind(m) === 'name') return String(m.text || '').toLowerCase() === String(op.mask.text || '').toLowerCase();
        if (inferKind(m) === 'column') return m.match === op.mask.match && m.scope === op.mask.scope;
        return true;
      });
      if (existing) existing.on = true;
      else s.masks.push(op.mask);
      if (!s.protected) s.protected = true;
    } else if (op.type === 'remove') {
      s.masks = s.masks.filter((m) => m.id !== op.id);
    } else if (op.type === 'toggle') {
      const m = s.masks.find((x) => x.id === op.id);
      if (m) m.on = op.on !== false;
    } else if (op.type === 'protected') {
      s.protected = op.value !== false;
    } else if (op.type === 'style') {
      if (Object.hasOwn(STYLE_CLASS, op.style)) s.style = op.style;
    } else if (op.type === 'clear') {
      s.masks = op.ids ? s.masks.filter((mask) => !op.ids.includes(mask.id)) : [];
    } else if (op.type === 'edit') {
      const mask = s.masks.find((m) => m.id === op.id);
      if (mask) Object.assign(mask, op.changes);
    } else if (op.type === 'restore') {
      const restored = new Map(op.masks.map((mask) => [mask.id, mask]));
      s.masks = s.masks.map((mask) => {
        const previous = restored.get(mask.id);
        restored.delete(mask.id);
        return previous || mask;
      });
      s.masks.push(...restored.values());
    }
  }

  function enqueue(op, cb) {
    writeQueue.push({ op: op, cb: cb });
    drainWrites();
  }

  function drainWrites() {
    if (writing || !writeQueue.length) return;
    writing = true;
    const batch = writeQueue.splice(0);
    let settled = false;
    const writeTimer = setTimeout(() => {
      settle(false, 'Saving masks timed out.');
    }, 2500);

    function settle(ok, errText) {
      if (settled) return;
      settled = true;
      clearTimeout(writeTimer);
      writing = false;
      saveError = !ok;
      lastError = ok ? '' : (errText || 'Could not save masks on this device.');
      emitStatus();
      batch.forEach((item) => { if (item.cb) item.cb(ok); });
      drainWrites();
    }

    try {
      chrome.storage.local.get(KEY, (r) => {
        if (settled) return;
        if (chrome.runtime.lastError) { settle(false, 'Could not read saved masks.'); return; }
        const base = normalize(r && r[KEY]);
        batch.forEach((item) => applyOp(base, item.op));
        base.rev = (Number(base.rev) || 0) + 1;
        const before = JSON.stringify(core(state));
        state = base;
        if (JSON.stringify(core(state)) !== before) apply();
        else emitStatus();
        try {
          chrome.storage.local.set({ [KEY]: state }, () => {
            if (settled) return;
            const err = chrome.runtime.lastError;
            settle(!err, err ? 'Could not save masks on this device.' : '');
          });
        } catch (_) {
          settle(false, 'Could not save masks on this device.');
        }
      });
    } catch (_) {
      settle(false, 'Could not read saved masks.');
    }
  }

  function inverseFor(masks, op) {
    const mask = masks.find((m) => m.id === op.id);
    if (op.type === 'add') return { type: 'remove', id: op.mask.id };
    if (['edit', 'toggle', 'remove'].includes(op.type) && mask) {
      return { type: 'restore', masks: [structuredClone(mask)] };
    }
    if (op.type === 'clear' && op.ids?.length) {
      return { type: 'restore', masks: structuredClone(masks.filter((m) => op.ids.includes(m.id))) };
    }
    return null;
  }

  function recordUndo(entries) {
    const valid = entries.filter((item) => item.op);
    if (!valid.length) return;
    undoStack.push(valid);
    if (undoStack.length > 20) undoStack.shift();
  }

  function commitOp(op, cb, target = 'site', record = true) {
    if (target === 'tab') {
      if (record) recordUndo([{ target, op: inverseFor(tabMasks, op) }]);
      const draft = { masks: tabMasks, protected: true, style: state.style };
      applyOp(draft, op);
      tabMasks = draft.masks;
      apply();
      saveTab(cb);
      return;
    }
    if (record) recordUndo([{ target, op: inverseFor(state.masks, op) }]);
    applyOp(state, op);
    state.rev = (Number(state.rev) || 0) + 1;
    apply();
    enqueue(op, cb);
  }

  function undo(cb) {
    const entries = undoStack.pop();
    if (!entries) { if (cb) cb(false); return; }
    let remaining = entries.length;
    let saved = true;
    entries.forEach(({ target, op }) => commitOp(op, (ok) => {
      saved = saved && ok;
      if (--remaining === 0 && cb) cb(saved);
    }, target, false));
  }

  function maskTarget(id) {
    return tabMasks.some((mask) => mask.id === id) ? 'tab' : 'site';
  }

  function getMask(id) { return pageMasks().concat(tabMasks).find((mask) => mask.id === id); }

  function clearPage(cb) {
    const local = { type: 'clear', ids: pageMasks().map((m) => m.id) };
    const temporary = { type: 'clear', ids: tabMasks.map((m) => m.id) };
    const ops = [{ target: 'site', op: local }, { target: 'tab', op: temporary }].filter(({ op }) => op.ids.length);
    recordUndo(ops.map(({ target, op }) => ({ target, op: inverseFor(target === 'tab' ? tabMasks : state.masks, op) })));
    let remaining = ops.length;
    let saved = true;
    if (!remaining && cb) cb(true);
    ops.forEach(({ target, op }) => commitOp(op, (ok) => {
      saved = saved && ok;
      if (--remaining === 0 && cb) cb(saved);
    }, target, false));
  }

  function addMask(mask, cb, requestedScope = scope) {
    const target = scopeFor(requestedScope);
    if (!mask || (target === 'tab' ? tabMasks : state.masks).length >= LIMITS.masks) {
      if (cb) cb(false);
      return;
    }
    if (target === 'page') mask.page = pageKey();
    tabPaused = false;
    if (target !== 'tab' && tabMasks.length && !state.protected) saveTab();
    commitOp({ type: 'add', mask }, cb, target === 'tab' ? 'tab' : 'site');
    if (results.has(mask.id)) bus.emit('mask-added', { kind: inferKind(mask) });
    else bus.emit('mask-error', { message: 'Added, but no match was found on this page.' });
  }

  function similarTargets(el) {
    if (!validTarget(el)) return null;
    const cell = el.closest('td, ' + CELL);
    const table = closestTable(cell);
    if (table && cell) {
      const tableSelector = selectorFor(table);
      const ariaIndex = cell.getAttribute('aria-colindex');
      let selector = '';
      if (tableSelector && /^[1-9]\d*$/.test(ariaIndex || '')) {
        selector = tableSelector + ' :is(' + CELL + ')[aria-colindex="' + ariaIndex + '"]';
      } else if (tableSelector && cell.tagName === 'TD') {
        const rows = [...table.tBodies].flatMap((body) => [...body.rows]);
        const row = cell.parentElement;
        const index = cell.cellIndex;
        const regular = rows.every((item) => item.cells.length === row.cells.length &&
          [...item.cells].every((item) => item.colSpan === 1 && item.rowSpan === 1));
        if (regular) selector = tableSelector + ' > tbody > tr > td:nth-child(' + (index + 1) + ')';
      }
      if (selector) {
        const elements = collect(document, selector);
        if (elements.length >= 2 && elements.length <= LIMITS.masks && elements.every((item) => closestTable(item) === table)) {
          return { elements, selector };
        }
      }
    }
    const parent = el.parentElement;
    if (!parent || parent === document.body) return null;
    const scopeSelector = selectorFor(parent);
    if (!scopeSelector) return null;
    const tag = cssEscape(el.localName);
    const classes = [...el.classList].filter((value) => !value.startsWith('cloak-'));
    const shapes = classes.map((value) => tag + '.' + cssEscape(value));
    if (el.getAttribute('role')) shapes.push(tag + '[role="' + cssEscape(el.getAttribute('role')) + '"]');
    shapes.push(tag);
    for (const shape of shapes) {
      const elements = [...parent.children].filter((node) => node.matches(shape));
      if (elements.length >= 2 && elements.length <= LIMITS.masks) {
        return { elements, selector: scopeSelector + ' > ' + shape };
      }
    }
    return null;
  }

  function editBox(id, changes, cb) {
    const mask = getMask(id);
    if (!mask || mask.kind !== 'region') { if (cb) cb(false); return; }
    const patch = {};
    if (changes.rect) {
      const rect = validRect(changes.rect);
      if (!rect) { if (cb) cb(false); return; }
      patch.rect = rect;
      patch.docW = finite(changes.docW, LIMITS.rect * 2);
      patch.docH = finite(changes.docH, LIMITS.rect * 2);
    }
    if (changes.style === '' || Object.hasOwn(STYLE_CLASS, changes.style)) patch.style = changes.style;
    if (!Object.keys(patch).length) { if (cb) cb(false); return; }
    commitOp({ type: 'edit', id, changes: patch }, cb, maskTarget(id));
  }

  async function setupAction(message) {
    const value = await chrome.storage.local.get(SETUPS_KEY);
    const setups = Array.isArray(value[SETUPS_KEY]) ? value[SETUPS_KEY].slice(0, 10) : [];
    const list = () => setups.map(({ id, name }) => ({ id, name }));
    if (message.action === 'list') return { ok: true, setups: list() };
    if (message.action === 'save') {
      const name = clean(message.name, 48);
      const masks = pageMasks();
      if (!name || !masks.length) return { ok: false };
      const index = setups.findIndex((setup) => setup.name.toLowerCase() === name.toLowerCase());
      if (index !== -1) return { ok: false, reason: 'duplicate' };
      if (setups.length === 10) return { ok: false, reason: 'limit' };
      setups.push({ id: uid(), name, masks: structuredClone(masks) });
    } else {
      const index = setups.findIndex((setup) => setup.id === message.id);
      if (index === -1) return { ok: false };
      if (message.action === 'delete') setups.splice(index, 1);
      else if (message.action === 'apply' && state.protected && !tabPaused) {
        const masks = normalize({ masks: setups[index].masks }).masks
          .filter((mask) => !mask.page || mask.page === pageKey());
        if (!masks.length) return { ok: false, reason: 'other-page' };
        const comparable = (mask) => JSON.stringify({ ...mask, id: '' });
        const fresh = masks.filter((mask) => !state.masks.some((m) => comparable(m) === comparable(mask)));
        if (state.masks.length + fresh.length > LIMITS.masks) return { ok: false };
        if (!fresh.length) return { ok: true, setups: list() };
        const added = fresh.map((mask) => ({ ...mask, id: uid() }));
        recordUndo([{ target: 'site', op: { type: 'clear', ids: added.map((mask) => mask.id) } }]);
        const ok = await new Promise((resolve) => commitOp({ type: 'restore', masks: added }, resolve, 'site', false));
        return { ok, setups: list() };
      } else return { ok: false };
    }
    await chrome.storage.local.set({ [SETUPS_KEY]: setups });
    return { ok: true, setups: list() };
  }

  window.addEventListener('contextmenu', (event) => {
    if (event.isTrusted) contextTarget = { page: location.href, el: event.composedPath()[0] };
  }, true);

  function useContextMask(msg) {
    if (!ready || pending || lastError || msg.page && msg.page !== location.href) return;
    if (msg.kind === 'text') {
      const text = clean(String(msg.text || '').replace(/\s+/g, ' '), LIMITS.text);
      if (text.length >= 2) addMask({ id: uid(), name: 'Selected text', kind: 'name', type: 'Text', text, on: true, exact: true }, null, 'tab');
    } else if (contextTarget?.page === location.href) {
      addMask(buildElementMask(contextTarget.el, 'pick'), null, 'tab');
    }
    contextTarget = null;
  }

  /* ------------------------------------------------------------ lifecycle */

  function start() {
    if (started) return;
    started = true;
    pending = true;
    lastError = '';
    emitStatus();

    watchdog = setTimeout(() => {
      if (!pending) return;
      lastError = 'HidePole is taking too long to confirm this page.';
      if (armed) showGuard('HidePole could not confirm that this page is protected. Reload the page to try again.');
      emitStatus();
    }, STARTUP_MAX_MS);

    const tabRead = readTab();
    load(async (ok) => {
      const tabOk = await tabRead;
      if (!ok || !tabOk) {
        lastError = 'HidePole could not read the masks saved for this site.';
        if (armed) showGuard('HidePole could not read the masks saved for this site. Reload the page to try again.');
        emitStatus();
        return;
      }
      const hasActive = visibleMasks().length > 0;
      if (!hasActive) {
        setArmed(state.protected && state.masks.some((m) => m.on !== false));
        reveal();
        clearGuard();
        unobserve();
        emitStatus();
        return;
      }
      whenBody(() => {
        if (!document.body) return;
        apply();
        clearTimeout(watchdog);
        reveal();
        clearGuard();
        lastError = '';
        emitStatus();
      });
    });
  }

  try {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || !msg.type) return;
      if (sender && sender.id && sender.id !== chrome.runtime.id) return;

      if (msg.type === 'cloak:ping') {
        sendResponse && sendResponse(statusSnapshot());
        return;
      }

      if (msg.type === 'cloak:cover') {
        showCover(msg.on !== false);
        sendResponse(statusSnapshot());
        return;
      }
      if (msg.type === 'cloak:context-mask') {
        useContextMask(msg);
        return;
      }

      if (msg.type === 'cloak:reveal') {
        setReveal(msg.on !== false);
        sendResponse && sendResponse(statusSnapshot());
        return;
      }

      const reply = (ok, reason) => {
        const snap = statusSnapshot();
        snap.ok = !!ok;
        if (reason) snap.reason = reason;
        sendResponse && sendResponse(snap);
      };

      if (!ready || pending || lastError) { reply(false, 'unavailable'); return; }

      if (msg.type === 'cloak:tool-scope') {
        scope = scopeFor(msg.scope);
        reply(true);
        return;
      }

      if (msg.type === 'cloak:undo') { undo(reply); return true; }

      if (msg.type === 'cloak:setup') {
        setupAction(msg).then((result) => sendResponse({ ...statusSnapshot(), ...result }), () => reply(false));
        return true;
      }

      if (msg.type === 'cloak:box-style') { editBox(String(msg.id), { style: msg.style }, reply); return true; }

      if (msg.type === 'cloak:show-tools') {
        if (!enabled() || !toolbarReady) { reply(false, 'unavailable'); return; }
        if (msg.scope) scope = scopeFor(msg.scope);
        toolbarVisible = msg.visible === true;
        emitStatus();
        if (toolbarVisible && ['pick', 'box', 'name', 'column', 'similar'].includes(msg.tool)) bus.emit('tool-mode', msg.tool);
        if (toolbarVisible && msg.tool === 'edit') {
          const mask = getMask(msg.id);
          const box = mask?.kind === 'region' && document.querySelector('.cloak-box[data-cloak-id="' + cssEscape(mask.id) + '"]');
          if (!box) { reply(false, 'unmatched'); return; }
          bus.emit('box-edit', { id: mask.id, box, style: mask.style });
        }
        reply(true);
        return;
      }

      if (msg.type === 'cloak:add-name') {
        if (!enabled()) { reply(false, 'disabled'); return; }
        const text = clean(String(msg.text || '').replace(/\s+/g, ' '), LIMITS.text);
        if (text.length < 2) { reply(false); return true; }
        addMask({
          id: uid(),
          name: 'Hidden text',
          type: 'Text · ' + text.length + ' characters',
          exact: true,
          kind: 'name',
          text: text,
          on: true,
        }, reply, msg.scope || scope);
        return true;
      }

      if (msg.type === 'cloak:add-preset') {
        if (!enabled()) { reply(false, 'disabled'); return; }
        const preset = String(msg.preset || '');
        let mask = null;
        if (preset === 'Campaign column') {
          mask = { id: uid(), name: 'Campaign column', type: 'Column · this site', kind: 'column', match: 'campaign', on: true };
        } else if (preset === 'Account name') {
          mask = { id: uid(), name: 'Account name', type: 'Header · this site', kind: 'account', on: true };
        } else if (preset === 'Client name') {
          const text = clean(String(msg.text || '').replace(/\s+/g, ' '), LIMITS.text);
          if (text.length < 2) { reply(false); return true; }
          mask = { id: uid(), name: 'Client name', type: 'Name · ' + text.length + ' characters', kind: 'name', text: text, on: true };
        }
        if (!mask) { reply(false); return; }
        if ((mask.kind === 'column' && !maskColumn(mask, document.body, true)) ||
            (mask.kind === 'account' && !maskAccount(document.body, true))) {
          reply(false, 'unmatched');
          return;
        }
        commitOp({ type: 'add-or-resume', mask: mask }, reply);
        return true;
      }

      if (msg.type === 'cloak:remove-mask') {
        commitOp({ type: 'remove', id: String(msg.id || '') }, reply, maskTarget(msg.id));
        return true;
      }

      if (msg.type === 'cloak:toggle-mask') {
        commitOp({ type: 'toggle', id: String(msg.id || ''), on: msg.on !== false }, reply, maskTarget(msg.id));
        return true;
      }

      if (msg.type === 'cloak:set-protected') {
        if (msg.scope) scope = scopeFor(msg.scope);
        toolbarVisible = msg.value === true;
        changeProtection(toolbarVisible, reply);
        return true;
      }

      if (msg.type === 'cloak:set-style') {
        commitOp({ type: 'style', style: String(msg.style || '') }, reply);
        return true;
      }

      if (msg.type === 'cloak:clear') {
        clearPage(reply);
        return true;
      }
    });
  } catch (_) {}

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[KEY]) return;
      const next = normalize(changes[KEY].newValue);
      if (sameState(next, state)) {
        state.rev = next.rev;
        return;
      }
      state = next;
      apply();
      emitStatus();
    });
  } catch (_) {}

  function changeProtection(on, cb) {
    if (tabMasks.length) {
      tabPaused = !on;
      if (on && !state.protected) {
        apply();
        saveTab(cb);
        return;
      }
      saveTab();
    }
    commitOp({ type: 'protected', value: on }, cb);
  }

  bus.on('similar-preview', (d) => d.reply(similarTargets(d.el)?.elements || []));

  let route = pageKey();
  function routeChanged() {
    const next = pageKey();
    if (route === next) return;
    route = next;
    contextTarget = null;
    undoStack.length = 0;
    bus.emit('cancel-tools');
    if (ready) apply();
  }
  window.navigation?.addEventListener('currententrychange', routeChanged);
  window.addEventListener('popstate', routeChanged);
  window.addEventListener('hashchange', routeChanged);

  bus.on('cmd', (d) => {
    if (!d || !d.cmd) return;
    if (d.cmd === 'hide-tools') {
      toolbarVisible = false;
      emitStatus();
    } else if (d.cmd === 'set-protected') {
      changeProtection(d.value !== false);
    } else if (d.cmd === 'undo') {
      undo();
    } else if (d.cmd === 'edit-box') {
      editBox(d.id, d);
    } else if (d.cmd === 'remove-box' && getMask(d.id)?.kind === 'region') {
      commitOp({ type: 'remove', id: d.id }, null, maskTarget(d.id));
    } else if (d.cmd === 'reveal') {
      setReveal(d.on !== false);
    } else if (d.cmd === 'clear') {
      clearPage();
    } else if (d.cmd === 'refresh') {
      load((ok) => { if (ok) { apply(); emitStatus(); } });
    } else if (d.cmd === 'pick' && d.el && enabled() && ready && !pending && !lastError) {
      if (d.intent === 'similar') {
        const similar = similarTargets(d.el);
        if (!similar) { bus.emit('mask-error', { message: 'No similar items in this group.' }); return; }
        addMask({ id: uid(), name: 'Similar elements', type: 'Group', kind: 'element', selector: similar.selector, similar: true, on: true });
        return;
      }
      if (d.intent === 'column') {
        const header = d.el.closest(HEADER);
        const table = closestTable(header);
        const scope = table && selectorFor(table);
        const match = header && clean(textOf(header) || header.getAttribute('aria-label'), LIMITS.match);
        const mask = { id: uid(), name: 'Picked column', type: 'Column · this site', kind: 'column', scope, match, on: true };
        if (!scope || !match || !maskColumn(mask, table, true)) {
          bus.emit('mask-error', { message: 'This column could not be identified. Try Box or Pick.' });
          return;
        }
        addMask(mask);
        return;
      }
      const mask = buildElementMask(d.el, d.intent, d.word);
      if (!mask) {
        bus.emit('mask-error', { message: 'Could not identify that element. Try Box instead.' });
        return;
      }
      addMask(mask);
    } else if (d.cmd === 'region' && d.rect && enabled() && ready && !pending && !lastError) {
      const rect = validRect(d.rect);
      if (!rect) {
        bus.emit('mask-error', { message: 'That box is too small. Drag a larger area.' });
        return;
      }
      addMask({
        id: uid(),
        name: 'Boxed area',
        type: 'Box · this site',
        kind: 'region',
        rect: rect,
        docW: finite(d.docW, LIMITS.rect * 2),
        docH: finite(d.docH, LIMITS.rect * 2),
        on: true,
      });
    }
  });

  bus.on('toolbar-ready', () => {
    toolbarReady = true;
    emitStatus();
  });

  function bootStart() {
    if (!document.documentElement) { setTimeout(bootStart, 0); return; }
    armed = shouldPrehide();
    if (armed) prehide();
    start();
  }
  bootStart();
})();
