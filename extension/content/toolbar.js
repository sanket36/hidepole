/* HidePole — on-page floating call toolbar (from the approved design).
 * Pick / Box / Name persist real masks through the engine.
 *
 * The engine and toolbar share the extension's isolated world. Commands and
 * status move over a private object on that world, never over page DOM
 * events, so a page script cannot clear masks or fake a green status.
 */
(function () {
  if (window.__cloakToolbarLoaded) return;
  window.__cloakToolbarLoaded = true;

  const Z = 2147483000;
  const BUS_KEY = '__cloakBusV1';
  const ICON = {
    pick: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 4 7.5 16 2-7 7-2z"/><path d="M13 13l7 7"/></svg>',
    box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="3" stroke-dasharray="4 3"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>',
    name: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5h16v2"/><path d="M9 20h6M12 5v15"/></svg>',
    reveal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>',
    clear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6"/></svg>',
    cursor: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 4 7.5 16 2-7 7-2z"/><path d="M13 13l7 7"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  };

  const host = document.createElement('div');
  host.id = '__cloak_host';
  host.style.cssText = 'all:initial;position:fixed;left:calc(50% - 22px);bottom:18px;z-index:' + Z + ';';
  const root = host.attachShadow({ mode: 'closed' });

  /* Playwright runs the static fixtures in the page world. In the real
     extension this handle lives in the isolated world, out of page reach. */
  try { window.__cloakToolbarRoot = root; } catch (_) {}

  const style = document.createElement('style');
  let fontCss = '';
  try {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
      const base = chrome.runtime.getURL('fonts/');
      fontCss = [600, 700, 800].map((w) =>
        '@font-face{font-family:"Plus Jakarta Sans";font-weight:' + w + ';font-display:swap;src:url("' + base + 'PlusJakartaSans-' + w + '-latin.woff2") format("woff2");}'
      ).join('');
    }
  } catch (_) {}
  style.textContent = fontCss + `
    :host{all:initial}
    *{box-sizing:border-box;font-family:"Plus Jakarta Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif}
    [hidden]{display:none!important}
    .dock{position:relative;color:#fff}
    .handle{height:24px;width:44px;display:grid;place-items:center;margin:auto;border:1px solid rgba(255,255,255,.22);border-radius:999px;background:#17181F;color:#fff;opacity:.78;cursor:pointer;box-shadow:0 3px 12px #0003}
    .handle:hover,.handle:focus-visible{opacity:1}
    .handle .fb-dot{display:block;width:7px;height:7px}
    .drawer{display:none;position:absolute;bottom:100%;left:50%;transform:translateX(-50%);padding-bottom:6px}
    .dock.open .drawer,.dock:hover .drawer{display:block}
    .dock.picking .drawer{display:none}
    .fb-btn:disabled{opacity:.45;cursor:not-allowed}
    .fb-close{background:transparent;border:none;color:#C9CCDA;border-radius:8px;cursor:pointer;font-size:19px;line-height:1;padding:5px}
    .fb-close:hover{background:#ffffff1a}
    .box-editor{position:fixed;z-index:2147483010;border:2px dashed #2fbf71;cursor:move;touch-action:none;pointer-events:auto}
    .box-actions{position:absolute;top:100%;left:0;display:flex;gap:5px;padding:5px;background:#17181f;border-radius:8px;color:white;cursor:default;white-space:nowrap}
    .box-actions button,.box-actions select{padding:4px;border:1px solid #ffffff38;border-radius:5px;background:#242630;color:white;font:600 11px system-ui;cursor:pointer}
    .box-resize{position:absolute;z-index:1;right:-8px;bottom:-8px;width:18px;height:18px;border:2px solid #fff;border-radius:5px;background:#2fbf71;cursor:nwse-resize;touch-action:none}
    .fb-btn:disabled{opacity:.42;cursor:default}
    .floatbar{display:flex;align-items:center;gap:4px;background:#17181F;color:#fff;border-radius:999px;padding:6px;box-shadow:0 18px 40px rgba(10,10,16,.38),0 0 0 1px rgba(255,255,255,.08) inset;cursor:grab;user-select:none;transition:opacity .3s,transform .3s;max-width:calc(100vw - 16px)}
    .floatbar:active{cursor:grabbing}
    .fb-status{display:flex;align-items:center;gap:7px;padding:0 8px 0 10px;font-size:12.5px;font-weight:800;white-space:nowrap;cursor:grab}
    .fb-dot{width:9px;height:9px;border-radius:50%;background:#2FBF71;box-shadow:0 0 0 3px rgba(47,191,113,.25);flex:none}
    .fb-dot.paused{background:#8A8FA3;box-shadow:none}
    .fb-dot.warn{background:#E5A13A;box-shadow:0 0 0 3px rgba(229,161,58,.2)}
    .fb-count{background:rgba(255,255,255,.14);font-size:10.5px;font-weight:800;padding:2px 8px;border-radius:999px}
    .fb-sep{width:1px;height:22px;background:rgba(255,255,255,.16);margin:0 3px;flex:none}
    .fb-btn{display:flex;flex-direction:column;align-items:center;gap:2px;background:transparent;border:none;color:#C9CCDA;font:inherit;font-size:9.5px;font-weight:700;padding:5px 7px;border-radius:13px;cursor:pointer;transition:all .15s;min-width:44px}
    .fb-btn svg{width:16px;height:16px}
    .fb-btn:hover{background:rgba(255,255,255,.1);color:#fff}
    .fb-btn.active{background:#2FBF71;color:#0B2417}
    .fb-btn.active:hover{background:#37CC7E}
    .fb-btn.revealing{background:#E5A13A;color:#241703}
    .fb-btn.confirm{background:#E5A13A;color:#241703}
    .floatbar.paused .fb-btn,.floatbar.busy .fb-btn{opacity:.45;pointer-events:none}
    .floatbar.paused .fb-btn.active,.floatbar.busy .fb-btn.active{opacity:1}
    .fb-switch-wrap{display:flex;align-items:center;padding:0 4px}
    .fsm-switch{width:44px;height:26px;border-radius:999px;border:none;background:#3A3E52;position:relative;cursor:pointer;flex:none}
    .fsm-switch::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;transition:left .2s}
    .fsm-switch[aria-checked="true"]{background:#2FBF71}
    .fsm-switch[aria-checked="true"]::after{left:21px}
    .fsm-switch:disabled{opacity:.45;cursor:not-allowed}
    .picking-banner{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:${Z};background:#17181F;color:#fff;border-radius:999px;padding:9px 18px;font-size:12.5px;font-weight:700;display:none;align-items:center;gap:9px;box-shadow:0 14px 34px rgba(0,0,0,.35);white-space:nowrap}
    .picking-banner.show{display:flex}
    .picking-banner svg{width:15px;height:15px;color:#2FBF71}
    .picking-banner .kbd{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.2);color:#fff;font-family:monospace;font-size:10px;padding:1px 6px;border-radius:6px}
    .fb-toast{position:fixed;left:50%;bottom:76px;transform:translateX(-50%) translateY(6px);z-index:${Z};background:#17181F;color:#fff;border-radius:999px;padding:8px 16px;font-size:12px;font-weight:700;display:flex;align-items:center;gap:8px;box-shadow:0 12px 28px rgba(0,0,0,.35);opacity:0;pointer-events:none;transition:opacity .18s,transform .18s;white-space:nowrap}
    .fb-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
    .fb-toast svg{width:14px;height:14px;color:#2FBF71}
    @media (max-width:760px){.fb-btn span{display:none}.fb-btn{min-width:38px;padding:7px 6px}}
  `;

  const wrap = document.createElement('div');
  wrap.innerHTML = `
    <div class="picking-banner" id="banner">${ICON.cursor}<span id="bannerText">Click anything to hide it</span> · press <span class="kbd">Esc</span> to cancel</div>
    <div class="box-editor" id="boxEditor" hidden><button type="button" class="box-resize" id="boxResize" aria-label="Resize box"></button><div class="box-actions" id="boxActions">
      <select id="editStyle" aria-label="Box style"><option value="">Site style</option><option>Redacted</option><option>Blur</option><option>Frosted</option></select>
      <button type="button" id="removeBox">Remove</button><button type="button" id="doneEdit">Done</button></div></div>
    <div class="fb-toast" id="toast">${ICON.check}<span id="toastText"></span></div>
    <div class="dock" id="dock">
      <button type="button" class="handle" id="handle" aria-label="HidePole tools" aria-expanded="false"><span class="fb-dot paused" id="handleDot"></span></button>
      <div class="drawer" id="drawer"><div class="floatbar" id="bar">
      <div class="fb-status" id="drag" title="Drag to move"><span class="fb-dot paused" id="dot"></span><span id="word">Checking</span><span class="fb-count" id="count">—</span></div>
      <div class="fb-sep"></div>
      <button class="fb-btn" id="pick" title="Hide an element on this page">${ICON.pick}<span>Pick</span></button>
      <button class="fb-btn" id="box" title="Draw a box to cover part of the page">${ICON.box}<span>Box</span></button>
      <button class="fb-btn" id="name" title="Hide matching text on this page">${ICON.name}<span>Text</span></button>
      <button class="fb-btn" id="reveal" title="Hold to peek">${ICON.reveal}<span>Reveal</span></button>
      <button class="fb-btn" id="clear" title="Remove masks applied to this page">${ICON.clear}<span>Clear</span></button>
      <div class="fb-sep"></div>
      <div class="fb-switch-wrap"><button class="fsm-switch" id="power" role="switch" aria-checked="false" aria-label="HidePole protection"></button></div>
      <button type="button" class="fb-close" id="undoMask" title="Undo the last mask change" aria-label="Undo mask change" disabled>↶</button>
      <button type="button" class="fb-close" id="closeTools" title="Hide page tools" aria-label="Hide page tools">×</button>
    </div></div></div>`;
  root.append(style, wrap);

  const dock = root.getElementById('dock');
  const handle = root.getElementById('handle');
  const handleDot = root.getElementById('handleDot');
  const bar = root.getElementById('bar');
  const undoButton = root.getElementById('undoMask');
  const editor = root.getElementById('boxEditor');
  const resize = root.getElementById('boxResize');
  const editStyle = root.getElementById('editStyle');
  const boxActions = root.getElementById('boxActions');
  const dot = root.getElementById('dot');
  const word = root.getElementById('word');
  const count = root.getElementById('count');
  const power = root.getElementById('power');
  const banner = root.getElementById('banner');
  const bannerText = root.getElementById('bannerText');
  const toastEl = root.getElementById('toast');
  const toastText = root.getElementById('toastText');
  const btn = {
    pick: root.getElementById('pick'),
    box: root.getElementById('box'),
    name: root.getElementById('name'),
    reveal: root.getElementById('reveal'),
    clear: root.getElementById('clear'),
  };

  /* Neutral until the engine verifies this tab. */
  bar.classList.add('paused');

  const realExtension = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id;
  const preview = !realExtension;
  const bus = realExtension ? window[BUS_KEY] : null;

  let paused = false;
  let connected = false;
  let status = null;
  let mode = null; /* null | 'pick' | 'box' | 'name' */
  let revealTimer = 0;
  let toastTimer = 0;
  let confirmTimer = 0;
  let revealHeld = false;
  let previewTimer = 0;
  let ringPrev = null;
  let prevCursor = null;
  let boxStart = null;
  let boxEl = null;
  let boxRect = null;
  let similarPreview = [];
  let edit = null;

  function setExpanded(open) {
    dock.classList.toggle('open', open);
    handle.setAttribute('aria-expanded', String(open));
  }

  handle.addEventListener('click', (e) => {
    if (e.isTrusted) setExpanded(!dock.classList.contains('open'));
  });
  dock.addEventListener('pointerenter', (e) => {
    if (e.isTrusted && !mode) handle.setAttribute('aria-expanded', 'true');
  });
  dock.addEventListener('pointerleave', () => {
    if (!dock.classList.contains('open')) handle.setAttribute('aria-expanded', 'false');
  });
  root.getElementById('closeTools').addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    endReveal();
    stopMode();
    setExpanded(false);
    if (preview) host.remove();
    else send({ cmd: 'hide-tools' });
  });

  function toast(msg, ms) {
    toastText.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms || 2200);
  }

  function setDisconnected() {
    connected = false;
    paused = true;
    status = null;
    power.setAttribute('aria-checked', 'false');
    power.disabled = true;
    bar.classList.add('paused');
    bar.classList.remove('busy', 'warn');
    dot.classList.add('paused');
    dot.classList.remove('warn');
    word.textContent = 'Not connected';
    count.textContent = '—';
    stopMode();
  }

  function applyStatus(s) {
    if (!s || !s.engine) { setDisconnected(); return; }
    connected = true;
    status = s;
    paused = !s.protected;
    const busy = !!(s.pending || !s.ready);
    const visible = !paused && !s.covered && s.toolbarVisible;
    undoButton.disabled = !s.canUndo || !!s.error;
    if (visible && !host.isConnected) document.documentElement.appendChild(host);
    if (!visible && host.isConnected) {
      endReveal();
      stopMode();
      setExpanded(false);
      host.remove();
    }
    const warn = !paused && (busy || s.revealing || s.unmatched > 0 || s.saveError || !!s.error || s.visualOnly || (!!s.count && s.style !== 'Redacted'));
    const idle = !paused && !busy && !warn && !s.count;
    power.disabled = !!s.error;
    Object.values(btn).forEach((button) => { button.disabled = paused || busy || !!s.error; });
    power.setAttribute('aria-checked', String(!paused));
    bar.classList.toggle('paused', paused);
    bar.classList.toggle('busy', busy);
    bar.classList.toggle('warn', warn);
    dot.classList.toggle('paused', paused || idle);
    dot.classList.toggle('warn', warn);
    handleDot.className = dot.className;
    count.textContent = String(typeof s.count === 'number' ? s.count : 0);

    if (s.error) word.textContent = 'Needs reload';
    else if (busy) word.textContent = 'Checking';
    else if (paused) word.textContent = 'Paused';
    else if (!s.count) word.textContent = 'Ready';
    else if (s.unmatched > 0) word.textContent = 'Check masks';
    else if (s.revealing) word.textContent = 'Revealing';
    else if (s.saveError) word.textContent = 'Not saved';
    else if (s.visualOnly || s.style !== 'Redacted') word.textContent = 'Visual mask';
    else word.textContent = 'Protected';

    if (paused && mode) stopMode();
    if (!s.revealing && revealHeld) {
      revealHeld = false;
      btn.reveal.classList.remove('revealing');
      clearTimeout(revealTimer);
    }
  }

  function send(cmd) {
    if (!bus) return false;
    bus.emit('cmd', cmd);
    return true;
  }

  function genericMessage(kind) {
    if (kind === 'name') return 'Text hidden';
    if (kind === 'region') return 'Area covered';
    if (kind === 'column') return 'Column hidden';
    if (kind === 'account') return 'Account name hidden';
    return 'Element hidden';
  }

  function previewInit() {
    clearTimeout(previewTimer);
    try {
      const raw = localStorage.getItem('cloak_state_v1');
      if (!raw) {
        count.textContent = '3';
        word.textContent = 'Protected';
        paused = false;
        power.setAttribute('aria-checked', 'true');
        power.disabled = false;
        bar.classList.remove('paused');
        dot.classList.remove('paused');
        return;
      }
      const s = JSON.parse(raw);
      const n = s && Array.isArray(s.masks) ? s.masks.filter((m) => m.on !== false).length : 0;
      paused = !s || s.protected === false;
      connected = true;
      power.disabled = false;
      power.setAttribute('aria-checked', String(!paused));
      bar.classList.toggle('paused', paused);
      dot.classList.toggle('paused', paused);
      count.textContent = String(n);
      word.textContent = paused ? 'Paused' : (n ? 'Protected' : 'Ready');
    } catch (_) {}
  }

  function previewToggle() {
    paused = !paused;
    power.setAttribute('aria-checked', String(!paused));
    bar.classList.toggle('paused', paused);
    dot.classList.toggle('paused', paused);
    word.textContent = paused ? 'Paused' : 'Protected';
    if (paused) stopMode();
  }

  if (preview) {
    document.documentElement.appendChild(host);
    previewInit();
    window.addEventListener('storage', previewInit);
  } else if (bus) {
    bus.on('status', (s) => {
      window.__lastStatus = s;
      applyStatus(s);
    });
    bus.on('tool-mode', startMode);
    bus.on('box-edit', startBoxEdit);
    bus.on('cancel-tools', stopMode);
    bus.on('mask-added', (d) => toast(genericMessage(d && d.kind)));
    bus.on('mask-error', (d) => toast((d && d.message) || 'Could not add that mask'));

  } else {
    setDisconnected();
  }

  undoButton.addEventListener('click', (event) => {
    if (!event.isTrusted || undoButton.disabled) return;
    send({ cmd: 'undo' });
    toast('Undid last mask change');
  });

  power.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    if (preview) { previewToggle(); return; }
    if (!connected) { toast('Reload this page so HidePole can connect.'); return; }
    if (status && status.error) { toast('Reload this page to reconnect HidePole.'); return; }
    send({ cmd: 'set-protected', value: paused });
  });

  /* ------------------------------------------------------------ hovering */

  function clearRing() {
    if (!ringPrev) return;
    try {
      ringPrev.el.style.outline = ringPrev.outline;
      ringPrev.el.style.outlineOffset = ringPrev.offset;
    } catch (_) {}
    ringPrev = null;
  }

  function setRing(el) {
    if (ringPrev && ringPrev.el === el) return;
    clearRing();
    ringPrev = { el: el, outline: el.style.outline, offset: el.style.outlineOffset };
    try {
      el.style.outline = '2px solid #2FBF71';
      el.style.outlineOffset = '-2px';
    } catch (_) {}
  }

  function textAtPoint(x, y) {
    let node = null;
    let offset = 0;
    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(x, y);
      if (r) { node = r.startContainer; offset = r.startOffset; }
    } else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) { node = p.offsetNode; offset = p.offset; }
    }
    if (!node || node.nodeType !== 3) return '';
    const text = node.textContent || '';
    const isWord = (c) => /[A-Za-zÀ-ÖØ-öø-ÿ0-9'’&.\-]/.test(c);
    let a = offset;
    let b = offset;
    while (a > 0 && isWord(text[a - 1])) a--;
    while (b < text.length && isWord(text[b])) b++;

    /* Grow across neighbouring capitalised words so "Sharma Textiles" is
       captured as one name, but stop before ordinary lowercase words. */
    const isCap = (c) => /[A-ZÀ-ÖØ-Þ0-9]/.test(c);
    function growLeft() {
      let e = a;
      while (e > 0 && text[e - 1] === ' ') e--;
      if (e === a || e === 0) return false;
      let s = e;
      while (s > 0 && isWord(text[s - 1])) s--;
      if (s === e || !isCap(text[s])) return false;
      if (b - s > 60) return false;
      a = s;
      return true;
    }
    function growRight() {
      let s = b;
      while (s < text.length && text[s] === ' ') s++;
      if (s === b || s >= text.length) return false;
      let e = s;
      while (e < text.length && isWord(text[e])) e++;
      if (e === s || !isCap(text[s])) return false;
      if (e - a > 60) return false;
      b = e;
      return true;
    }
    let guard = 3;
    while (guard-- > 0 && growLeft()) { /* keep growing */ }
    guard = 3;
    while (guard-- > 0 && growRight()) { /* keep growing */ }

    const out = text.slice(a, b).replace(/\s+/g, ' ').trim();
    return out.length >= 2 && out.length <= 60 ? out : '';
  }

  /* -------------------------------------------------------------- modes */

  function startMode(next) {
    if (!preview) {
      if (!connected) { toast('Reload this page so HidePole can connect.'); return; }
      if (status && status.error) { toast('Reload this page to reconnect HidePole.'); return; }
      if (status && status.pending) { toast('HidePole is still checking this page.'); return; }
      if (paused) { toast('Turn protection on first'); return; }
    }
    if (mode === next) { stopMode(); return; }
    stopMode();
    mode = next;
    dock.classList.add('picking');
    setExpanded(false);
    Object.keys(btn).forEach((k) => btn[k].classList.remove('active'));
    if (btn[next]) btn[next].classList.add('active');
    banner.classList.add('show');
    bannerText.textContent = next === 'box'
      ? 'Drag over anything to cover it'
      : next === 'name'
        ? 'Click text to hide matching words on this page'
        : next === 'column' ? 'Click the column header'
          : next === 'similar' ? 'Hover to preview similar items, then click to hide them'
            : 'Click anything to hide it';
    prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = 'crosshair';
  }

  function stopMode() {
    mode = null;
    dock.classList.remove('picking');
    banner.classList.remove('show');
    Object.keys(btn).forEach((k) => btn[k].classList.remove('active'));
    if (prevCursor !== null) {
      document.documentElement.style.cursor = prevCursor;
      prevCursor = null;
    }
    clearRing();
    clearSimilar();
    cleanupBoxDrag();
    edit = null;
    editor.hidden = true;
  }

  ['pick', 'box', 'name'].forEach((tool) => {
    btn[tool].addEventListener('click', (e) => { if (e.isTrusted) startMode(tool); });
  });

  /* -------------------------------------------------------------- reveal */

  function startReveal() {
    if (preview) { toast('Reveal works after installation'); return; }
    if (!connected || paused || revealHeld) return;
    if (status && (status.pending || status.error)) return;
    revealHeld = true;
    btn.reveal.classList.add('revealing');
    send({ cmd: 'reveal', on: true });
    toast('Revealing — release to hide', 1200);
    clearTimeout(revealTimer);
    revealTimer = setTimeout(endReveal, 2000);
  }

  function endReveal() {
    if (!revealHeld) return;
    revealHeld = false;
    btn.reveal.classList.remove('revealing');
    clearTimeout(revealTimer);
    if (!preview) send({ cmd: 'reveal', on: false });
  }

  btn.reveal.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || e.button !== 0) return;
    e.preventDefault();
    try { btn.reveal.setPointerCapture(e.pointerId); } catch (_) {}
    startReveal();
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((type) => {
    btn.reveal.addEventListener(type, (e) => { if (e.isTrusted) endReveal(); });
  });
  btn.reveal.addEventListener('blur', endReveal);
  btn.reveal.addEventListener('keydown', (e) => {
    if (e.isTrusted && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); startReveal(); }
  });
  btn.reveal.addEventListener('keyup', (e) => {
    if (e.isTrusted && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); endReveal(); }
  });
  window.addEventListener('blur', endReveal);
  document.addEventListener('visibilitychange', () => { if (document.hidden) endReveal(); });

  /* clear with a confirmation tap */
  btn.clear.addEventListener('click', () => {
    if (preview) { toast('Clear works after installation'); return; }
    if (!connected || paused) return;
    if (!btn.clear.classList.contains('confirm')) {
      btn.clear.classList.add('confirm');
      toast('Tap Clear again to remove masks used on this page');
      clearTimeout(confirmTimer);
      confirmTimer = setTimeout(() => btn.clear.classList.remove('confirm'), 2600);
      return;
    }
    btn.clear.classList.remove('confirm');
    send({ cmd: 'clear' });
    toast('Masks removed · Undo available');
  });

  /* ------------------------------------------------------------ click pick */

  document.addEventListener('mousemove', (e) => {
    if (!e.isTrusted) return;
    if (!['pick', 'name', 'column', 'similar'].includes(mode)) return;
    const t = e.target;
    if (!t || t === host || t === document.documentElement || t === document.body) return;
    if (mode === 'similar') {
      clearSimilar();
      bus?.emit('similar-preview', { el: t, reply: (elements) => { similarPreview = elements; } });
      similarPreview.forEach((el) => el.setAttribute('data-cloak-preview', ''));
    } else setRing(t);
  }, true);

  window.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    if (!['pick', 'name', 'column', 'similar'].includes(mode)) return;
    if (e.target === host || host.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const t = e.target;
    if (!t || t.nodeType !== 1) return;
    const word = mode === 'name' ? textAtPoint(e.clientX, e.clientY) : '';
    clearRing();
    if (preview) {
      stopMode();
      toast('Preview only — install HidePole to save this mask');
      return;
    }
    const intent = mode;
    stopMode();
    if (intent === 'name' && !word) {
      toast('No text under the pointer. Try Pick, or enter the phrase in HidePole.');
      return;
    }
    const target = intent === 'pick' ? t.closest('a, button, [role="button"]') || t : t;
    send({ cmd: 'pick', el: target, intent, word });
  }, true);

  function clearSimilar() {
    similarPreview.forEach((el) => el.removeAttribute('data-cloak-preview'));
    similarPreview = [];
  }

  /* --------------------------------------------------------------- boxes */

  function pagePoint(e) {
    return { x: e.clientX + window.scrollX, y: e.clientY + window.scrollY };
  }

  function updateBoxPreview(e) {
    if (!boxStart || !boxEl) return;
    const a = boxStart;
    const b = pagePoint(e);
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x);
    const h = Math.abs(b.y - a.y);
    boxRect = { x: x, y: y, w: w, h: h };
    boxEl.style.cssText = 'position:absolute;z-index:' + (Z - 1) + ';pointer-events:none;' +
      'left:' + x + 'px;top:' + y + 'px;width:' + w + 'px;height:' + h + 'px;' +
      'background:rgba(47,191,113,.18);border:1.5px solid #2FBF71;border-radius:6px;';
  }

  function cleanupBoxDrag() {
    boxStart = null;
    boxRect = null;
    if (boxEl) { try { boxEl.remove(); } catch (_) {} }
    boxEl = null;
  }

  function onBoxDown(e) {
    if (!e.isTrusted || e.button !== 0 || !e.isPrimary || mode !== 'box') return;
    if (e.target === host || host.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    const a = pagePoint(e);
    boxStart = a;
    boxEl = document.createElement('div');
    boxEl.className = '__cloak_boxsel';
    document.body.appendChild(boxEl);
    updateBoxPreview(e);
  }
  function onBoxMove(e) {
    if (!e.isTrusted || !boxStart) return;
    e.preventDefault();
    updateBoxPreview(e);
  }
  function onBoxUp(e) {
    if (!e.isTrusted || !boxStart) return;
    e.preventDefault();
    e.stopPropagation();
    updateBoxPreview(e);
    const rect = boxRect;
    cleanupBoxDrag();
    if (rect && rect.w >= 12 && rect.h >= 12) {
      if (preview) toast('Preview only — install HidePole to save this mask');
      else send({
        cmd: 'region',
        rect: rect,
        docW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
        docH: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight),
      });
    } else {
      toast('Drag a bigger box to cover something');
    }
    stopMode();
  }

  function startBoxEdit({ id, box, style }) {
    stopMode();
    box.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    mode = 'edit';
    dock.classList.add('picking');
    banner.classList.add('show');
    bannerText.textContent = 'Drag the box to move it, or drag its corner to resize';
    edit = { id, box, drag: null };
    editStyle.value = style || '';
    editor.hidden = false;
    syncEditor();
  }

  function syncEditor() {
    if (!edit || edit.drag) return;
    const box = edit.box.isConnected ? edit.box :
      document.querySelector('.cloak-box[data-cloak-id="' + CSS.escape(edit.id) + '"]');
    if (!box) { stopMode(); return; }
    edit.box = box;
    placeEditor(box.getBoundingClientRect());
  }

  function placeEditor(rect) {
    editor.style.left = rect.x + 'px';
    editor.style.top = rect.y + 'px';
    editor.style.width = rect.width + 'px';
    editor.style.height = rect.height + 'px';
    boxActions.style.top = rect.y + rect.height + 44 <= innerHeight ? '100%' : 'auto';
    boxActions.style.bottom = boxActions.style.top === 'auto' ? '100%' : 'auto';
  }

  editor.addEventListener('pointerdown', (e) => {
    if (!e.isTrusted || !e.isPrimary || e.button !== 0 || !edit || boxActions.contains(e.target)) return;
    e.preventDefault();
    const box = editor.getBoundingClientRect();
    edit.drag = { x: e.clientX, y: e.clientY, box, size: e.target === resize, rect: box };
    editor.setPointerCapture(e.pointerId);
  });

  function moveEditor(e) {
    if (!e.isTrusted || !edit?.drag) return;
    const { x, y, box, size } = edit.drag;
    const dx = e.clientX - x;
    const dy = e.clientY - y;
    edit.drag.rect = size
      ? { x: box.x, y: box.y, width: Math.max(12, box.width + dx), height: Math.max(12, box.height + dy) }
      : { x: Math.max(-scrollX, box.x + dx), y: Math.max(-scrollY, box.y + dy), width: box.width, height: box.height };
    placeEditor(edit.drag.rect);
  }

  editStyle.addEventListener('change', (event) => {
    if (!event.isTrusted || !edit) return;
    send({ cmd: 'edit-box', id: edit.id, style: editStyle.value });
    syncEditor();
  });
  root.getElementById('removeBox').addEventListener('click', (event) => {
    if (!event.isTrusted || !edit) return;
    const { id } = edit;
    stopMode();
    send({ cmd: 'remove-box', id });
    toast('Box removed · Undo available');
  });
  root.getElementById('doneEdit').addEventListener('click', (event) => {
    if (event.isTrusted) stopMode();
  });

  editor.addEventListener('pointermove', moveEditor);
  editor.addEventListener('pointerup', (e) => {
    if (!e.isTrusted || !edit?.drag) return;
    moveEditor(e);
    const { id, drag } = edit;
    const changed = e.clientX !== drag.x || e.clientY !== drag.y;
    edit.drag = null;
    if (changed) {
      const { x, y, width, height } = drag.rect;
      send({
        cmd: 'edit-box', id, rect: { x: x + scrollX, y: y + scrollY, w: width, h: height },
        docW: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth, innerWidth),
        docH: Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, innerHeight),
      });
    }
    syncEditor();
  });
  ['pointercancel', 'lostpointercapture'].forEach((type) => editor.addEventListener(type, () => {
    if (edit?.drag) { edit.drag = null; syncEditor(); }
  }));
  window.addEventListener('scroll', syncEditor, true);
  window.addEventListener('resize', syncEditor);

  window.addEventListener('pointerdown', onBoxDown, true);
  window.addEventListener('pointermove', onBoxMove, true);
  window.addEventListener('pointerup', onBoxUp, true);
  window.addEventListener('pointercancel', () => { if (boxStart) stopMode(); }, true);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !e.isTrusted) return;
    if (mode) { e.preventDefault(); stopMode(); }
    setExpanded(false);
  }, true);

  /* drag by status area */
  (function drag() {
    const grip = root.getElementById('drag');
    let dragging = false;
    let sx = 0, sy = 0, ox = 0, oy = 0;
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      dragging = true;
      const r = host.getBoundingClientRect();
      host.style.left = r.left + 'px';
      host.style.top = r.top + 'px';
      host.style.bottom = 'auto';
      sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top;
      try { grip.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });
    grip.addEventListener('pointermove', (e) => {
      if (!e.isTrusted || !dragging) return;
      const drawerWidth = root.getElementById('drawer').offsetWidth || host.offsetWidth;
      const edge = Math.max(6, (drawerWidth - host.offsetWidth) / 2 + 6);
      const nx = Math.max(edge, Math.min(ox + (e.clientX - sx), window.innerWidth - host.offsetWidth - edge));
      const drawerHeight = root.getElementById('drawer').offsetHeight;
      const ny = Math.min(Math.max(oy + (e.clientY - sy), drawerHeight + 6), window.innerHeight - host.offsetHeight - 6);
      host.style.left = nx + 'px';
      host.style.top = ny + 'px';
    });
    grip.addEventListener('pointerup', (e) => {
      dragging = false;
      try { grip.releasePointerCapture(e.pointerId); } catch (_) {}
      });
  })();
  if (bus) {
    bus.emit('toolbar-ready');
    if (bus.lastStatus) applyStatus(bus.lastStatus);
    else setDisconnected();
  }
})();
