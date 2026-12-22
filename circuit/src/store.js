// One's circuits on this device, in the browser's database (IndexedDB). They used to be in localStorage, but that
// one holds about 5 MB for all the pages at one address together: once the others had filled it, no circuit could
// be saved any more. Here each circuit is a record of its own, so two tabs do not write over each other's either.
const DB = 'circuit-maker', SAVES = 'saves';
let opening = null;

// (long: a page that starts on a busy computer hears from its database late, and that is no reason to think there is none)
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('the database does not answer')), ms))]);

function open() {
  if (!opening) {
    opening = new Promise((yes, no) => {
      const q = indexedDB.open(DB, 1);
      q.onupgradeneeded = () => { q.result.createObjectStore(SAVES, { keyPath: 'id' }); };
      q.onsuccess = () => {
        const db = q.result;
        // (closed by the browser, or by a newer version of the game in another tab: opened again when next asked)
        db.onversionchange = () => { db.close(); opening = null; };
        db.onclose = () => { opening = null; };
        yes(db);
      };
      q.onerror = () => no(q.error || new Error('no database'));
      q.onblocked = () => no(new Error('the database is in use'));
    });
    opening.catch(() => { opening = null; });
  }
  return opening;
}

export async function allSaves() {
  const db = await within(open(), 12000);
  return within(new Promise((yes, no) => {
    const q = db.transaction(SAVES, 'readonly').objectStore(SAVES).getAll();
    q.onsuccess = () => yes(q.result || []);
    q.onerror = () => no(q.error);
  }), 12000);
}

// Puts circuits in and takes others out (by id), all of it or nothing; done only when it is really stored.
export async function changeSaves(puts, outs = []) {
  const db = await within(open(), 12000);
  return within(new Promise((yes, no) => {
    const tx = db.transaction(SAVES, 'readwrite'), s = tx.objectStore(SAVES);
    for (const p of puts) s.put(p);
    for (const id of outs) s.delete(id);
    tx.oncomplete = () => yes(true);
    tx.onerror = tx.onabort = () => no(tx.error || new Error('not stored'));
  }), 12000);
}

// Of several lists of saves, each circuit once, as it was last saved; the latest first.
export function newestOf(...lists) {
  const m = new Map();
  for (const s of lists.flat()) {
    if (!s || typeof s !== 'object' || typeof s.id !== 'string') continue;
    const o = m.get(s.id);
    if (!o || (s.updated || 0) > (o.updated || 0)) m.set(s.id, s);
  }
  return [...m.values()].sort((a, b) => (b.updated || 0) - (a.updated || 0));
}
