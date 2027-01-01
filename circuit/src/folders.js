// Packs as folders: which pack a saved circuit is in. Pure: no DOM (Node tests it).
//
// A pack is no record of its own: each save says where it is, as the names on the way there (dir: ['Holidays',
// 'By the sea']; none: loose in the list). So no pack can point at one that is gone, or be inside itself. The
// packs there are: those that circuits are in, those on the way to them, and a list of the ones made by hand
// (an empty pack is only there).
import { cleanRoomName } from './names.js?v=228eb98.01010036';

export const DEPTH = 4;               // (packs in packs, so far down)
export const MAX_PACKS = 200;
export const keyOf = (dir) => JSON.stringify(dir);
const own = (d) => (Array.isArray(d) ? d.filter((x) => typeof x === 'string' && x).slice(0, DEPTH) : []);
export const dirOf = (save) => own(save?.dir);
export const nameOf = (dir) => dir[dir.length - 1] || '';
// is it in there (or that pack itself)?
export const inside = (dir, pack) => pack.every((x, i) => dir[i] === x);
export const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
export const inDir = (save, dir) => { const s = { ...save, dir }; if (!dir.length) delete s.dir; return s; };

// From outside (a friend's pack): the names through the name filter, the ones with nothing left are passed over.
export const cleanDir = (d) => (Array.isArray(d) ? d.slice(0, DEPTH).map((x) => (typeof x === 'string' ? cleanRoomName(x.slice(0, 80)) : '')).filter(Boolean) : []);

// Every pack there is, in order: a pack, then what is in it.
export function packsOf(saves, made = []) {
  const m = new Map();
  for (const d of [...saves.map(dirOf), ...(Array.isArray(made) ? made.map(own) : [])]) for (let n = 1; n <= d.length; n++) m.set(keyOf(d.slice(0, n)), d.slice(0, n));
  return [...m.values()].sort((a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return byName(a[i], b[i]) || (a[i] < b[i] ? -1 : 1);
    return a.length - b.length;
  });
}
// What is seen in a pack (or in the list, []): the packs right in it, and the circuits right in it. The loose ones
// stay as they come, the last changed first; in a pack they go by name, so that 01, 02, 03 stay in their order.
export function look(saves, packs, dir) {
  const k = keyOf(dir), here = saves.filter((s) => keyOf(dirOf(s)) === k);
  return { packs: packs.filter((p) => p.length === dir.length + 1 && inside(p, dir)), saves: dir.length ? here.sort((a, b) => byName(a.name || '', b.name || '')) : here };
}
// All the circuits in a pack, also those in the packs in it: in the order they are seen in.
export const allIn = (saves, packs, dir) => { const l = look(saves, packs, dir); return [...l.packs.flatMap((p) => allIn(saves, packs, p)), ...l.saves]; };

// Can these packs go there? Not into themselves, and not too deep.
export const canMove = (packs, picks, to) => picks.every((p) => !inside(to, p) && packs.every((q) => !inside(q, p) || q.length - p.length + 1 + to.length <= DEPTH));
// A pack with another name or in another place, and all that is in it (dir: where something is now).
export const carried = (dir, from, to) => (inside(dir, from) ? [...to, ...dir.slice(from.length)] : dir);
