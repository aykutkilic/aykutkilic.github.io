// Circuit packs: some circuits in one small file (or one link) to send to a friend. Pure: no DOM (Node tests it).
//
// A pack is JSON { v: 1, name?, circuits, dirs? } → gzip → with a password: AES-256-GCM → behind a head of five bytes:
// (name: the pack's own; dirs: for each circuit the packs in the pack that it is in, folders.js. The first version of
// the game with packs passes over both and still opens the circuits.)
//   'CMP', the format's version, 0 (open) or 1 (a password: 16 bytes of salt and 12 of nonce come next)
// In a link that is base64url after #p=. The file is text: a few lines that say what it is and how to open it, then
// the same base64url between two marks. (Text, and named .txt, since a browser hands only a few kinds of file to
// WhatsApp or Messages and its own kinds are not among them; and whoever taps it in the chat can read what to do.)
//
// What arrives was made by anybody: nothing in it is believed. It is measured before it is read, unpacked up to a
// limit and no further, and every circuit goes through sanitizeCircuit, which makes a new one of the parts it knows.
// Nothing in a pack is ever run, and it says nothing about where its circuits go (no ids, no dates).
// Without a password a pack is not secret, and nobody can tell who made it: the checksum only finds damage.
// With one, whoever does not have it can neither read the pack nor change it.
import { sanitizeCircuit, buildable, deflate, inflate, b64url, unb64url } from './circuit.js?v=86109f1.12311430';
import { cleanRoomName } from './names.js?v=86109f1.12311430';
import { cleanDir } from './folders.js?v=86109f1.12311430';

export const MAX_CIRCUITS = 100;
export const MAX_FILE = 4e6;          // characters of a file
const MAX_JSON = 8e6;                 // bytes, unpacked
export const PASS_MIN = 8, PASS_MAX = 64;
const HEAD = [67, 77, 80], VERSION = 1, SALT = 16, NONCE = 12;
const ROUNDS = 600000;                // (PBKDF2; belongs to version 1. Never read from a pack: it could ask for hours)
const BEGIN = '-----BEGIN CIRCUIT PACK-----', END = '-----END CIRCUIT PACK-----';

// why: 'bad' (not a pack, or damaged), 'new' (from a later version of the game), 'big', 'locked' (it has a
// password, and none was given), 'pass' (not this one, or somebody changed the pack)
export class PackError extends Error { constructor(why) { super('pack: ' + why); this.why = why; } }

async function keyOf(pass, salt, use) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, raw, { name: 'AES-GCM', length: 256 }, false, [use]);
}
// (a page that did not come over https has no crypto.subtle)
export const canLock = () => !!globalThis.crypto?.subtle;
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

export async function makePack(circuits, pass = '', { name = '', dirs = [] } = {}) {
  if (!circuits.length) throw new PackError('bad');
  const json = new TextEncoder().encode(JSON.stringify({ v: 1, ...(name && { name }), circuits: circuits.map(sanitizeCircuit), ...(dirs.some((d) => d?.length) && { dirs: circuits.map((_, k) => dirs[k] || []) }) }));
  if (circuits.length > MAX_CIRCUITS || json.length > MAX_JSON) throw new PackError('big');
  const z = await deflate(json, 'gzip');
  let pack;
  if (pass) {
    const head = Uint8Array.of(...HEAD, VERSION, 1), salt = crypto.getRandomValues(new Uint8Array(SALT)), iv = crypto.getRandomValues(new Uint8Array(NONCE));
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: head }, await keyOf(pass, salt, 'encrypt'), z);
    pack = join(head, salt, iv, new Uint8Array(sealed));
  } else pack = join(Uint8Array.of(...HEAD, VERSION, 0), z);
  // (what is sent is what a friend's game takes)
  if (pack.length * 4 / 3 > MAX_FILE * 0.9) throw new PackError('big');
  return pack;
}

const isPack = (b) => b.length > 5 && HEAD.every((v, i) => b[i] === v);
export const isLocked = (b) => isPack(b) && b[4] === 1;

// → { name, circuits, dirs, left }: the circuits, cleaned, and where in the pack each one is ([]: right in it); left:
// how many were left out, for no device could build them
export async function openPack(b, pass = '') {
  if (!isPack(b)) throw new PackError('bad');
  if (b[3] !== VERSION || b[4] > 1) throw new PackError('new');
  let z = b.subarray(5);
  if (b[4] === 1) {
    if (!pass) throw new PackError('locked');
    if (b.length < 5 + SALT + NONCE + 16) throw new PackError('bad');
    const key = await keyOf(String(pass).slice(0, PASS_MAX), z.subarray(0, SALT), 'decrypt');
    try { z = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: z.subarray(SALT, SALT + NONCE), additionalData: b.subarray(0, 5) }, key, z.subarray(SALT + NONCE))); }
    catch { throw new PackError('pass'); }
  }
  let doc;
  try { doc = JSON.parse(new TextDecoder().decode(await inflate(z, MAX_JSON, 'gzip'))); }
  catch (e) { throw new PackError(e.message === 'too big' ? 'big' : 'bad'); }
  const list = doc?.circuits;
  if (!Array.isArray(list) || !list.length) throw new PackError('bad');
  if (list.length > MAX_CIRCUITS) throw new PackError('big');
  const circuits = [], dirs = [];
  list.forEach((x, k) => {
    const c = x && typeof x === 'object' && !Array.isArray(x) && sanitizeCircuit(x);
    if (c && buildable(c)) { circuits.push(c); dirs.push(cleanDir(Array.isArray(doc.dirs) ? doc.dirs[k] : [])); }
  });
  return { name: cleanDir([doc.name])[0] || '', circuits, dirs, left: list.length - circuits.length };
}

// ---- as text: a link's end, or a file ------------------------------------------

export const packCode = b64url;
export function fromCode(code) {
  if (typeof code !== 'string' || code.length > MAX_FILE) throw new PackError('big');
  try { return unb64url(code); } catch { throw new PackError('bad'); }
}
export const packFile = (pack, note = '') => `${note}\n\n${BEGIN}\n${b64url(pack).replace(/.{76}/g, '$&\n')}\n${END}\n`;
export function fromFile(text) {
  if (text.length > MAX_FILE) throw new PackError('big');
  const a = text.indexOf(BEGIN), z = text.indexOf(END, a);
  if (a < 0 || z < 0) throw new PackError('bad');
  return fromCode(text.slice(a + BEGIN.length, z).replace(/\s+/g, ''));
}
// A name for the file, of letters and digits only (a circuit's name may have / : ? in it).
export function fileName(circuits, pack = '') {
  const one = circuits.length === 1 && !pack, of = pack || (one ? circuits[0].name : String(circuits.length));
  const name = Array.from(of.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')).slice(0, 28).join('');
  return (one ? 'circuit' : 'circuits') + (name ? '-' + name : '') + '.txt';
}
// And back: what to call a pack that says no name itself (circuits-24.txt says none either).
export function nameFromFile(file) {
  const s = String(file).slice(0, 120).replace(/\.txt$/i, '').replace(/\s*\(\d+\)$/, '').replace(/^circuits?(?=-|$)/i, '').replace(/[-_\s]+/g, ' ').trim();
  return /^[\d ]*$/.test(s) ? '' : cleanRoomName(s);
}
