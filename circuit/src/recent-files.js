// Files this app opened and saved: find them again, open them again, copy their path.
// The same file is used by FreeTranscribe, FreeScan, DAW and Circuit Maker. It needs nothing from the app around it.
//
// A browser never tells a page where a file is. So the path of a folder is asked for once; from then on it is known for
// everything in that folder. An app that does know (DAW's own windows) gives `full` with each file and nobody is asked.
// The list stays in this browser's IndexedDB.
//
// A file here is { name, size, handle, root, path, dir, folder, downloaded, full, copy, ref }:
//   handle      from the browser's file system access, if there is one: with it the file can be opened again
//   root, path  the name of the folder the user chose and the path in it; dir: that folder's handle
//   folder      it is a folder itself; downloaded: it went to the browser's download folder
//   copy        a Blob of it, kept for browsers without handles; ref: the app's own note of what belongs to it
const KEEP = 60;
export const TEXT = {
  title: 'Files', find: 'Find by name or folder', all: 'All', opened: 'Opened', saved: 'Saved', close: 'Close',
  none: 'Files you open or save here are listed for next time.', nothing: 'Nothing here has that name.',
  copyPath: 'Copy path', copyFolder: 'Copy folder path', copyName: 'Copy name', show: 'Show in its folder', forget: 'Remove from this list', change: 'Change the folder path…', more: 'More', clear: 'Clear the list',
  copied: 'Copied: {0}', notCopied: 'The browser did not allow copying.', gone: '{0} is not there any more. It was moved, renamed or deleted.', again: 'This browser cannot open it again by itself. Choose {0} once more.',
  refused: 'The browser was not allowed to open it.', failed: 'It could not be opened.',
  where: 'Where is {0}?', why: 'Browsers do not tell websites where files are. Paste the folder’s path here once, and the path of everything in it can be copied.',
  whyFile: 'Browsers do not tell websites where files are. Paste the folder’s path here, and the path of this file is known from then on.',
  mac: 'In Finder, select the folder and press ⌥⌘C.', windows: 'In File Explorer, select the folder and press Ctrl+Shift+C.', linux: 'In the file manager, copy the folder and paste it here.',
  pathOf: 'Path of the folder', pathOfDownloads: 'Path of your browser’s download folder', downloads: 'Downloads', allIn: 'Select the folder too, for every file in it…', chosen: 'Applies to every file in {0}.',
  cancel: 'Cancel', ok: 'Copy', notPath: 'Paste the whole path, such as {0}', otherName: 'That path does not end in “{0}”.',
  place_gallery: 'Gallery', place_files: 'Files', place_downloads: 'Downloads', place_desktop: 'Desktop', place_documents: 'Documents', place_music: 'Music', place_pictures: 'Pictures', place_videos: 'Videos',
};

// ---- paths
const isWindows = (path) => /^([a-z]:|\\\\)/i.test(path);
export const isPath = (path) => /^(\/|~\/|[a-z]:[\\/]|\\\\[^\\])/i.test(path);
// What was pasted: with quotes (Windows), as file://… (some Linux file managers), with a slash at the end.
export function cleanPath(text) {
  let path = text.trim().split(/[\r\n]/)[0].trim().replace(/^(["'])(.*)\1$/, '$2');
  if (/^file:\/\//i.test(path)) { path = path.replace(/^file:\/\/(localhost)?/i, ''); try { path = decodeURIComponent(path); } catch { /* as it is */ } if (/^\/[a-z]:/i.test(path)) path = path.slice(1); }
  if (isWindows(path)) path = path.replace(/\//g, '\\');
  return path.length > 3 ? path.replace(/[\\/]+$/, '') : path;
}
export function joinPath(folder, ...parts) {
  const sep = isWindows(folder) ? '\\' : '/', rest = parts.flatMap((p) => (p ?? '').split('/')).filter(Boolean);
  return rest.length ? folder.replace(/[\\/]+$/, '') + sep + rest.join(sep) : folder;
}
export const lastOf = (path) => path.split(isWindows(path) ? /[\\/]/ : '/').pop();
export function folderOf(path) {
  const at = isWindows(path) ? Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) : path.lastIndexOf('/');
  if (at < 0) return path;
  return path.slice(0, at) || '/';
}
// The whole path of a file from the folders whose path is known; '' when it is not.
export async function locate(file, places) {
  if (file.full) return file.full;
  for (const place of places) {
    if (place.key) { if (place.key === (file.downloaded ? 'downloads' : 'id:' + file.id)) return joinPath(place.path, file.name); continue; }
    if (place.file) { if (file.handle && !file.folder && await place.file.isSameEntry(file.handle).catch(() => false)) return joinPath(place.path, file.name); continue; }
    if (file.downloaded) continue;
    const handle = file.handle ?? file.dir;
    if (place.handle && handle) {
      const parts = await place.handle.resolve(handle).catch(() => null);
      if (parts) return joinPath(place.path, ...parts, ...(file.handle ? [] : [file.path]));
    } else if (file.root && file.root === place.name) return joinPath(place.path, file.path);
  }
  return '';
}

// ---- kept
function database(name) {
  let opening = null;
  const open = () => opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('files', { keyPath: 'id' }); req.result.createObjectStore('places', { keyPath: 'id' }); };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => { db.close(); opening = null; }; db.onclose = () => { opening = null; }; resolve(db); };
    req.onerror = () => reject(req.error);
  }).catch((error) => { opening = null; throw error; });
  const run = async (store, mode, work) => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode), req = work(tx.objectStore(store));
      tx.oncomplete = () => resolve(req?.result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? req?.error);
    });
  };
  return { all: (s) => run(s, 'readonly', (t) => t.getAll()), put: (s, v) => run(s, 'readwrite', (t) => t.put(v)), drop: (s, ids) => run(s, 'readwrite', (t) => { for (const id of ids) t.delete(id); }) };
}
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const same = async (a, b) => {
  if (!!a.folder !== !!b.folder || a.saved !== b.saved) return false;
  if (a.full || b.full) return a.full === b.full;
  if (a.handle && b.handle) return a.handle.isSameEntry(b.handle).catch(() => false);
  return !a.handle && !b.handle && a.name === b.name && (a.root ?? '') === (b.root ?? '') && (a.path ?? '') === (b.path ?? '');
};

// ---- what the browser can do
const has = (name) => typeof globalThis[name] === 'function';
const agent = () => globalThis.navigator?.userAgent ?? '';
const handheld = () => /android|iphone|ipad/i.test(agent()) || (/Mac/.test(agent()) && navigator.maxTouchPoints > 1);
export const system = () => (/android/i.test(agent()) ? 'android' : handheld() ? 'ios' : /windows/i.test(agent()) ? 'windows' : /mac/i.test(agent()) ? 'mac' : 'linux');

/**
 * app      a short name for the database
 * say      shows a line of text to the user
 * open     ({ file, handle, entry }) opens one again; for an entry with a `ref`, or a folder, without `file`
 * choose   (place) the app's own file picker, beginning at a place ('' : wherever); this is for the buttons at the top
 * places   which of them: 'gallery' and 'files' on a phone, 'downloads', 'desktop', … where a picker can begin there
 * text     its words in another language, by the names in TEXT: an object, or a function that is asked each time
 * native   an app that knows its files: { list(), open(entry), show(entry), forget(ids) }
 */
export function recentFiles({ app, say, open, choose, places: offered = [], text = {}, native = null }) {
  const t = (key, ...args) => ((typeof text === 'function' ? text(key) : text[key]) ?? TEXT[key]).replace(/\{(\d)\}/g, (_, n) => args[n]);
  const db = database('recent-files-' + app);
  let writing = Promise.resolve();
  const note = (saved, list) => writing = writing.catch(() => {}).then(async () => {
    const now = Date.now(), old = await db.all('files');
    for (const [n, file] of [list].flat().entries()) {
      const { name, size, handle, root, path, dir, folder, downloaded, full, copy, ref } = file, entry = { id: newId(), when: now - n, saved, name, size, handle, root, path, dir, folder, downloaded, full, copy, ref };
      for (const o of old) if (await same(o, entry)) { entry.id = o.id; break; }
      // (a handle that this browser cannot store: the name still helps)
      await db.put('files', entry).catch(() => db.put('files', { ...entry, handle: undefined, dir: undefined }));
      old.push(entry);
    }
    const all = (await db.all('files')).sort((a, b) => b.when - a.when);
    if (all.length > KEEP) await db.drop('files', all.slice(KEEP).map((e) => e.id));
  }).catch((error) => console.warn('recent files', error));
  const list = async () => { await writing; return (await (native ? native.list() : db.all('files'))).sort((a, b) => b.when - a.when); };
  const known = () => db.all('places').catch(() => []);

  async function copy(what) {
    try { await navigator.clipboard.writeText(what); tell(t('copied', what)); return true; } catch { tell(t('notCopied')); return false; }
  }
  // The path is known beforehand where it can be: some browsers let a page copy only straight after the click.
  async function copyPath(file, folder = false, full) {
    full ??= await locate(file, await known());
    if (!full) full = await whereIs(file);
    if (full) await copy(folder ? folderOf(full) : full);
    return full;
  }

  // ---- asking for the path of a folder, once
  function whereIs(file) {
    const named = file.downloaded ? '' : file.folder ? file.name : file.root, box = el('dialog', { className: 'rf rf-ask' });
    let picked = file.folder ? file.handle : file.dir;
    const input = el('input', { type: 'text', autocomplete: 'off', spellcheck: false, placeholder: system() === 'windows' ? 'C:\\Users\\…' : '/…' });
    const note = el('p', { className: 'rf-note', role: 'status' });
    const pick = !named && !file.downloaded && file.handle && has('showDirectoryPicker') && el('button', { type: 'button', className: 'rf-link', onclick: async () => {
      try { const dir = await showDirectoryPicker({ startIn: file.handle }); if (!await dir.resolve(file.handle)) return void (note.textContent = t('gone', file.name)); picked = dir; note.textContent = t('chosen', dir.name); } catch { /* cancelled */ }
    } }, t('allIn'));
    return new Promise((done) => {
      let full = '';
      const form = el('form', { onsubmit: async (e) => {
        e.preventDefault();
        let path = cleanPath(input.value);
        // (the path of the file itself does as well)
        if (!file.folder && lastOf(path).normalize() === file.name.normalize()) path = folderOf(path);
        const end = named || picked?.name;
        if (!isPath(path)) return void (note.textContent = t('notPath', system() === 'windows' ? 'C:\\Users\\…' : '/Users/…'));
        if (end && lastOf(path).normalize() !== end.normalize()) return void (note.textContent = t('otherName', end));
        const place = { id: newId(), name: end || t('downloads'), path };
        if (file.downloaded) place.key = 'downloads';
        else if (picked) place.handle = picked;
        else if (!named) { if (file.handle) place.file = file.handle; else place.key = 'id:' + file.id; }
        const old = [];
        for (const p of await known()) if (p.key ? p.key === place.key : p.file ? place.file && await p.file.isSameEntry(place.file).catch(() => false)
          : !place.key && !place.file && (p.handle && place.handle ? await p.handle.isSameEntry(place.handle).catch(() => false) : p.name === place.name)) old.push(p.id);
        await db.drop('places', old);
        await db.put('places', place);
        full = await locate(file, [place]);
        box.close();
      } },
      el('h2', {}, t('where', file.downloaded ? t('downloads') : `“${named || file.name}”`)), el('p', {}, t(named || file.downloaded ? 'why' : 'whyFile')), el('p', {}, el('b', {}, t(['mac', 'windows'].includes(system()) ? system() : 'linux'))),
      el('label', {}, t(file.downloaded ? 'pathOfDownloads' : 'pathOf'), input), pick, note,
      el('div', { className: 'rf-end' }, el('button', { type: 'button', onclick: () => box.close() }, t('cancel')), el('button', { className: 'rf-main' }, t('ok'))));
      box.append(form);
      box.addEventListener('close', () => { box.remove(); done(full); });
      document.body.append(box);
      style();
      box.showModal();
      input.focus();
    });
  }

  // ---- opening again
  async function reopen(entry) {
    try {
      if (native) return void await native.open(entry);
      let file = null;
      // (what belongs to it is in the app: the file itself is not needed)
      if (entry.handle && entry.ref == null) {
        const ask = { mode: 'read' };
        let may = await entry.handle.queryPermission?.(ask) ?? 'granted';
        if (may !== 'granted') may = await entry.handle.requestPermission(ask);
        if (may !== 'granted') return tell(t('refused'));
        // (a folder that is gone says so only when it is read)
        if (entry.folder) await entry.handle.values().next(); else file = await entry.handle.getFile();
      } else if (entry.copy && entry.ref == null) file = new File([entry.copy], entry.name, { type: entry.copy.type });
      else if (entry.ref == null) { shut(); tell(t('again', entry.name)); return void await choose?.(''); }
      shut();
      await open({ file, handle: entry.handle, entry });
    } catch (error) { console.warn('recent files', error); tell(error?.name === 'NotFoundError' ? t('gone', entry.name) : t('failed')); }
  }
  // The system's own dialog, opened where the file is.
  async function reveal(entry) {
    if (native) return native.show(entry);
    try { const [handle] = await showOpenFilePicker({ startIn: entry.handle ?? entry.dir }); shut(); await open({ file: await handle.getFile(), handle, entry: { name: handle.name, handle } }); } catch (error) { if (error.name !== 'AbortError') tell(t('failed')); }
  }

  // ---- the window
  let box = null, status = null;
  const shut = () => box?.close();
  function tell(line) { if (box?.open) { status.textContent = line; } else say(line); }
  const where = (entry, full) => full ? (entry.folder ? full : folderOf(full)) : entry.downloaded ? t('downloads') : entry.root && !entry.folder ? [entry.root, ...(entry.path ?? '').split('/').slice(0, -1)].filter(Boolean).join('/') : '';
  function ago(when) {
    const s = (when - Date.now()) / 1000, say = new Intl.RelativeTimeFormat(document.documentElement.lang || undefined, { numeric: 'auto' });
    const [n, unit] = -s < 3600 ? [s / 60, 'minute'] : -s < 86400 ? [s / 3600, 'hour'] : -s < 2592000 ? [s / 86400, 'day'] : [s / 2592000, 'month'];
    return say.format(Math.ceil(n) || 0, unit);
  }
  async function show() {
    if (box?.open) return;
    style();
    let all = [], paths = new Map(), kind = 'all', opened = null;
    const rows = el('ul', { className: 'rf-list' }), empty = el('p', { className: 'rf-note' }), query = el('input', { type: 'search', placeholder: t('find'), 'aria-label': t('find'), oninput: () => draw() });
    const kinds = ['all', 'opened', 'saved'].map((k) => el('button', { type: 'button', onclick: () => { kind = k; draw(); } }, t(k)));
    const clear = el('button', { type: 'button', className: 'rf-link', onclick: async () => { await (native ? native.forget(all.map((e) => e.id)) : db.drop('files', all.map((e) => e.id))); await load(); } }, t('clear'));
    status = el('p', { className: 'rf-note rf-said', role: 'status' });
    const begin = offered.filter((p) => (['gallery', 'files'].includes(p) ? handheld() : !handheld() && !native && has('showOpenFilePicker')));
    const load = async () => {
      all = await list().catch((error) => { console.warn('recent files', error); return []; });
      const places = await known();
      paths = new Map(await Promise.all(all.map(async (e) => [e.id, await locate(e, places)])));
      draw();
    };
    const copying = (entry, folder) => async () => { const full = paths.get(entry.id) || undefined; await copyPath(entry, folder, full); if (!full) await load(); };
    function row(entry) {
      const full = paths.get(entry.id), place = where(entry, full), mine = opened === entry.id, button = (key, onclick) => el('button', { type: 'button', onclick }, t(key));
      const asks = full || !handheld(); // (a phone has no paths to paste)
      return el('li', { oncontextmenu: (e) => { e.preventDefault(); opened = mine ? null : entry.id; draw(); } },
        el('button', { type: 'button', className: 'rf-item', title: full || entry.name, onclick: () => reopen(entry) }, el('b', {}, entry.folder ? '📁 ' : '', entry.name), el('small', {}, el('bdi', {}, place), place && ' · ', t(entry.saved ? 'saved' : 'opened'), ' · ', ago(entry.when))),
        asks && el('button', { type: 'button', className: 'rf-copy', onclick: copying(entry, false) }, t('copyPath')),
        el('button', { type: 'button', className: 'rf-more', title: t('more'), 'aria-label': `${t('more')}: ${entry.name}`, 'aria-expanded': String(mine), onclick: () => { opened = mine ? null : entry.id; draw(); } }, '⋯'),
        mine && el('div', { className: 'rf-acts' },
          asks && !entry.folder && button('copyFolder', copying(entry, true)), button('copyName', () => copy(entry.name)),
          (native ? native.show : has('showOpenFilePicker') && (entry.handle || entry.dir)) && button('show', () => reveal(entry)),
          full && !entry.full && button('change', async () => { await whereIs(entry); await load(); }),
          button('forget', async () => { await (native ? native.forget([entry.id]) : db.drop('files', [entry.id])); await load(); })));
    }
    function draw() {
      const q = query.value.trim().toLocaleLowerCase(), shown = all.filter((e) => (kind === 'all' || (kind === 'saved') === !!e.saved) && (!q || `${e.name} ${where(e, paths.get(e.id))}`.toLocaleLowerCase().includes(q)));
      rows.replaceChildren(...shown.map(row));
      empty.textContent = shown.length ? '' : t(all.length ? 'nothing' : 'none');
      kinds.forEach((b, n) => b.setAttribute('aria-pressed', String(kind === ['all', 'opened', 'saved'][n])));
      tools.hidden = clear.hidden = !all.length;
    }
    const tools = el('div', { className: 'rf-tools' }, query, el('div', { className: 'rf-kinds' }, ...kinds));
    box = el('dialog', { className: 'rf', 'aria-label': t('title'), onclick: (e) => { if (e.target === box) shut(); } }, el('div', { className: 'rf-in' },
      el('header', {}, el('h2', {}, t('title')), el('button', { type: 'button', className: 'rf-more', title: t('close'), 'aria-label': t('close'), onclick: shut }, '✕')),
      begin.length > 0 && el('div', { className: 'rf-places' }, ...begin.map((p) => el('button', { type: 'button', onclick: () => { shut(); choose(p); } }, t('place_' + p)))),
      tools, rows, empty, status, clear));
    const mine = box;
    box.addEventListener('close', () => mine.remove());
    document.body.append(box);
    draw();
    box.showModal();
    await load();
  }
  // Saves where the user says. 'saved', 'cancelled', or 'download' when this browser has no such dialog and it became a download.
  async function save(blob, name, { types, ref, keep = false } = {}) {
    if (has('showSaveFilePicker')) {
      let handle;
      try { handle = await showSaveFilePicker({ suggestedName: name, id: 'save', types }); } catch (error) { if (error.name === 'AbortError') return 'cancelled'; if (error.name !== 'SecurityError') throw error; }
      if (handle) {
        const out = await handle.createWritable();
        await out.write(await blob);
        await out.close();
        await note(true, { name: handle.name, handle, ref });
        return 'saved';
      }
    }
    return download(await blob, name, { ref, keep });
  }
  async function download(data, name, { ref, keep = false } = {}) {
    const a = el('a', { href: URL.createObjectURL(data), download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    await note(true, { name, size: data.size, downloaded: true, ref, copy: keep ? data : undefined });
    return 'download';
  }
  return { opened: (files) => note(false, files), saved: (files) => note(true, files), list, show, save, download, copyPath, path: async (file) => locate(file, await known()), canSave: () => has('showSaveFilePicker') };
}

// ---- looks. An app gives its colours as --rf-… on its root.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v); else if (k in node) node[k] = v; else node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}
let styled = false;
function style() {
  if (styled) return;
  styled = true;
  document.head.append(el('style', {}, `
.rf { --a: var(--rf-accent, #3b6fd8); --i: var(--rf-ink, #fff); --b: var(--rf-bg, Canvas); --t: var(--rf-text, CanvasText); --m: color-mix(in srgb, var(--t) 65%, var(--b)); --l: color-mix(in srgb, var(--t) 18%, var(--b)); --r: color-mix(in srgb, var(--t) 9%, var(--b));
  box-sizing: border-box; width: min(680px, calc(100vw - 20px)); max-width: none; height: fit-content; max-height: calc(100dvh - 32px); margin: auto; padding: 0; border: 1px solid var(--l); border-radius: 16px; background: var(--b); color: var(--t); font: 15px/1.4 system-ui, sans-serif; text-align: start; overflow: hidden; user-select: text; -webkit-user-select: text; }
.rf, .rf * { touch-action: pan-x pan-y; }
.rf::backdrop { background: rgb(0 0 0 / .55); }
.rf-ask { width: min(480px, calc(100vw - 20px)); overflow-y: auto; }
.rf *, .rf *::before { box-sizing: border-box; } .rf [hidden] { display: none !important; }
.rf-in, .rf form { display: flex; flex-direction: column; gap: 12px; padding: 18px; max-height: calc(100dvh - 34px); }
.rf header { display: flex; align-items: center; justify-content: space-between; }
.rf h2 { margin: 0; font-size: 20px; line-height: 1.25; overflow-wrap: anywhere; } .rf p { margin: 0; }
.rf button { font: inherit; color: inherit; background: var(--r); border: 0; border-radius: 9px; min-height: 36px; width: auto; margin: 0; padding: 6px 12px; cursor: pointer; white-space: nowrap; }
.rf button:hover { background: var(--l); } .rf button:focus-visible, .rf input:focus-visible { outline: 2px solid var(--a); outline-offset: 1px; }
.rf .rf-main { background: var(--a); color: var(--i); font-weight: 600; } .rf .rf-main:hover { filter: brightness(1.1); background: var(--a); }
.rf .rf-link { background: none; color: var(--a); align-self: flex-start; padding: 6px 2px; white-space: normal; text-align: start; }
.rf input { font: inherit; font-size: 16px; color: inherit; width: 100%; min-height: 40px; margin: 0; padding: 7px 11px; border: 1px solid var(--l); border-radius: 9px; background: var(--r); }
.rf label { display: grid; gap: 6px; color: var(--m); } .rf label input { color: var(--t); }
.rf-places, .rf-tools, .rf-kinds, .rf-acts, .rf-end { display: flex; flex-wrap: wrap; gap: 6px; } .rf-tools { gap: 8px; } .rf-tools > input { flex: 1 1 200px; width: auto; } .rf-end { justify-content: flex-end; }
.rf-kinds button[aria-pressed=true] { background: var(--a); color: var(--i); }
.rf-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; min-height: 0; flex: 0 1 auto; border: 1px solid var(--l); border-radius: 11px; } .rf-list:empty { display: none; }
.rf-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 6px 8px; margin: 0; } .rf-list li + li { border-top: 1px solid var(--l); }
.rf .rf-item { flex: 1 1 0; min-width: 0; display: grid; text-align: start; background: none; padding: 4px 6px; }
.rf-item b, .rf-item small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .rf-item b { font-weight: 600; } .rf-item small { color: var(--m); font-size: 13px; }
.rf .rf-more { background: none; padding: 6px; min-width: 36px; } .rf-acts { flex-basis: 100%; padding: 0 6px 6px; } .rf-acts button { font-size: 14px; }
.rf-note { color: var(--m); font-size: 14px; overflow-wrap: anywhere; } .rf-note:empty { display: none; } .rf-said { color: var(--t); }
@media (max-width: 480px) { .rf .rf-copy { order: 3; display: none; } .rf li:has([aria-expanded=true]) .rf-copy { display: block; margin-left: 6px; } }
`));
}
