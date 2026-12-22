// appinfo.js: what every app shares about its own release: the "new version ready" notice, the build label, and the
// About dialog with the change log. One file with no dependencies; it draws in a shadow root, so neither the app's
// styles nor its input handlers meet it.
//
// The master copy is ~/git/appinfo/appinfo.js; apps hold identical copies (sync.mjs there). Do not edit a copy.
//
// The build stamps the three placeholders below (release.mjs: a text replace for sites of plain modules, a Vite
// plugin for bundled ones). Left as they are, they mark a local development build, which checks for nothing.
//
//   import { initAppInfo } from './appinfo.js?v=81d4137.12222058';
//   const info = initAppInfo({ name: 'CAPUT', tag: 'br' });   // a small version tag in a corner opens About
//   info.bind(element);                                        // or: any element of the app opens About
//   info.openAbout();
//
// A new version is noticed by comparing the stamp with version.json next to the page (on start, when the page comes
// back to the front, and every few minutes). The notice only offers; the page is reloaded when the person taps it.

const STAMP = { version: '81d4137.12222058', builtAt: '2026-12-22T20:58:55.396Z', dirty: '0' };

const CHECK_EVERY = 5 * 60 * 1000;
const GROUPS = ['features', 'changes', 'improvements', 'fixes'];
// (not fetched again before a reload: big, and they rarely change)
const HEAVY = /\.(mp3|ogg|m4a|wav|flac|mp4|webm|mov)$/i;

const STRINGS = {
  en: {
    about: 'About', build: 'Build', dev: 'Local development build', uncommitted: 'with uncommitted changes',
    notice: 'New version ready – tap to update', dismiss: 'Dismiss', updating: 'Updating…', close: 'Close',
    changelog: 'Change log', loading: 'Loading…', none: 'No change log yet.', failed: 'The change log could not be loaded.',
    check: 'Check for updates', checking: 'Checking…', latest: 'This is the latest version.', ready: 'A new version is ready.',
    update: 'Update now', offline: 'Could not check. Is there a connection?', inUpdate: 'in the update',
    features: 'New features', changes: 'Changes', improvements: 'Improvements', fixes: 'Bug fixes',
  },
  tr: {
    about: 'Hakkında', build: 'Derleme', dev: 'Yerel geliştirme derlemesi', uncommitted: 'kaydedilmemiş değişikliklerle',
    notice: 'Yeni sürüm hazır – güncellemek için dokun', dismiss: 'Kapat', updating: 'Güncelleniyor…', close: 'Kapat',
    changelog: 'Değişiklikler', loading: 'Yükleniyor…', none: 'Henüz değişiklik kaydı yok.', failed: 'Değişiklik kaydı yüklenemedi.',
    check: 'Güncellemeleri denetle', checking: 'Denetleniyor…', latest: 'Bu en son sürüm.', ready: 'Yeni bir sürüm hazır.',
    update: 'Şimdi güncelle', offline: 'Denetlenemedi. Bağlantı var mı?', inUpdate: 'güncellemede',
    features: 'Yeni özellikler', changes: 'Değişiklikler', improvements: 'İyileştirmeler', fixes: 'Hata düzeltmeleri',
  },
};

const isDev = (v) => !v || v.startsWith('__') || v === 'dev';

/** This build, for people: "Build 34e1d22 · 30 Oct, 10:44" (in their time), or that it is a local build. */
export function buildText(stamp = STAMP, L = STRINGS.en) {
  if (isDev(stamp.version)) return L.dev;
  const at = new Date(stamp.builtAt);
  const when = Number.isNaN(at.getTime()) ? '' : ` · ${at.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
  return `${L.build} ${stamp.version.split(/[.-]/)[0]}${when}${stamp.dirty === '1' || stamp.dirty === true ? ` · ${L.uncommitted}` : ''}`;
}

const CSS = `
:host { all: initial; position: fixed; inset: 0; z-index: 2147483000; pointer-events: none; display: block;
  --bg: var(--appinfo-bg, #16181d); --fg: var(--appinfo-fg, #e9ebf1); --muted: var(--appinfo-muted, #9aa1ae);
  --line: var(--appinfo-line, #ffffff1f); --accent: var(--appinfo-accent, #ffcf3f); --accent-fg: var(--appinfo-accent-fg, #1b1407);
  font: 14px/1.45 var(--appinfo-font, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif); color: var(--fg); }
:host(.light) { --bg: var(--appinfo-bg, #fbfbf9); --fg: var(--appinfo-fg, #1c1d21); --muted: var(--appinfo-muted, #646a76);
  --line: var(--appinfo-line, #0000001f); --accent: var(--appinfo-accent, #1f5fd0); --accent-fg: var(--appinfo-accent-fg, #fff); }
* { box-sizing: border-box; }
button { font: inherit; color: inherit; cursor: pointer; border: 0; background: none; padding: 0; margin: 0; -webkit-tap-highlight-color: transparent; }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
[hidden] { display: none !important; }
.tag { position: absolute; pointer-events: auto; padding: 3px 7px; border-radius: 6px; font-size: 11px; line-height: 1.3; color: var(--fg);
  background: color-mix(in srgb, var(--bg) 55%, transparent); opacity: .55; white-space: nowrap; }
.tag:hover, .tag:focus-visible { opacity: 1; }
.tag.bl { left: calc(6px + env(safe-area-inset-left, 0px)); bottom: calc(6px + env(safe-area-inset-bottom, 0px)); }
.tag.br { right: calc(6px + env(safe-area-inset-right, 0px)); bottom: calc(6px + env(safe-area-inset-bottom, 0px)); }
.tag.tl { left: calc(6px + env(safe-area-inset-left, 0px)); top: calc(6px + env(safe-area-inset-top, 0px)); }
.tag.tr { right: calc(6px + env(safe-area-inset-right, 0px)); top: calc(6px + env(safe-area-inset-top, 0px)); }
.notice { position: absolute; left: 50%; transform: translateX(-50%); max-width: calc(100% - 24px); pointer-events: auto; display: flex; align-items: stretch;
  background: var(--accent); color: var(--accent-fg); border-radius: 999px; box-shadow: 0 4px 18px #0006; font-weight: 600; overflow: hidden; }
.notice.bottom { bottom: calc(14px + env(safe-area-inset-bottom, 0px)); }
.notice.top { top: calc(14px + env(safe-area-inset-top, 0px)); }
.notice .go { padding: 9px 6px 9px 16px; text-align: left; }
.notice .x { padding: 0 14px 0 8px; font-size: 18px; line-height: 1; opacity: .7; }
.notice .x:hover { opacity: 1; }
.notice button:disabled { cursor: default; opacity: .7; }
.back { position: absolute; inset: 0; pointer-events: auto; background: #0009; display: flex; align-items: center; justify-content: center; padding: 16px; }
.dialog { width: min(520px, 100%); max-height: min(640px, 100%); display: flex; flex-direction: column; background: var(--bg); color: var(--fg);
  border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 18px 60px #000a; overflow: hidden; }
.head { display: flex; align-items: center; gap: 12px; padding: 14px 16px 10px 18px; }
.head h2 { flex: 1; margin: 0; font-size: 17px; font-weight: 650; }
.head .x { width: 30px; height: 30px; border-radius: 8px; font-size: 20px; line-height: 1; color: var(--muted); }
.head .x:hover { color: var(--fg); background: var(--line); }
.body { overflow: auto; padding: 0 18px 18px; overscroll-behavior: contain; -webkit-overflow-scrolling: touch; }
.build { margin: 0 0 8px; color: var(--muted); font-variant-numeric: tabular-nums; user-select: text; -webkit-user-select: text; }
.text { margin: 0 0 10px; white-space: pre-line; }
.text a, .links a { color: var(--accent); }
.links { margin: 0 0 10px; display: flex; flex-wrap: wrap; gap: 4px 14px; }
.upd { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 4px 0 6px; min-height: 30px; }
.upd span { color: var(--muted); }
.btn { padding: 5px 12px; border-radius: 8px; border: 1px solid var(--line); }
.btn:hover { background: var(--line); }
.btn.primary { background: var(--accent); color: var(--accent-fg); border-color: transparent; font-weight: 600; }
.btn:disabled { opacity: .6; cursor: default; }
h3 { margin: 14px 0 2px; padding-top: 12px; border-top: 1px solid var(--line); font-size: 13px; font-weight: 650; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
.entry h4 { margin: 14px 0 2px; font-size: 14px; font-weight: 650; }
.entry h4 i { font-style: normal; font-weight: 600; font-size: 11px; margin-left: 8px; padding: 1px 7px; border-radius: 999px; background: var(--accent); color: var(--accent-fg); vertical-align: 1px; }
.entry h5 { margin: 8px 0 0; font-size: 12px; font-weight: 600; color: var(--muted); }
.entry ul { margin: 2px 0 0; padding-left: 18px; }
.entry li { margin: 2px 0; }
.note { color: var(--muted); margin: 10px 0 0; }
`;

const el = (tag, props, ...kids) => {
  const e = document.createElement(tag);
  if (props) for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k in e) e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.filter((k) => k != null));
  return e;
};

/**
 * Sets up the update notice and the About dialog. Every option is optional:
 *  name          the app's name, in the About title
 *  about         a paragraph for About: text, or a DOM node
 *  links         [{ label, href }] shown in About
 *  tag           'bl' | 'br' | 'tl' | 'tr': a small version tag in that corner, which opens About
 *  updates       false: the app has its own update notice; this file then only shows About
 *  notice        'bottom' (default) | 'top': where the notice sits
 *  busy          () => boolean: while true (a match is on, a recording runs) the notice waits
 *  beforeReload  called when the person taps the update; return false (or a promise of it) to stay
 *  onUpdate      called once with the new version when one is found
 *  base          where version.json and changelog.json are (default: next to the page)
 *  version, builtAt, dirty   for an app that stamps its own build: its values instead of this file's stamp
 *  lang          'en' | 'tr' (default: the page's lang)
 *  strings       replacements for the texts (see STRINGS)
 *  theme         'dark' (default) | 'light' | 'auto' (as the page says: data-theme on <html>, else its color-scheme)
 */
export function initAppInfo(opts = {}) {
  const stamp = { version: opts.version ?? STAMP.version, builtAt: opts.builtAt ?? STAMP.builtAt, dirty: opts.dirty ?? STAMP.dirty };
  const dev = isDev(stamp.version);
  // No page (the app's code loaded by a test, or on a server): nothing to draw on and nothing to check. The same
  // object, with nothing behind it, so the code that uses it needs no guard.
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return { version: stamp.version, dev, label: buildText(stamp), updateReady: false, openAbout() {}, closeAbout() {}, check: async () => false, apply: async () => {}, bind() {} };
  }
  const lang = opts.lang || ((document.documentElement.lang || '').toLowerCase().startsWith('tr') ? 'tr' : 'en');
  const L = { ...STRINGS.en, ...(STRINGS[lang] || {}), ...(opts.strings || {}) };
  const base = new URL(opts.base ?? '.', document.baseURI);
  const updates = opts.updates !== false && !dev;
  let latest = null; // version.json of the newer release, once seen
  let dismissed = '';

  const host = el('div', { 'data-appinfo': '' });
  const applyTheme = () => {
    let light = opts.theme === 'light';
    if (opts.theme === 'auto') {
      // what the page says of itself: a data-theme on <html>, else its color-scheme
      const named = (document.documentElement.dataset.theme || '').toLowerCase();
      if (named === 'light' || named === 'dark') light = named === 'light';
      else { try { light = !/dark/.test(getComputedStyle(document.documentElement).colorScheme || ''); } catch { /* no styles */ } }
    }
    host.classList.toggle('light', light);
  };
  applyTheme();
  const root = host.attachShadow({ mode: 'open' });
  root.append(el('style', { textContent: CSS }));
  // what happens in here is not the app's business: its global handlers (keys, drags, wheel) do not see it
  for (const type of ['pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'contextmenu',
    'touchstart', 'touchmove', 'touchend', 'touchcancel', 'wheel', 'keydown', 'keyup', 'keypress']) {
    host.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  }
  // Where it can be seen and used: an app that puts one element full screen hides everything outside it, and a
  // modal <dialog> makes everything outside it dead; so inside the open dialog, else the full-screen element, else the page.
  const mount = () => {
    let to = document.fullscreenElement || document.webkitFullscreenElement || document.body;
    try { const open = [...document.querySelectorAll('dialog[open]:modal')]; if (open.length) to = open[open.length - 1]; } catch { /* no :modal here */ }
    if (host.parentNode !== to) to.append(host);
  };
  mount();
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(type, mount);
  // (a dialog that closes takes what is in it along: back out. 'close' does not bubble, hence the capture)
  document.addEventListener('close', () => setTimeout(mount, 0), true);

  const api = {
    version: stamp.version,
    dev,
    /** "Build 34e1d22 · 30 Oct, 10:44" */
    label: buildText(stamp, L),
    updateReady: false,
    openAbout, closeAbout, check, apply,
    /** makes an element of the app open About (and, with label, show the build in it) */
    bind(element, { label = false } = {}) {
      if (!element) return;
      if (label) element.textContent = api.label;
      element.style.cursor = 'pointer';
      if (!element.matches('button, a, [role="button"]')) { element.setAttribute('role', 'button'); element.tabIndex = 0; element.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openAbout(); } }); }
      element.addEventListener('click', (e) => { e.preventDefault(); openAbout(); });
    },
  };

  // ---------------------------------------------------------------- the corner tag
  if (opts.tag) {
    const pos = ['bl', 'br', 'tl', 'tr'].includes(opts.tag) ? opts.tag : 'br';
    root.append(el('button', { class: `tag ${pos}`, type: 'button', title: `${L.about}${opts.name ? ` ${opts.name}` : ''}`, textContent: dev ? 'dev' : `v${stamp.version.split(/[.-]/)[0]}`, onclick: () => openAbout() }));
  }

  // ---------------------------------------------------------------- the notice
  const go = el('button', { class: 'go', type: 'button', textContent: L.notice, onclick: () => apply() });
  const notice = el('div', { class: `notice ${opts.notice === 'top' ? 'top' : 'bottom'}`, hidden: true, role: 'status' }, go,
    el('button', { class: 'x', type: 'button', title: L.dismiss, 'aria-label': L.dismiss, textContent: '×', onclick: () => { dismissed = latest ? latest.version : ''; showNotice(); } }));
  root.append(notice);
  const busy = () => { try { return !!(opts.busy && opts.busy()); } catch { return false; } };
  let waiting = 0;
  function showNotice() {
    const due = !!(updates && api.updateReady && latest && dismissed !== latest.version);
    if (due) { applyTheme(); mount(); }
    notice.hidden = !due || busy();
    // (held back while the app is busy: looked at again until it is not)
    if (due && opts.busy && !waiting) waiting = setInterval(showNotice, 3000);
    if (!due && waiting) { clearInterval(waiting); waiting = 0; }
  }

  // ---------------------------------------------------------------- updates
  async function check() {
    if (!updates) return false;
    try {
      const res = await fetch(new URL(`version.json?t=${Date.now()}`, base), { cache: 'no-store' });
      if (!res.ok) return api.updateReady;
      const info = await res.json();
      if (!info || typeof info.version !== 'string' || !info.version || info.version === stamp.version) return api.updateReady;
      const first = !latest || latest.version !== info.version;
      latest = info;
      api.updateReady = true;
      if (first) {
        try { const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(); if (reg) reg.update().catch(() => {}); } catch { /* no worker */ }
        if (opts.onUpdate) try { opts.onUpdate(info.version); } catch { /* the app's own */ }
      }
      showNotice();
      refreshAbout();
      return true;
    } catch { return api.updateReady; /* offline: again later */ }
  }

  // The reload has to land on the new release. The host keeps files for minutes, so every file of the release that
  // has a fixed name is fetched again past the browser's cache first; a second try for the same version also puts
  // the version in the address, which no cache has seen.
  async function apply() {
    if (!latest) { if (!(await check())) return; }
    if (opts.beforeReload) { try { if ((await opts.beforeReload()) === false) return; } catch { /* the app's own */ } }
    go.disabled = true; go.textContent = L.updating;
    const page = new URL(location.href); page.hash = '';
    const urls = new Set([base.href, new URL('index.html', base).href, page.href]);
    for (const f of Array.isArray(latest.files) ? latest.files : []) if (typeof f === 'string' && !HEAVY.test(f)) urls.add(new URL(f, base).href);
    const queue = [...urls];
    const worker = async () => { for (let u = queue.pop(); u; u = queue.pop()) await fetch(u, { cache: 'reload' }).catch(() => {}); };
    const fetched = Promise.all(Array.from({ length: 6 }, worker));
    // A service worker: it is checked now, and one that would wait for every page to close (leaving this page on
    // the old release after the reload) is asked to take over: such a worker listens for { type: 'SKIP_WAITING' }.
    const swUpdated = (async () => {
      try {
        const sw = navigator.serviceWorker, reg = sw && await sw.getRegistration();
        if (!reg) return;
        await reg.update();
        const next = reg.installing || reg.waiting;
        if (!next) return;
        if (next.state === 'installing') await new Promise((r) => next.addEventListener('statechange', () => { if (next.state !== 'installing') r(); }));
        if (!reg.waiting) return;
        const taken = new Promise((r) => { sw.addEventListener('controllerchange', r, { once: true }); setTimeout(r, 4000); });
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        await taken;
      } catch { /* no worker */ }
    })();
    await Promise.race([Promise.all([fetched, swUpdated]), new Promise((r) => setTimeout(r, 20000))]);
    const key = `appinfo.tried:${base.pathname}`;
    let again = false;
    try { again = sessionStorage.getItem(key) === latest.version; sessionStorage.setItem(key, latest.version); } catch { /* storage unavailable */ }
    if (again) { const u = new URL(location.href); u.searchParams.set('appv', latest.version); location.replace(u.href); } else location.reload();
  }
  // (the address of a second try: tidy again)
  try { const u = new URL(location.href); if (u.searchParams.has('appv')) { u.searchParams.delete('appv'); history.replaceState(history.state, '', u.href); } } catch { /* sandboxed */ }

  if (updates) {
    setTimeout(check, 1500);
    setInterval(check, CHECK_EVERY);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    addEventListener('online', check);
  }

  // ---------------------------------------------------------------- About
  let back = null, log = null, upd = null, focusBack = null, entries = null;

  function refreshAbout() {
    if (!upd) return;
    upd.replaceChildren();
    if (!updates) { upd.hidden = true; return; }
    if (api.updateReady) upd.append(el('span', { textContent: L.ready }), el('button', { class: 'btn primary', type: 'button', textContent: L.update, onclick: () => { closeAbout(); apply(); } }));
    else {
      const say = el('span');
      const btn = el('button', { class: 'btn', type: 'button', textContent: L.check, onclick: async () => {
        btn.disabled = true; say.textContent = L.checking;
        const before = Date.now();
        let ok = true;
        try { const res = await fetch(new URL(`version.json?t=${before}`, base), { cache: 'no-store' }); ok = res.ok; } catch { ok = false; }
        if (await check()) return; // (it redrew this row)
        btn.disabled = false; say.textContent = ok ? L.latest : L.offline;
      } });
      upd.append(btn, say);
    }
    if (entries) renderLog();
  }

  function renderLog() {
    if (!log) return;
    log.replaceChildren();
    const builtAt = Date.parse(stamp.builtAt);
    let shown = 0;
    for (const entry of entries) {
      if (!entry || !GROUPS.some((g) => Array.isArray(entry[g]) && entry[g].length)) continue;
      const when = new Date(entry.date);
      const title = Number.isNaN(when.getTime()) ? String(entry.date || '') : when.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
      const newer = !dev && Number.isFinite(builtAt) && Date.parse(entry.at || '') > builtAt;
      const box = el('section', { class: 'entry' }, el('h4', null, title, newer ? el('i', { textContent: L.inUpdate }) : null));
      for (const g of GROUPS) {
        const items = Array.isArray(entry[g]) ? entry[g].filter((s) => typeof s === 'string' && s.trim()) : [];
        if (items.length) box.append(el('h5', { textContent: L[g] }), el('ul', null, ...items.map((s) => el('li', { textContent: s }))));
      }
      log.append(box);
      shown++;
    }
    if (!shown) log.append(el('p', { class: 'note', textContent: L.none }));
  }

  async function loadLog() {
    try {
      const res = await fetch(new URL(`changelog.json?t=${Date.now()}`, base), { cache: 'no-store' });
      if (res.status === 404) { entries = []; renderLog(); return; }
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      entries = Array.isArray(data) ? data : Array.isArray(data.entries) ? data.entries : [];
      renderLog();
    } catch { if (log) log.replaceChildren(el('p', { class: 'note', textContent: L.failed })); }
  }

  function openAbout() {
    if (back) return;
    applyTheme();
    focusBack = document.activeElement;
    const close = el('button', { class: 'x', type: 'button', title: L.close, 'aria-label': L.close, textContent: '×', onclick: closeAbout });
    upd = el('div', { class: 'upd' });
    log = el('div', { class: 'log' }, el('p', { class: 'note', textContent: L.loading }));
    const body = el('div', { class: 'body' }, el('p', { class: 'build', textContent: api.label }));
    if (opts.about) body.append(typeof opts.about === 'string' ? el('p', { class: 'text', textContent: opts.about }) : opts.about);
    if (Array.isArray(opts.links) && opts.links.length) body.append(el('p', { class: 'links' }, ...opts.links.map((l) => el('a', { href: l.href, target: '_blank', rel: 'noopener', textContent: l.label }))));
    body.append(upd, el('h3', { textContent: L.changelog }), log);
    const title = opts.name ? `${L.about === 'Hakkında' ? `${opts.name} ${L.about}` : `${L.about} ${opts.name}`}` : L.about;
    const dialog = el('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, el('div', { class: 'head' }, el('h2', { textContent: title }), close), body);
    back = el('div', { class: 'back' }, dialog);
    back.addEventListener('click', (e) => { if (e.target === back) closeAbout(); });
    back.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closeAbout(); } });
    root.append(back);
    mount();
    close.focus();
    refreshAbout();
    if (entries) renderLog();
    loadLog();
    check();
  }

  function closeAbout() {
    if (!back) return;
    back.remove();
    back = log = upd = null;
    if (focusBack && focusBack.focus) try { focusBack.focus(); } catch { /* gone */ }
    focusBack = null;
  }

  // (for a look from the console, and for tests)
  try { window.__appinfo = api; } catch { /* frozen window */ }
  return api;
}
