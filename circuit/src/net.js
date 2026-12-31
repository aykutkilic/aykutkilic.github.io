// Racing with friends: rooms, peer to peer, as in caput and billiards. The
// player who creates a room hosts it in their browser (its 4-letter code is
// the invite); everyone else connects straight to them over WebRTC, through
// PeerJS's public broker.
//
// A room has a name and its host says who can join (and can change it while
// the room is open): 'public' – it is in the room list (lobby.js) and anyone
// can come in; 'password' – listed with a lock, and the host lets in only who
// sends the password (an invite link carries it); 'private' – friends only:
// not listed, joined by its code or invite link, as every room was before
// there was a list. The list is kept by our Worker (cloud/); a room never
// waits for it, and without it is simply not listed.
//
// The host owns the room: who is in it, the circuit, the rules, when the race
// starts and ends, and the computer cars. Every player drives their own car
// on their own screen and tells the host where it is 15 times a second; the
// host tells everybody where every car is, and passes on what it has heard
// from the others since it last did.
//
// Messages are JSON over PeerJS's reliable, ordered channel:
//   guest → host  hello {name, color, pass, v, fast, rejoin, key, migrate}   car {s, t}   out   emoji {e}   ping {a}   back
//                 bye {soon}
//   host → guest  welcome {id, key, members, circuit, racing, race, phase, start, name, access, pass, v, fast, edit}
//                 members {list}  circuit {code}  room {name, access, pass}  start {seed, players, edit}  lights
//                 cars {list, ts, phase, sc, rt}  done  back  emoji {id, e}  full {why}  refused {why}  goto {pid, n}
//                 pong {a, b}  resume {n, held}  yours {s, t, ls}  moved {pid, id}  take {members, …, edit}  bye {soon}
//   a new host → the old one   hello {moved, from, key, n}
//
// Everyone in a room plays the same version of the game (v): a player with an older one is asked to update and
// join again, and a host whose game is older than a friend's is asked to update (the room waits for it).
//
// What the cars are doing goes faster than that (v 2): where both ends can, over a second channel of the same
// connection that neither waits for a lost message nor keeps them in order ('car', 'cars', 'ping', 'pong': a late
// one is worth nothing, the next is on its way). Every car is stamped with when it was there, on the host's
// clock (netclock.js: a guest learns it by ping and pong), so a screen carries each car on from there to now
// (sim.js: followRemote) and sees it where it is, not where it was a fifth of a second ago.
//
// A player whose connection is lost in a race (a phone put away, a tunnel, a Wi-Fi that changed) is not lost to
// it: after a second and a half without a word the host's computer drives their car on, as an average driver,
// and their own screen does the same. When they are back (the same connection come alive again, or a new one:
// a guest goes back to the host by itself, with the key the host gave it) the host counts down three seconds,
// its computer still driving, then gives the car back where it is (`resume`, `yours`). A player gone for good
// (a minute, or a 'bye') leaves the room, and the computer drives their car to the end.
//
// A room outlives its host. Every player knows who is in the room, in the order they came, and how to reach
// each of them (members: pid, the player's own address at the broker). When the host is gone – it said goodbye,
// or has not been heard for a while and cannot be reached – everyone goes to the first player in that list
// who is still there, and that player hosts the room from then on: its computer drives the computer cars and the
// host's car, and it takes over the room's code (at the broker, as soon as the old host has let go of it: a
// page that is closed lets go at once, one that is only out of reach after a minute and a half). A host that
// comes back (its page woke, or was reloaded) finds its room where it is now, and gets it back: at once between
// races, after the race in one (handTo, take). Players prove who they are with the key their first host gave them
// (members carry its fingerprint, kh, so whoever hosts can tell). A reloaded page keeps its place in the room
// (session storage) and goes back in – into the race, if one is on.
//
// The broker is only the matchmaker: it is needed while someone joins, and a phone drops it whenever the
// game is not in front (the host has gone to WhatsApp to send the invite). So losing it never ends a
// room: the players already in stay connected to each other, and the host goes back to it by itself.
import { cleanPlayerName, cleanTeamName, cleanNumber, cleanRoomName } from './names.js?v=86109f1.12311430';
import { iceServers } from './cloud.js?v=86109f1.12311430';
import { LobbyLink } from './lobby.js?v=86109f1.12311430';
import { encodeCircuit, decodeCircuit, buildable } from './circuit.js?v=86109f1.12311430';
import { COMPOUNDS } from './rules.js?v=86109f1.12311430';
import { ClockSync } from './netclock.js?v=86109f1.12311430';

const PEERJS_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';
const PEERJS_SRI = 'sha384-x0YgkOr/3UOZP2CRDxGW9e0Q+2Qjyr3uJrm4xU32Y7ZCNAo7Cc7bjhrZMi/dwczu';
// (a room's host may be a stranger: a circuit made to hang the game is not taken)
const hostsCircuit = async (code) => { const c = await decodeCircuit(code); if (!buildable(c)) throw new Error('too much for a device'); return c; };
const PEER_PREFIX = 'circuitmaker-v1-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const MAX_MEMBERS = 8;
export const ACCESS = ['public', 'password', 'private'];
export const cleanPass = (p) => String(p ?? '').trim().slice(0, 20);
// all that players can say to each other (a host passes nothing else on)
export const ROOM_EMOJIS = ['👍', '😂', '😮', '🏁', '❤️'];
const SEND_EVERY = 1 / 15;
const TYRES = Object.keys(COMPOUNDS);
// what this game speaks: 2 – stamps, the fast channel, a lost player's car driven on; 3 – the room moves to
// another host, a reloaded page goes back in, one version in a room (a game from before 2 sends none: 0)
export const PROTO = 3;
const FAST_ID = 100;              // the fast channel's number on the connection (agreed by both ends, not sent)
const AWAY_MS = 1500;             // host: a guest silent this long in a race is away, and the computer drives their car
const LOST_MS = 2000;             // guest: the host silent this long in a race, and this screen's computer drives it
const DEAD_MS = 6000;             // guest: nothing at all from the host this long, and the connection is made anew
export const RESUME_S = 3;        // the countdown before a player who is back drives again
const GRACE_RACE = 60000;         // how long a lost player's place is kept, in a race
const GRACE_LOBBY = 15000;        // … and between races
const PING_EVERY = 1000;
const MIGRATE_MS = 8000;          // guest: the host not heard this long, and not answering: the room goes to the next player
const SOON_MS = 12000;            // … or this long after a goodbye that said it may be back (a reload)
const SELF_MS = 20000;            // … and this long before the next in line is this very screen, unless the host is
                                  // gone from the broker: a screen that lost everyone may be the one that is away
const AWAY_KEEP = 120000;         // host: how long it counts as having been away itself (stopped, or off the broker)
const SESSION = 'cm-room';        // where a page keeps its place in a room, for a reload
const SESSION_MS = 3 * 60000;     // … and for how long

let lib = null;
function loadPeer() {
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!lib) {
    lib = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = PEERJS_URL; s.integrity = PEERJS_SRI; s.crossOrigin = 'anonymous';
      s.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('PeerJS failed to load')));
      s.onerror = () => { lib = null; reject(new Error('could not load PeerJS')); };
      document.head.appendChild(s);
    });
  }
  return lib;
}
async function openPeer(Peer, id) {
  // (STUN, and a relay where the Worker has one to give: cloud.js)
  const ice = await iceServers();
  return new Promise((resolve, reject) => {
    const peer = new Peer(id, { debug: 0, config: { iceServers: ice } });
    // (these two are for the opening only: an error later on – the broker lost, say – must not end the room)
    const failed = (e) => { clearTimeout(timer); peer.off('open', opened); peer.destroy(); reject(e); };
    const opened = () => { clearTimeout(timer); peer.off('error', failed); peer.on('error', (e) => console.warn('peer:', e.type || e.message || e)); resolve(peer); };
    const timer = setTimeout(() => failed(Object.assign(new Error('timeout'), { type: 'timeout' })), 12000);
    peer.once('open', opened);
    peer.once('error', failed);
  });
}
export const newCode = () => Array.from({ length: 4 }, () => CODE_CHARS[(Math.random() * CODE_CHARS.length) | 0]).join('');
export const cleanCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, '0')).join('');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const PID = /^circuitmaker-v1-[A-Z]{4}(-[a-z0-9]{1,12})?$/;
// a key's fingerprint (cyrb53, twice over): the members list carries it, so whoever hosts can tell a player who
// comes back with their key, without knowing the key
export function keyHash(k) {
  const s = String(k ?? '');
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const ch = s.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

// This page's place in a room, kept over a reload (this tab only, a few minutes): null when there is none.
export function savedRoom(stale = false) {
  let s = null;
  try { s = JSON.parse(sessionStorage.getItem(SESSION) || 'null'); } catch { return null; }
  if (!s || typeof s !== 'object' || !/^[A-Z]{4}$/.test(s.code) || typeof s.id !== 'string' || typeof s.key !== 'string' || !(stale || Date.now() - s.at < SESSION_MS)) return null;
  // (the player left that room since – in this tab or in another one: a copy of the tab keeps the place too)
  if (leftRooms().some((x) => x.code === s.code && x.id === s.id && x.at >= s.at)) return null;
  return s;
}
// The rooms a player left on purpose a moment ago, for every tab of this browser.
const LEFT = 'cm-left';
function leftRooms() {
  try { const l = JSON.parse(localStorage.getItem(LEFT) || '[]'); return Array.isArray(l) ? l.filter((x) => x && typeof x === 'object' && Date.now() - x.at < SESSION_MS) : []; }
  catch { return []; }
}
export function markLeft(code, id) {
  if (!code || !id) return;
  try { localStorage.setItem(LEFT, JSON.stringify([...leftRooms().filter((x) => x.code !== code || x.id !== id), { code, id, at: Date.now() }].slice(-8))); }
  catch { /* storage unavailable */ }
}
// (code, id: only if it is that room's and that player's place)
export function forgetRoom(code = '', id = '') {
  try { const s = savedRoom(true); if (!code || !s || (s.code === code && s.id === id)) sessionStorage.removeItem(SESSION); } catch { /* storage unavailable */ }
}

// The second channel of a connection, for what goes stale (both ends make it, under the same number). Its
// messages are JSON text; anything else is let fall.
function fastChannel(conn, take) {
  const pc = conn && conn.peerConnection;
  if (!pc || typeof pc.createDataChannel !== 'function') return null;
  try {
    const dc = pc.createDataChannel('cm-fast', { negotiated: true, id: FAST_ID, ordered: false, maxRetransmits: 0 });
    dc.onmessage = (e) => { if (typeof e.data !== 'string' || e.data.length > 65536) return; let m; try { m = JSON.parse(e.data); } catch { return; } take(m); };
    return dc;
  } catch (e) { console.warn('fast channel:', e.message); return null; }
}
// over the fast channel when it is open and not backed up, else the reliable one (s: the message as text, made once)
function sendFast(conn, dc, m, s) {
  if (dc && dc.readyState === 'open') {
    if (dc.bufferedAmount > 65536) return;          // (backed up: this one is dropped, the next is fresher)
    try { dc.send(s || JSON.stringify(m)); return; } catch { /* closed meanwhile */ }
  }
  if (conn && conn.open) conn.send(m);
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
// a car as a short array, and back
export function packCar(c) {
  const flags = (c.finished ? 1 : 0) | (c.boosting ? 2 : 0) | (c.drs ? 4 : 0) | (c.ot.active ? 8 : 0) | (c.pit.state ? 16 : 0) | (c.respawn > 0 ? 32 : 0) | (c.ghost > 0 ? 64 : 0) | ((c.aero || 0) > 0.5 ? 128 : 0) | (c.bot ? 256 : 0);
  const r = (v, k = 100) => Math.round(v * k) / k;
  return [c.id, r(c.x), r(c.y), r(c.h), r(c.yaw, 1000), r(c.v), r(c.steer), r(c.prog), c.lap, flags, r(c.finishT), TYRES.indexOf(c.tyre.c), r(c.best), c.pit.stops, r(c.tyre.wear),
    // (added with the tyre model: sideways speed, turning rate, gear, engine speed, throttle; a game from before reads past them)
    r(c.vl || 0), r(c.yr || 0, 1000), c.gear | 0, Math.round((c.rpm || 0) / 50), r(c.thr || 0, 10),
    // (added with the fuel: how full the tank is)
    r(c.fuel ?? 1),
    // (added with the pit crews: where in its stop it is – 1 coming in, 2 standing, 3 leaving, 4 more when it
    // is called in –, how long it has stood, how long the wheels and the whole stop take, whether fuel goes in,
    // and the tyres that go on)
    ({ in: 1, stop: 2, out: 3 }[c.pit.state] || 0) + (c.pit.want ? 4 : 0), c.pit.state === 'stop' ? r(c.pit.t) : 0, r(c.pit.quick || 0, 10), r(c.pit.work || 0, 10), c.pit.fuelling ? 1 : 0, TYRES.indexOf(c.tyre.next)];
}
// at: when the car was there, on this screen's clock (the latest report wins: an older one that comes after it
// came by a slower way, and is let go). Where it is is not set here but carried on from it each tick (sim.js:
// followRemote), except the first time. Says whether it was taken.
export function unpackCar(car, a, at = performance.now()) {
  const [, x, y, h, yaw, v, steer, prog, lap, flags, finishT, tyre, best, stops, wear, vl, yr, gear, rpm, thr, fuel, pit, pitT, quick, work, fuelling, next] = a;
  if (![x, y, h, yaw, v, prog].every(Number.isFinite)) return false;
  if (car.remote && at < car.remote.at) return false;
  const num = (n, d = 0) => (Number.isFinite(n) ? n : d);
  const first = !car.remote, old = car.remote;
  // (prev: the report the car is shown from now – sim.js eases the difference out. Two that came in one
  // frame: the first was never shown from, and is skipped.)
  const prev = old ? (old.fresh ? old.prev : old) : null;
  if (prev) prev.prev = null;
  car.remote = { x, y, h, yaw, v, vl: num(vl), yr: num(yr), prog, at, fresh: !first, prev };
  if (first) { car.x = x; car.y = y; car.h = h; car.yaw = yaw; car.prog = prog; car.netErr = null; }
  car.vl = num(vl); car.yr = num(yr); car.thr = clamp01(num(thr, v > 1 ? 0.6 : 0));
  // (a game from before the gears sends none: about the right note for its speed)
  car.gear = Number.isFinite(gear) ? Math.min(8, Math.max(0, gear | 0)) : Math.min(8, 1 + Math.floor(Math.abs(v) / 11)); car.rpm = Number.isFinite(rpm) ? Math.min(14000, Math.max(0, rpm * 50)) : 6000 + ((Math.abs(v) % 11) / 11) * 6000;
  car.v = v; car.steer = steer; car.lap = lap | 0;
  car.finished = !!(flags & 1); car.boosting = !!(flags & 2); car.drs = !!(flags & 4); car.ot.active = !!(flags & 8); car.aero = flags & 128 ? 1 : 0; car.bot = !!(flags & 256);
  // (a game from before the pit crews says only that it is in the pits)
  const was = car.pit.state;
  car.pit.state = flags & 16 ? ['x', 'in', 'stop', 'out'][pit & 3] || 'x' : '';
  if (Number.isFinite(pit)) {
    car.pit.want = !!(pit & 4); car.pit.quick = num(quick); car.pit.work = num(work); car.pit.fuelling = !!fuelling;
    // (how long it has stood: the sender's clock when the stop begins or the two are far apart, this screen's in between)
    if (car.pit.state === 'stop' && (was !== 'stop' || Math.abs(num(pitT) - car.pit.t) > 0.4)) car.pit.t = num(pitT);
    else if (car.pit.state !== was) car.pit.t = 0;
    if (TYRES[next]) car.tyre.next = TYRES[next];
  }
  car.respawn = flags & 32 ? 0.3 : 0; car.ghost = flags & 64 ? 0.5 : 0;
  car.finishT = finishT || 0; car.tyre.c = TYRES[tyre] || car.tyre.c; car.best = best || 0; car.pit.stops = stops | 0; car.tyre.wear = wear || 0;
  if (Number.isFinite(fuel)) car.fuel = clamp01(fuel);
  return true;
}

// what a host says about who is in the room, cleaned (it is shown on screen)
export function cleanMembers(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_MEMBERS).filter((x) => x && typeof x.id === 'string').map((x) => ({
    id: x.id.slice(0, 12), name: cleanPlayerName(x.name) || 'Racer', color: /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : '#ffffff', host: x.host === true,
    team: cleanTeamName(x.team), number: cleanNumber(x.number), away: x.away === true, owner: x.owner === true,
    pid: typeof x.pid === 'string' && PID.test(x.pid) ? x.pid : '', kh: typeof x.kh === 'string' && /^[0-9a-f]{16}$/.test(x.kh) ? x.kh : '',
  }));
}
// the names a host gave its computer drivers, cleaned
export const cleanAiNames = (list) => (Array.isArray(list) ? list : []).slice(0, 12).map((n) => cleanPlayerName(n));
// How long the room's circuit has been in the making, as a host says it: { ms, run } (run: it still is, and the
// clock goes on from ms; else ms is how long it took – a race is on with it, or over). Only how long, never a time
// of day: the screens' clocks do not agree. null: not said (a host whose game is from before the clock).
export function cleanEdit(e) {
  if (!e || typeof e !== 'object' || !Number.isFinite(e.ms)) return null;
  return { ms: Math.min(864e5, Math.max(0, Math.round(e.ms))), run: e.run === true };
}

export class Room {
  constructor() {
    this.peer = null; this.code = ''; this.isHost = false; this.id = ''; this.key = '';
    this.front = null;               // the host: its place at the broker under the room's code (the room's first host's
                                     // own; a second one for a player who took the room on)
    this.hostPid = ''; this.hostId = '';   // a guest: where the host is, and who
    this.links = new Map();          // host: id → { conn, fast, member, key, v, state, carAt, backAt, out }
    this.conn = null;                // guest: the link to the host (and its fast channel)
    this.fast = null;
    this.members = [];
    this.on = {};                    // members, circuit, start, lights, cars, done, closed, emoji, listed, room, out,
                                     // away, returning, handback (host) · net (guest: 'lost', 'found', 'count', 'yours')
                                     // promoted (this screen hosts now), demoted (another does), newer (a friend's game is newer)
    this.carsIn = new Map();         // host: id → the latest car from each guest { s, t, used, sent }
    this.sendT = 0;
    this.name = ''; this.access = 'private'; this.pass = '';   // the room's name, who can join, the password
    this.city = '';                  // host: the city its circuit is in (for the list)
    this.lobby = null;               // host: its place in the room list
    this.wrong = 0; this.lockedUntil = 0;
    this.clock = new ClockSync();    // guest: the host's clock
    this.raceId = 0;                 // the race on (its seed): a guest back after a new one began is not in it
    this.startMsg = null;            // … how it began (for a player back in it, and for a host who takes it on)
    this.phase = '';                 // host: where the race is
    this.circuitCode = '';
    this.edit = null; this.editAt = 0;   // how long the circuit has been in the making (cleanEdit), and when that was so
    this.lost = false; this.carsAt = 0; this.heardAt = 0; this.rejoining = false; this.byeAt = 0; this.byeSoon = false;
    this.closed = false;
  }
  // 'ok': the Lobby has it (and lists it, unless it is friends only) · 'wait': it is being asked · 'busy': too
  // many rooms from this network · 'none': it cannot be reached
  get listed() { return this.lobby ? this.lobby.state : 'none'; }
  emit(k, ...a) { if (this.on[k]) this.on[k](...a); }
  get open() { return !!this.peer; }
  me_() { return this.members.find((x) => x.id === this.id); }

  // The circuit in the making: the host's clock, which every screen in the room keeps a copy of (to carry on
  // with, should it take the room on). It runs from when the room opens and from each return to the editor after
  // a race, and stops when a race starts (a race again at once keeps the time the circuit took).
  setEdit(e, now = Date.now()) { this.edit = cleanEdit(e); this.editAt = now; }
  editMs(now = Date.now()) { const e = this.edit; return !e ? null : e.run ? e.ms + Math.max(0, now - this.editAt) : e.ms; }
  editNow(now = Date.now()) { return this.edit ? { ms: this.editMs(now), run: this.edit.run } : null; }
  editStart() { this.setEdit({ ms: 0, run: true }); }
  editStop() { if (this.edit?.run) this.setEdit({ ms: this.editMs(), run: false }); }
  // (from a page's saved place: its clock, and the time since it was saved if it ran)
  editFromSaved(s) { const e = cleanEdit(s && s.edit); if (e && e.run) e.ms += Math.max(0, Date.now() - (Number(s.at) || Date.now())); this.setEdit(e); }

  // A new room (saved: one this screen hosted a moment ago – the page was reloaded –, opened again under its code
  // with everyone in it, for them to come back to).
  async host(me, circuit, opts = {}, saved = null) {
    const Peer = await loadPeer();
    if (saved) { this.peer = await openPeer(Peer, PEER_PREFIX + saved.code); this.code = saved.code; }
    else {
      for (let tries = 0; tries < 4; tries++) {
        const code = newCode();
        try { this.peer = await openPeer(Peer, PEER_PREFIX + code); this.code = code; break; }
        catch (e) { if (e.type !== 'unavailable-id') throw e; }
      }
    }
    if (!this.peer) throw new Error('no code');
    if (this.closed) { this.peer.destroy(); throw new Error('closed'); }
    this.front = this.peer;
    this.isHost = true; this.id = saved ? saved.id : 'h'; this.key = saved ? saved.key : newKey();
    this.me = { name: me.name, color: me.color, team: me.team, number: me.number };
    this.hostPid = this.peer.id; this.hostId = this.id;
    const was = saved ? cleanMembers(saved.members) : [];
    this.members = [{ id: this.id, name: cleanPlayerName(me.name) || 'Host', color: me.color, host: true, owner: saved ? !!was.find((x) => x.id === this.id)?.owner : true, team: cleanTeamName(me.team), number: cleanNumber(me.number), pid: this.peer.id, kh: keyHash(this.key) }];
    this.circuitCode = saved ? String(saved.circuit || '') : await encodeCircuit(circuit);
    this.city = String((circuit && circuit.city) || (saved && saved.city) || '');
    const o = saved || opts;
    this.name = cleanRoomName(o.name) || `Room ${this.code}`;
    this.pass = cleanPass(o.pass);
    this.access = ACCESS.includes(o.access) && (o.access !== 'password' || this.pass) ? o.access : 'private';
    if (this.access !== 'password') this.pass = '';
    for (const m of was) if (m.id !== this.id) { m.host = false; this.members.push(m); this.adoptLink(m, 'live'); }
    // (a room opened again – the page was reloaded – is in the editor: its clock goes on, or starts again if a
    // race had stopped it)
    if (saved && saved.edit) this.editFromSaved(saved);
    if (!this.edit?.run) this.editStart();
    this.peer.on('connection', (conn) => this.accept(conn));
    this.keepOnBroker(this.peer);
    this.openLobby();
    this.keepSaved();
    this.emit('members', this.members);
    return this.code;
  }
  // (the room is open now; the list hears of it when the Lobby answers, and the room does not wait)
  openLobby() {
    if (this.lobby || this.closed) return;
    this.lobby = new LobbyLink((state) => this.emit('listed', state));
    this.list();
    this.lobby.open();
  }

  // The room's line in the list (lobby.js sends it on when it has changed). A friends-only room says only
  // that it is there and how many are in it: it counts towards the people online, and is never listed.
  list() {
    if (!this.lobby) return;
    const hidden = this.access === 'private';
    // A manual pin id contains coordinates. Only send those with the
    // circuit itself, never to the public directory.
    const city = hidden || this.city.startsWith('pin-') ? '' : this.city;
    this.lobby.update({ code: this.code, name: hidden ? '' : this.name, players: this.members.length, max: MAX_MEMBERS, locked: this.access === 'password', live: !!this.racing, hidden, city });
  }
  // the host changes who can join, while the room is open (those in it stay; they are told, for their invite links)
  setAccess(access, pass = '') {
    if (!this.isHost || !ACCESS.includes(access)) return false;
    pass = access === 'password' ? cleanPass(pass) : '';
    if (access === 'password' && !pass) return false;
    this.access = access; this.pass = pass; this.wrong = 0; this.lockedUntil = 0;
    this.list();
    this.broadcast({ k: 'room', name: this.name, access, pass });
    return true;
  }

  // A place at the broker, kept: back to it when it is lost, as often as it takes (at once, then after longer and
  // longer waits, up to 5 s). Nobody can reach this screen there meanwhile; those connected are not touched.
  keepOnBroker(peer) {
    if (peer.kept) return;
    peer.kept = true;
    let wait = 300, timer = 0;
    const mine = () => !this.closed && (peer === this.peer || peer === this.front);
    const again = () => { if (mine() && !peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch (e) { console.warn('broker:', e.message); } };
    peer.on('disconnected', () => { if (this.isHost) this.awayAt = Date.now(); clearTimeout(timer); if (mine()) timer = setTimeout(again, wait); wait = Math.min(5000, wait * 2); });
    peer.on('open', () => { wait = 300; });
    // (the room's code is someone else's now: this host was away long enough for the room to go on without it)
    peer.on('error', (e) => { if (e && e.type === 'unavailable-id' && peer === this.front && this.isHost) this.lostFront(); });
    peer.relist = () => { wait = 300; clearTimeout(timer); again(); };
  }
  // The game is in front again (the host was away sending the invite, or the phone slept). A socket that
  // was left sleeping for a while is often dead without saying so: it is dropped for a fresh one. A guest
  // whose connection to the host died meanwhile goes back to it.
  wake(awayMs = 0) {
    if (!this.peer || this.closed) return;
    if (this.peer.relist) this.peer.relist();
    if (!this.isHost) { if (!this.rejoining && !(this.conn && this.conn.open)) this.rejoin(); return; }
    const f = this.front;
    if (awayMs > 4000) this.awayAt = Date.now();
    if (f && !f.disconnected && awayMs > 4000) { try { f.disconnect(); } catch { /* closed */ } }
    if (f && f.relist) f.relist();
    if (!f) this.claimFront();
    // (and its place in the room list, which a host that went silent has lost)
    if (this.lobby) this.lobby.wake(awayMs);
  }

  // ---- the host: who comes in, and what they say ----------------------------------------------------------

  accept(conn) {
    let link = null;
    const take = (m) => {
      if (!m || typeof m !== 'object') return;
      if (m.k === 'hello' && !link) {
        // (this screen hosts nothing – unless the one who asks lost the host, and this screen is next: net.js top)
        if (!this.isHost && !this.takeOnFor(m)) { this.redirect(conn); return; }
        link = this.hello(conn, m);
        return;
      }
      // (what comes over a connection that has since been replaced is not listened to)
      if (link && link.conn === conn && this.isHost) this.fromGuest(link, m);
    };
    conn.on('data', take);
    conn.on('open', () => { if (link && link.fastWanted && !link.fast) link.fast = fastChannel(conn, (m) => { if (link.conn === conn) this.fromGuest(link, m, true); }); });
    const lost = () => { if (this.peer && this.isHost && link && link.conn === conn) this.lostLink(link); };
    conn.on('close', lost);
    conn.on('error', lost);
  }
  // a player of this room, with their key
  knows(m) {
    const x = typeof m.rejoin === 'string' && this.members.find((y) => y.id === m.rejoin);
    return !!(x && x.kh && typeof m.key === 'string' && keyHash(m.key) === x.kh);
  }
  // A player who lost the host was sent here, the next in line: this screen takes the room on, if it has lost the
  // host too. (If it has not, the host is there, and they are sent back to it.)
  takeOnFor(m) {
    if (typeof m.migrate !== 'string' || m.migrate !== this.hostId || !this.knows(m) || !this.peer || this.closed) return false;
    const cut = !this.conn || !this.conn.open || this.rejoining || this.lost || this.byeAt || performance.now() - this.heardAt > 2500;
    if (!cut) return false;
    this.promote();
    return this.isHost;
  }
  redirect(conn) {
    try { conn.send({ k: 'goto', pid: this.hostPid || '' }); } catch { /* gone */ }
    setTimeout(() => { try { conn.close(); } catch { /* gone */ } }, 300);
  }

  hello(conn, m) {
    const refuse = (msg) => { try { conn.send(msg); } catch { /* gone */ } setTimeout(() => { try { conn.close(); } catch { /* gone */ } }, 300); return null; };
    const v = Math.max(0, Math.min(99, m.v | 0)), now = performance.now();
    // A player who took this room on while this screen was away (moved): the room is there now, and this screen
    // goes to it as a player. Only if this screen was away, by its own account (stopped, or off the broker), and
    // nobody is here: else the room never left, and it is the other who comes back.
    if (typeof m.moved === 'string' && PID.test(m.moved)) {
      if (!this.knows({ rejoin: m.from, key: m.key }) || m.from === this.id) return refuse({ k: 'refused', why: 'who' });
      // (this host has the newer game – it was updated –: the one who took the room on updates too, and comes back)
      if (v < PROTO) return refuse({ k: 'refused', why: 'update', v: PROTO });
      const here = [...this.links.values()].some((l) => l.conn && l.conn.open && now - l.seen < 3000);
      if (here || !(Date.now() - (this.awayAt || 0) < AWAY_KEEP)) return refuse({ k: 'goto', pid: this.hostPid });
      refuse({ k: 'ok' });
      this.yieldTo(m.moved, String(m.from));
      return null;
    }
    // Another version of the game. An older one is asked to update and join again (a game from before there were
    // versions knows only 'full'); a newer one waits while this host is asked to update.
    if (v < PROTO) return refuse(v ? { k: 'refused', why: 'update', v: PROTO } : { k: 'full', why: 'update' });
    if (v > PROTO) { this.emit('newer'); return refuse({ k: 'refused', why: 'hostOld', v: PROTO }); }
    const welcome = (link) => {
      link.fastWanted = m.fast === 1;
      link.fast = link.fastWanted && conn.open ? fastChannel(conn, (x) => { if (link.conn === conn) this.fromGuest(link, x, true); }) : null;
      const inRace = this.racing && this.startMsg && this.startMsg.players.some((p) => p.id === link.member.id);
      conn.send({ k: 'welcome', id: link.member.id, key: link.key, members: this.members, circuit: this.circuitCode, racing: !!this.racing, race: this.raceId, phase: this.phase, name: this.name, access: this.access, pass: this.pass, v: PROTO, fast: link.fastWanted ? 1 : 0, edit: this.editNow(), ...(inRace ? { start: this.startMsg } : {}) });
    };
    // A player back over a new connection (theirs had died, or the page was reloaded, or the room has a new host
    // since): their place, their car, as they left them.
    const old = typeof m.rejoin === 'string' ? this.links.get(m.rejoin) : null;
    if (old && typeof m.key === 'string' && (old.key ? m.key === old.key : keyHash(m.key) === old.member.kh)) {
      const was = old.conn;
      old.conn = conn; old.v = v; old.bye = false; old.seen = now; old.key = m.key;
      if (was && was !== conn) try { was.close(); } catch { /* gone */ }
      clearTimeout(old.dropT);
      if (PID.test(conn.peer || '')) old.member.pid = conn.peer;
      welcome(old);
      old.member.away = false;
      this.broadcast({ k: 'members', list: this.members }); this.emit('members', this.members, {});
      this.keepSaved();
      // (the room's own host, back: it is theirs again – now, or when the race is over)
      if (old.member.owner && !this.racing) setTimeout(() => this.handTo(old), 400);
      return old;
    }
    if (this.members.length >= MAX_MEMBERS) return refuse({ k: 'full' });
    // (too many people racing online, says the Lobby: nobody new until there is room again)
    if (this.lobby && this.lobby.full) return refuse({ k: 'full', why: 'online' });
    // A room with a password: only who sends it comes in. (Twenty wrong ones in a row and nobody is
    // let in for a minute, so it cannot be found by trying them all.)
    if (this.access === 'password') {
      const at = Date.now();
      if (at < this.lockedUntil || cleanPass(m.pass) !== this.pass) {
        if (at >= this.lockedUntil && ++this.wrong >= 20) { this.wrong = 0; this.lockedUntil = at + 60000; }
        return refuse({ k: 'refused', why: 'pass' });
      }
      this.wrong = 0;
    }
    const id = 'g' + Math.random().toString(36).slice(2, 8);
    const used = new Set(this.members.map((x) => x.color));
    let color = /^#[0-9a-f]{6}$/i.test(m.color) && !used.has(m.color) ? m.color : null;
    if (!color) color = ['#2f7bff', '#ffd23b', '#22c55e', '#ff8a00', '#a855f7', '#00d1d1', '#ff5fb7', '#ff3b3b'].find((c) => !used.has(c));
    // (a number someone here already races with goes back to the race to give out)
    const number = cleanNumber(m.number);
    const key = newKey();
    const member = { id, name: cleanPlayerName(m.name) || 'Racer', color, team: cleanTeamName(m.team), number: this.members.some((x) => x.number === number) ? undefined : number, pid: PID.test(conn.peer || '') ? conn.peer : '', kh: keyHash(key) };
    // (key: theirs alone, for coming back over a new connection; state: 'live', 'away' – the computer drives their
    // car –, 'back' – counting down to giving it back)
    const link = { conn, fast: null, member, key, v, state: 'live', carAt: 0, backAt: 0, seen: now };
    this.links.set(id, link);
    this.members.push(member);
    // (racing: a race is on; they are in the room and race in the next one)
    welcome(link);
    this.broadcast({ k: 'members', list: this.members });
    this.list();
    this.keepSaved();
    this.emit('members', this.members, { joined: member.name });
    return link;
  }
  // a player whose connection is to come (the room is new to this host): their place is kept for a while
  adoptLink(member, state) {
    const now = performance.now();
    member.away = true;
    const link = { conn: null, fast: null, member, key: null, v: PROTO, state, carAt: now, backAt: 0, seen: now };
    this.links.set(member.id, link);
    link.dropT = setTimeout(() => { if (!link.conn) this.drop(link); }, this.racing ? GRACE_RACE : GRACE_LOBBY);
    return link;
  }

  fromGuest(link, m, fast = false) {
    const id = link.member.id, now = performance.now();
    link.seen = now;
    if (m.k === 'ping' && Number.isFinite(m.a)) { sendFast(link.conn, fast ? link.fast : null, { k: 'pong', a: m.a, b: Math.round(now * 10) / 10 }); return; }
    if (m.k === 'car' && Array.isArray(m.s) && m.s[0] === id && !link.out) {
      link.carAt = now;
      // (a player who was away is back: their car is given back after the countdown, and until then the
      // computer drives it on)
      if (link.state === 'away') this.resume(link);
      if (link.state !== 'live') return;
      // (when it was there, on this clock: as the guest says, unless it is nonsense)
      const t = Number.isFinite(m.t) && Math.abs(now - m.t) < 3000 ? Math.min(now, m.t) : now;
      const prev = this.carsIn.get(id);
      if (prev && t < prev.t) return;
      this.carsIn.set(id, { s: m.s, t, used: false, sent: false });
      return;
    }
    if (fast) return;
    // (out: they have left the race, not the room)
    if (m.k === 'out' && !link.out) { link.out = true; this.carsIn.delete(id); this.emit('out', id); }
    if (m.k === 'back') this.resume(link);
    // (a goodbye that may be a reload: their place is kept a while, as for a lost connection)
    if (m.k === 'bye') { if (m.soon === true) this.lostLink(link); else { link.bye = true; this.drop(link); } }
    if (m.k === 'emoji' && ROOM_EMOJIS.includes(m.e)) { this.broadcast({ k: 'emoji', id, e: m.e }); this.emit('emoji', id, m.e); }
  }

  // A guest's connection died. Their place is kept for a while, and in a race the computer drives their car
  // meanwhile (watch); one who said goodbye is gone now.
  lostLink(link) {
    link.conn = null; link.fast = null;
    if (link.bye) { this.drop(link); return; }
    if (!link.member.away) { link.member.away = true; this.broadcast({ k: 'members', list: this.members }); this.emit('members', this.members, {}); }
    clearTimeout(link.dropT);
    link.dropT = setTimeout(() => { if (!link.conn) this.drop(link); }, this.racing ? GRACE_RACE : GRACE_LOBBY);
  }
  drop(link) {
    const id = link.member.id;
    if (this.links.get(id) !== link) return;
    clearTimeout(link.dropT);
    if (link.conn) try { link.conn.close(); } catch { /* gone */ }
    this.links.delete(id);
    this.members = this.members.filter((x) => x.id !== id);
    this.carsIn.delete(id);
    this.broadcast({ k: 'members', list: this.members });
    this.list();
    this.keepSaved();
    this.emit('members', this.members, { left: link.member.name });
    this.emit('out', id);
  }

  // A player who was away is back (their car came again, or they said so): the countdown, the computer still
  // driving (held). One the host never missed is told to count down on their own screen, where the computer
  // drove while the host was out of reach.
  resume(link) {
    if (link.state === 'away' && this.racing) {
      link.state = 'back'; link.backAt = performance.now() + RESUME_S * 1000;
      if (link.conn && link.conn.open) link.conn.send({ k: 'resume', n: RESUME_S, held: true });
      this.emit('returning', link.member.id);
    } else if (link.state === 'away') link.state = 'live';
    else if (link.state === 'live' && this.racing && link.conn && link.conn.open) link.conn.send({ k: 'resume', n: RESUME_S, held: false });
  }

  // Every frame of a race, on the host: who has gone silent (the computer takes their car), and whose countdown
  // is over (it is theirs again, where the computer left it).
  watch(race, now) {
    // (this screen itself was stopped a while – the host's own phone put away –: nobody was heard meanwhile, and
    // that is no silence of theirs. They get a fresh second and a half.)
    const stalled = this.watchAt && now - this.watchAt > 1000;
    this.watchAt = now;
    if (stalled) for (const link of this.links.values()) if (link.carAt) link.carAt = Math.max(link.carAt, now);
    const on = race.phase === 'lights' || race.phase === 'race';
    for (const link of this.links.values()) {
      if (link.out) continue;
      const id = link.member.id;
      const car = race.cars.find((c) => c.id === id);
      if (!car) continue;
      if (link.state === 'live') {
        if (!on || car.finished || car.local) continue;
        // (silent: nothing for a second and a half; or nothing yet, ten seconds after the start)
        const silent = !link.conn || (link.carAt ? now - link.carAt > AWAY_MS : race.phase === 'race' && race.t - race.raceT0 > 10);
        if (silent) { link.state = 'away'; this.carsIn.delete(id); this.emit('away', id); }
      } else if (link.state === 'back' && now >= link.backAt) {
        if (!car.bot) { link.state = 'live'; continue; }
        if (!link.conn || !link.conn.open || race.phase === 'done') { link.state = 'away'; continue; }
        // (ls: how long it has been on this lap, when the computer began one while it drove)
        link.conn.send({ k: 'yours', s: packCar(car), t: Math.round(now * 10) / 10, ls: Math.round((race.t - car.lapStart) * 1000) / 1000 });
        link.state = 'live'; link.carAt = now + 1000;      // (a moment for its first report to come)
        this.emit('handback', id);
      }
    }
  }

  broadcast(m) { for (const { conn } of this.links.values()) if (conn && conn.open) conn.send(m); }
  broadcastFast(m) {
    const s = JSON.stringify(m);
    for (const { conn, fast } of this.links.values()) sendFast(conn, fast, m, s);
  }

  // ---- the room changes hands ------------------------------------------------------------------------------

  // This screen hosts the room from now on: the host was lost (and this player is the next in line), or the
  // host gave it (take: the room as it had it – the room's own host, back). Everyone else's place is kept while
  // they come; in a race their cars are driven by the computer until they do (watch), the old host's too.
  promote(take = null) {
    if (this.isHost || !this.peer || this.closed) return;
    const was = this.hostId;
    if (take) {
      const list = cleanMembers(take.members);
      if (list.some((x) => x.id === this.id)) this.members = list;
      if (ACCESS.includes(take.access)) { this.access = take.access; this.pass = take.access === 'password' ? cleanPass(take.pass) : ''; }
      this.name = cleanRoomName(take.name) || this.name;
      if (typeof take.circuit === 'string' && take.circuit) this.circuitCode = take.circuit;
      this.city = String(take.city || this.city || '');
      this.setEdit(take.edit);
    }
    this.isHost = true; this.lost = false; this.byeAt = 0; this.attempt = null;
    this.rejoinGen = (this.rejoinGen || 0) + 1; this.rejoining = false;
    const c = this.conn;
    this.conn = null; this.fast = null;
    if (c) setTimeout(() => { try { c.close(); } catch { /* gone */ } }, take ? 300 : 0);
    clearInterval(this.pingT);
    this.hostPid = this.peer.id; this.hostId = this.id;
    this.links.clear(); this.carsIn.clear(); this.watchAt = 0; this.wrong = 0; this.lockedUntil = 0;
    for (const m of this.members) {
      m.host = m.id === this.id;
      if (m.host) { m.away = false; m.pid = this.peer.id; continue; }
      // (in a race, every car is the computer's here until its player is back: from where the old host last had it,
      // as all the others are – nobody keeps what their own screen drove meanwhile)
      this.adoptLink(m, !take && (m.id === was || this.racing) ? 'away' : 'live');
    }
    this.keepOnBroker(this.peer);
    this.emit('promoted', take ? '' : was);
    if (this.racing) for (const l of this.links.values()) if (l.state === 'away') this.emit('away', l.member.id);
    this.emit('members', this.members, {});
    this.keepSaved();
    this.claimFront();
  }

  // The room's code, at the broker: taken over from the old host as soon as it is free (new players and the room
  // list go by it). Until then the room is reached by this screen's own address, which everyone in it knows.
  async claimFront() {
    if (this.front || this.claiming || !this.isHost) return;
    this.claiming = true;
    try {
      const Peer = await loadPeer();
      while (this.isHost && this.peer && !this.front && !this.closed) {
        try {
          const p = await openPeer(Peer, PEER_PREFIX + this.code);
          if (!this.isHost || this.closed || this.front) { p.destroy(); break; }
          this.front = p;
          p.on('connection', (conn) => { if (this.front === p) this.accept(conn); });
          this.keepOnBroker(p);
          this.openLobby();
          break;
        } catch (e) {
          if (e.type === 'unavailable-id') this.tellOld();
          else console.warn('room code:', e.type || e.message);
          await sleep(4000);
        }
      }
    } finally { this.claiming = false; }
  }
  // The room's code is still held – by the old host, maybe: back, and still thinking it hosts. It is told where
  // the room is now (and if it was never away, this screen goes back to it instead).
  tellOld() {
    const peer = this.peer;
    if (!peer || peer.disconnected || peer.destroyed) return;
    let conn;
    try { conn = peer.connect(PEER_PREFIX + this.code, { reliable: true, serialization: 'json' }); } catch { return; }
    const end = setTimeout(() => { try { conn.close(); } catch { /* gone */ } }, 4000);
    conn.on('open', () => conn.send({ k: 'hello', v: PROTO, moved: peer.id, from: this.id, key: this.key }));
    // (it was never away: the room is there, and this screen – and whoever came here – goes back to it)
    // (or it has a newer game: to it, where this screen is asked to update)
    conn.on('data', (m) => {
      if (!m || !this.isHost || this.peer !== peer) return;
      const update = m.k === 'refused' && m.why === 'update';
      if (!update && (m.k !== 'goto' || typeof m.pid !== 'string' || !PID.test(m.pid))) return;
      clearTimeout(end);
      try { conn.close(); } catch { /* gone */ }
      if (update) this.yieldTo(PEER_PREFIX + this.code, '');
      else this.yieldTo(m.pid, this.members.find((x) => x.pid === m.pid)?.id || '');
    });
  }
  // the room's code went to another while this host was away from the broker: the room is there now
  lostFront() { if (this.isHost && !this.closed) this.yieldTo(PEER_PREFIX + this.code, ''); }

  // The room's own host is back in it, and no race is on: it is theirs again.
  giveBack() {
    for (const l of this.links.values()) if (l.member.owner && l.conn && l.conn.open) { setTimeout(() => this.handTo(l), 1000); return; }
  }
  handTo(link) {
    if (!this.isHost || this.racing || this.closed || this.links.get(link.member.id) !== link || !link.conn || !link.conn.open || !PID.test(link.conn.peer || '')) return;
    const pid = link.conn.peer, id = link.member.id;
    for (const m of this.members) m.host = m.id === id;
    link.conn.send({ k: 'take', members: this.members, name: this.name, access: this.access, pass: this.pass, circuit: this.circuitCode, race: this.raceId, city: this.city, edit: this.editNow() });
    this.yieldTo(pid, id, link);
  }

  // This screen hosts no more: the room is another's (pid: where, id: who). Those still here are sent there, and
  // this screen goes there too, as a player, with its key. (told: the one that knows already)
  async yieldTo(pid, id, told = null) {
    if (!this.isHost || this.closed) return;
    this.isHost = false; this.hostPid = pid; this.hostId = id || '';
    for (const m of this.members) { m.host = !!id && m.id === id; if (m.id === this.id) m.away = false; }
    const links = [...this.links.values()];
    this.links.clear(); this.carsIn.clear();
    for (const l of links) {
      clearTimeout(l.dropT);
      if (l !== told && l.conn && l.conn.open) try { l.conn.send({ k: 'moved', pid, id: id || '' }); } catch { /* gone */ }
    }
    if (this.lobby) { this.lobby.close(); this.lobby = null; }
    const front = this.front, own = this.peer;
    this.front = null;
    if (front === own) this.peer = null;
    this.emit('demoted');
    this.emit('members', this.members, {});
    // (the last words a moment to go; then the room's code is let go of, for the new host to take)
    await sleep(400);
    for (const l of links) if (l.conn) try { l.conn.close(); } catch { /* gone */ }
    if (front) try { front.destroy(); } catch { /* gone */ }
    if (this.closed) return;
    if (!this.peer) {
      try { await this.guestPeer(); } catch (e) { console.warn('room:', e.message); if (!this.closed) { this.emit('closed', 'hostLeft'); this.close(); } return; }
    }
    // (and a moment for the new host to be one)
    await sleep(600);
    if (!this.isHost && this.peer && !this.closed) { this.heardAt = performance.now(); this.rejoin(); }
  }

  // ---- a guest: in, and back in when the connection dies ---------------------------------------------------

  // this screen's own place at the broker, as a player (others reach it there, should it take the room on)
  async guestPeer() {
    const Peer = await loadPeer();
    const peer = await openPeer(Peer, PEER_PREFIX + this.code + '-' + Math.random().toString(36).slice(2, 10));
    if (this.closed) { peer.destroy(); throw new Error('closed'); }
    this.peer = peer;
    // (an error while connecting ends that attempt: the host's code not at the broker, the network gone)
    peer.on('error', (e) => { if (this.peer === peer && this.attempt) this.attempt(e); });
    peer.on('connection', (conn) => { if (this.peer === peer) this.accept(conn); });
    this.keepOnBroker(peer);
    return peer;
  }

  async join(code, me, pass = '') {
    code = cleanCode(code);
    if (code.length !== 4) throw new Error('bad code');
    this.code = code; this.isHost = false; this.pass = cleanPass(pass);
    this.me = { name: me.name, color: me.color, team: me.team, number: me.number };
    await this.guestPeer();
    this.hostPid = PEER_PREFIX + code;
    return this.connect({});
  }

  // This page was in the room a moment ago (it was reloaded): back in, as the same player, and into the race if
  // one is on (lateStart, main.js). A screen that hosted the room and finds nobody there opens it again under its
  // code, for the others to come back to; in a race, the next player in line takes it on instead (the race goes on
  // there). Resolves with { circuit } or { hosted: true }.
  async comeBack(s, me) {
    this.code = s.code; this.id = s.id; this.key = s.key; this.pass = cleanPass(s.pass);
    this.me = { name: me.name, color: me.color, team: me.team, number: me.number };
    this.members = cleanMembers(s.members); this.hostId = String(s.hostId || '');
    this.name = cleanRoomName(s.name) || `Room ${s.code}`; this.access = ACCESS.includes(s.access) ? s.access : 'private';
    this.circuitCode = String(s.circuit || '');
    this.editFromSaved(s);
    await this.guestPeer();
    const front = PEER_PREFIX + s.code, tries = [];
    const fatal = (e) => ['update', 'hostOld', 'full', 'online', 'pass'].includes(e.type) || this.closed;
    if (!s.host) {
      if (PID.test(s.hostPid || '') && s.hostPid !== front) tries.push([s.hostPid, '']);
      tries.push([front, '']);
    } else if (s.racing) for (const m of this.members) if (m.id !== s.id && m.pid && !m.away) tries.push([m.pid, s.id]);
    for (const [target, migrate] of tries) {
      if (this.closed) throw new Error('closed');
      try { return { circuit: await this.connect({ resume: true, target, migrate, wait: s.host ? 4000 : 6000 }) }; }
      catch (e) { if (fatal(e)) throw e; console.warn('room, back:', e.type || e.message); }
    }
    if (!s.host) throw new Error('gone');
    // The room was this screen's: open again under its code. (Its old place there may linger a moment after the
    // reload; or another player has taken the room on and holds the code: then to them.)
    for (let k = 0; k < 6 && !this.closed; k++) {
      try { await this.hostAgain(me, s); return { hosted: true }; }
      catch (e) { if (e.type !== 'unavailable-id' || this.closed) throw e; }
      try { return { circuit: await this.connect({ resume: true, target: front, wait: 3000 }) }; }
      catch (e) { if (fatal(e)) throw e; console.warn('room, back:', e.type || e.message); }
      await sleep(1000);
    }
    throw new Error('gone');
  }
  async hostAgain(me, s) {
    const p = this.peer;
    this.peer = null;
    try { await this.host(me, null, {}, s); try { p.destroy(); } catch { /* gone */ } }
    catch (e) { this.peer = p; this.isHost = false; this.front = null; throw e; }
  }

  // A connection to the host, and its welcome. First time: resolves with the circuit. Back after a lost
  // connection (again), or after a reload (resume): with the key the host gave, to be the same player with the
  // same car. (target: where to; migrate: the host this screen lost, when it asks the next in line to take over)
  connect(o = {}) {
    const target = o.target || this.hostPid || PEER_PREFIX + this.code;
    const back = !!(o.again || o.resume);
    return new Promise((resolve, reject) => {
      const conn = this.peer.connect(target, { reliable: true, serialization: 'json' });
      let done = false;
      const fail = (e) => { if (done) return; done = true; clearTimeout(timer); this.attempt = null; try { conn.close(); } catch { /* gone */ } reject(e); };
      const failAs = (type, extra = {}) => fail(Object.assign(new Error(type), { type }, extra));
      const timer = setTimeout(() => failAs('timeout'), o.wait || (o.again ? 5000 : 12000));
      this.attempt = fail;
      conn.on('open', () => conn.send({ k: 'hello', name: this.me.name, color: this.me.color, team: this.me.team, number: this.me.number, pass: this.pass, v: PROTO, fast: 1, ...(back && this.key ? { rejoin: this.id, key: this.key } : {}), ...(o.migrate ? { migrate: o.migrate } : {}) }));
      const take = async (m) => {
        if (!m || typeof m !== 'object') return;
        if (!done) {
          if (m.k === 'full') { failAs(m.why === 'online' ? 'online' : m.why === 'update' ? 'update' : 'full'); return; }
          // (the room has a password, and ours was not it; or another version of the game)
          if (m.k === 'refused') { failAs(m.why === 'update' || m.why === 'hostOld' ? m.why : m.why === 'pass' ? 'pass' : 'refused'); return; }
          // (not the host: it says where the host is)
          if (m.k === 'goto') { failAs('goto', { pid: typeof m.pid === 'string' && PID.test(m.pid) ? m.pid : '' }); return; }
          if (m.k !== 'welcome') return;
          // (this screen took the room on meanwhile, or left it)
          if (this.isHost || this.closed) { failAs('closed'); return; }
          // (a host whose game is older than this one – from before versions, even: it is asked to update)
          if (!((Number(m.v) || 0) >= PROTO)) { failAs('hostOld', { legacy: !m.v }); return; }
          done = true; clearTimeout(timer); this.attempt = null;
          const same = back && String(m.id) === this.id;
          const old = this.conn;
          this.conn = conn; this.fast = m.fast === 1 ? fastChannel(conn, (x) => this.fromHost(conn, x, true)) : null;
          if (old && old !== conn) try { old.close(); } catch { /* gone */ }
          this.id = String(m.id); this.key = typeof m.key === 'string' ? m.key : ''; this.hostV = Math.max(0, m.v | 0);
          this.hostPid = PID.test(conn.peer || '') ? conn.peer : target;
          this.members = cleanMembers(m.members);
          this.hostId = this.members.find((x) => x.host)?.id || '';
          this.name = cleanRoomName(m.name) || `Room ${this.code}`;
          this.access = ACCESS.includes(m.access) ? m.access : 'private';
          if (typeof m.pass === 'string' && m.pass) this.pass = cleanPass(m.pass);
          if (this.access !== 'password') this.pass = '';
          if (typeof m.circuit === 'string') this.circuitCode = m.circuit;
          this.setEdit(m.edit);
          this.heardAt = performance.now(); this.byeAt = 0;
          this.startPings();
          const racing = m.racing === true, raceId = Number(m.race) || 0;
          if (!o.again) {
            this.racing = racing; this.raceId = raceId;
            // (back after a reload, in a race that is still on: into it, late – main.js)
            const start = m.start && typeof m.start === 'object' && Array.isArray(m.start.players) ? m.start : null;
            this.lateStart = same && racing && start && ['grid', 'lights', 'race'].includes(m.phase) ? { ...start, phase: m.phase } : null;
            if (start) this.startMsg = start;
            this.keepSaved();
            const circuit = await hostsCircuit(m.circuit).catch(() => null);
            resolve(circuit);
            this.emit('members', this.members);
            return;
          }
          this.keepSaved();
          resolve(true);
          this.emit('members', this.members, {});
          // Back in. The race this screen is in is still on: say so (the host counts down and gives the car back).
          // It is over, or another has begun, or the host did not know us any more: back to the room (and a race
          // that is on now is the next one's to join).
          if (this.racing && same && racing && raceId === this.raceId) { this.found(); return; }
          const was = this.racing;
          this.lost = false; this.racing = racing;
          this.emit('net', 'found');
          if (was) this.emit('back');
          const c = await hostsCircuit(m.circuit).catch(() => null);
          if (c) this.emit('circuit', c);
          return;
        }
        if (conn === this.conn) await this.fromHost(conn, m, false);
      };
      // One after the other, in the order they were sent: a circuit takes a moment to unpack, and the start
      // that comes right behind it must find that circuit there, not the one before.
      let line = Promise.resolve();
      conn.on('data', (m) => { line = line.then(() => take(m)).catch((e) => console.warn('room:', e)); });
      const closed = () => { failAs('closed'); if (conn === this.conn && this.peer && !this.isHost) this.hostGone(); };
      conn.on('close', closed);
      conn.on('error', closed);
    });
  }

  async fromHost(conn, m, fast) {
    if (!m || typeof m !== 'object' || conn !== this.conn) return;
    const now = performance.now();
    this.heardAt = now;
    if (m.k === 'pong') { this.clock.sample(m.a, m.b, now); return; }
    if (m.k === 'cars' && Array.isArray(m.list)) {
      // (when each was there, on this screen's clock: a host from before says nothing, and that is now)
      const ts = Array.isArray(m.ts) ? m.ts : [];
      const at = m.list.map((_, i) => (this.clock.ok && Number.isFinite(ts[i]) ? this.clock.toLocal(ts[i], now) : now));
      this.carsAt = now;
      if (this.lost) this.found();
      this.emit('cars', m.list, m, at);
      return;
    }
    if (fast) return;
    if (m.k === 'members') { const list = cleanMembers(m.list), before = new Set(this.members.map((x) => x.id)); this.members = list; const j = list.find((x) => !before.has(x.id)); this.emit('members', this.members, j ? { joined: j.name } : {}); }
    if (m.k === 'circuit' && typeof m.code === 'string') { this.circuitCode = m.code; const c = await hostsCircuit(m.code).catch(() => null); if (c) this.emit('circuit', c); }
    if (m.k === 'room' && ACCESS.includes(m.access)) { this.name = cleanRoomName(m.name) || this.name; this.access = m.access; this.pass = m.access === 'password' ? cleanPass(m.pass) : ''; this.emit('room'); }
    if (m.k === 'start') { this.racing = true; this.raceId = Number(m.seed) || 0; this.startMsg = { seed: m.seed, players: Array.isArray(m.players) ? m.players : [], aiNames: m.aiNames }; this.setEdit(m.edit); this.lost = false; this.carsAt = 0; this.emit('start', m); }
    if (m.k === 'lights') this.emit('lights');
    if (m.k === 'done') { this.racing = false; this.emit('done'); }
    if (m.k === 'emoji' && ROOM_EMOJIS.includes(m.e)) this.emit('emoji', String(m.id), m.e);
    if (m.k === 'back') { this.racing = false; this.lost = false; this.setEdit(m.edit); this.emit('back'); }
    // The host is going: now (the next in line takes the room on), or maybe only for a moment (a reload: it is
    // waited for a few seconds first).
    if (m.k === 'bye') { this.byeAt = now; this.byeSoon = m.soon === true; this.hostGone(); return; }
    // the room has another host now: to it
    if (m.k === 'moved' && typeof m.pid === 'string' && PID.test(m.pid)) {
      this.hostPid = m.pid; this.hostId = String(m.id || '');
      for (const x of this.members) x.host = !!this.hostId && x.id === this.hostId;
      this.hostGone();
      return;
    }
    // the room is this screen's to host (it is its own host's, given back)
    if (m.k === 'take') { this.promote(m); return; }
    // the countdown before this screen drives its car again, and the car (net, in main.js and racer.js)
    if (m.k === 'resume' && this.racing) this.emit('net', 'count', { n: Math.max(1, Math.min(9, m.n | 0 || RESUME_S)), held: m.held === true });
    if (m.k === 'yours' && this.racing && Array.isArray(m.s) && m.s[0] === this.id) {
      const at = this.clock.ok && Number.isFinite(m.t) ? this.clock.toLocal(m.t, now) : now;
      const num = (v, d) => (Number.isFinite(v) ? v : d);
      this.emit('net', 'yours', { a: m.s, at, lapIn: Math.max(0, num(m.ls, 0)) });
    }
  }
  // the connection to the host is no more: back to it, or to where the room is now
  hostGone() {
    const c = this.conn;
    this.conn = null; this.fast = null;
    if (c) try { c.close(); } catch { /* gone */ }
    if (this.peer && !this.isHost && !this.closed) this.rejoin();
  }

  // Ask the host the time, now and then (and a few times at once, at first). A host that has said nothing at all
  // for a while is not there any more: the connection is made anew (rejoin).
  startPings() {
    clearInterval(this.pingT);
    const ping = () => { if (this.conn && this.conn.open) sendFast(this.conn, this.fast, { k: 'ping', a: Math.round(performance.now() * 10) / 10 }); };
    for (let k = 0; k < 4; k++) setTimeout(ping, 150 + k * 250);
    this.pingAt = performance.now();
    this.pingT = setInterval(() => {
      const now = performance.now();
      // (this screen itself was stopped a while: that is nobody's silence)
      if (now - this.pingAt > 3000 && this.heardAt) this.heardAt = now;
      this.pingAt = now;
      ping();
      if (!this.rejoining && !this.isHost && this.conn && this.heardAt && now - this.heardAt > DEAD_MS) this.hostGone();
    }, PING_EVERY);
  }

  // This screen has heard nothing of the race from the host for a while: the computer drives this car until it
  // does (main.js, racer.js). Heard again: the host is told, and gives the word to drive again.
  setLost(on) {
    if (this.lost === on) return;
    this.lost = on; this.lostAt = on ? performance.now() : 0;
    this.emit('net', on ? 'lost' : 'found', on ? { at: this.carsAt } : {});
  }
  found() {
    this.setLost(false);
    if (!this.racing) return;
    if (this.conn && this.conn.open) this.conn.send({ k: 'back' });
  }

  // the first player in the room's list who is still in it, the host lost aside (and those that could not be reached)
  successor(skip = new Set()) {
    return this.members.find((m) => m.id !== this.hostId && !m.away && !skip.has(m.id) && (m.id === this.id || m.pid)) || null;
  }

  // The connection to the host died: back to it, as often as it takes, for a minute (the broker first, if this
  // screen lost that too). A host that said goodbye, or that has been silent for a while and cannot be reached,
  // is gone: the room goes on with the next player in line (this one, maybe: promote). One that is told where the
  // host is now (goto, moved) goes there.
  async rejoin() {
    if (this.rejoining || !this.peer || this.isHost || this.closed) return;
    this.rejoining = true;
    const gen = this.rejoinGen = (this.rejoinGen || 0) + 1;
    if (this.racing) this.setLost(true); else this.emit('net', 'lost');
    const peer = this.peer, skip = new Set();
    let until = Date.now() + 60000, host = this.hostPid, fails = 0, nextFails = 0, nextId = '', missing = false;
    const mine = () => this.peer === peer && !this.isHost && !this.closed && gen === this.rejoinGen;
    while (mine() && Date.now() < until) {
      // (sent somewhere else meanwhile: a fresh minute there)
      if (this.hostPid !== host) { host = this.hostPid; fails = 0; missing = false; until = Date.now() + 60000; }
      // Gone: it said so; or it has been silent a while and could not be reached (fails: tries that failed while
      // this screen had the broker). This screen takes the room on itself only when the host is not at the broker
      // any more, or after longer: it may be this screen that was cut off.
      const quiet = performance.now() - (this.heardAt || 0), next = this.successor(skip), self = !next || next.id === this.id;
      const gone = this.byeAt ? !this.byeSoon || performance.now() - this.byeAt > SOON_MS : fails >= 1 && quiet > MIGRATE_MS && (!self || missing || quiet > SELF_MS);
      let target = this.hostPid, migrate = '';
      if (gone) {
        if (self) { this.rejoining = false; this.promote(); return; }
        if (next.id !== nextId) { nextId = next.id; nextFails = 0; }
        target = next.pid; migrate = this.hostId;
      }
      try {
        if (peer.disconnected && !peer.destroyed) {
          try { peer.reconnect(); } catch { /* trying again below */ }
          await new Promise((ok) => { const t = setTimeout(ok, 5000); peer.once('open', () => { clearTimeout(t); ok(); }); });
        }
        if (!mine()) break;
        await this.connect({ again: true, target, migrate });
        if (gen === this.rejoinGen) this.rejoining = false;
        return;
      } catch (e) {
        if (!mine()) break;
        console.warn('room, again:', e.type || e.message);
        // (the room plays a newer version now – its host updated –: this screen is asked to, and goes back in after)
        if (e.type === 'update') { this.rejoining = false; this.save(); this.emit('update'); return; }
        // (… or an older one: its host is asked to update, and is waited for)
        if (e.type === 'hostOld') { await sleep(2500); continue; }
        if (e.type === 'goto') {
          // (the one asked is not the host, and says who is: there – unless that is where this screen just failed)
          if (e.pid && e.pid !== peer.id && e.pid !== target) { this.hostPid = e.pid; this.hostId = this.members.find((x) => x.pid === e.pid)?.id || this.hostId; this.byeAt = 0; this.heardAt = performance.now(); }
          else if (migrate && ++nextFails >= 3) skip.add(nextId);
        } else if (migrate) { if (++nextFails >= 2) skip.add(nextId); }
        else if (!peer.disconnected) { fails++; missing = e.type === 'peer-unavailable'; }
        await sleep(e.type === 'goto' ? 1000 : 1500);
      }
    }
    if (gen !== this.rejoinGen) return;
    this.rejoining = false;
    if (mine()) { this.emit('closed', 'hostLeft'); this.close(); }
  }

  // ---- the host's side of a race ------------------------------------------------

  async setCircuit(c) {
    if (!this.isHost) return;
    this.circuitCode = await encodeCircuit(c);
    this.broadcast({ k: 'circuit', code: this.circuitCode });
    if (this.city !== c.city) { this.city = String(c.city || ''); this.list(); }
  }
  startRace(seed, players, aiNames = []) {
    this.racing = true; this.raceId = Number(seed) || 0; this.carsIn.clear(); this.phase = 'grid';
    this.startMsg = { seed, players, aiNames };
    this.editStop();
    for (const l of this.links.values()) { l.out = false; l.state = 'live'; l.carAt = 0; }
    this.broadcast({ k: 'start', seed, players, aiNames, edit: this.editNow() });
    this.list();
  }
  // a guest, out of the race but still in the room (back in the editor): the host's computer drives their car on
  leaveRace() { if (!this.isHost && this.conn?.open) this.conn.send({ k: 'out' }); this.lost = false; }
  lights() { this.broadcast({ k: 'lights' }); }
  done() { this.racing = false; this.broadcast({ k: 'done' }); this.list(); this.giveBack(); }
  backToLobby() { this.racing = false; this.editStart(); this.broadcast({ k: 'back', edit: this.editNow() }); this.list(); this.giveBack(); }
  emoji(e) { if (!ROOM_EMOJIS.includes(e)) return; if (this.isHost) { this.broadcast({ k: 'emoji', id: this.id, e }); this.emit('emoji', this.id, e); } else if (this.conn?.open) this.conn.send({ k: 'emoji', e }); }

  // every frame of a race: send what this screen drives, take in the others
  tick(dt, race) {
    if (!race) return;
    const now = performance.now();
    this.phase = race.phase;
    if (this.isHost) {
      // (what guests sent, once, as it comes: from when it was there, it is carried on to now: sim.js)
      for (const [id, e] of this.carsIn) {
        if (e.used) continue;
        e.used = true;
        const car = race.cars.find((c) => c.id === id);
        if (car && !car.local) unpackCar(car, e.s, e.t);
      }
      this.watch(race, now);
    } else if (this.conn) {
      // (the host silent in a race: the computer drives this car; nothing at all for a while: a new connection.
      // A while in which this screen itself was stopped is not the host's silence.)
      if (this.tickAt && now - this.tickAt > 1000) { if (this.carsAt) this.carsAt = now; if (this.heardAt) this.heardAt = now; this.clock.reset(); this.startPings(); }
      this.tickAt = now;
      if (!this.lost && this.racing && this.carsAt && (race.phase === 'race' || race.phase === 'lights') && now - this.carsAt > LOST_MS) this.setLost(true);
      if (this.lost && !this.rejoining && this.heardAt && now - this.heardAt > DEAD_MS) this.hostGone();
    }
    this.sendT += dt;
    if (this.sendT < SEND_EVERY) return;
    this.sendT = 0;
    if (this.isHost) {
      // this screen's cars, and the guests' that came since the last time, each with when it was there
      const list = [], ts = [], t = Math.round(now * 10) / 10;
      for (const c of race.cars) if (c.local) { list.push(packCar(c)); ts.push(t); }
      for (const e of this.carsIn.values()) if (!e.sent) { e.sent = true; list.push(e.s); ts.push(Math.round(e.t * 10) / 10); }
      // (rt: how long the race has been on, for a screen that was stopped a while and is behind: main.js)
      this.broadcastFast({ k: 'cars', list, ts, phase: race.phase, sc: race.sc, ...(race.phase === 'race' ? { rt: Math.round((race.t - race.raceT0) * 1000) / 1000 } : {}) });
    } else if (this.conn && this.conn.open) {
      const me = race.cars.find((c) => c.id === this.id);
      if (me && me.local) sendFast(this.conn, this.fast, { k: 'car', s: packCar(me), ...(this.clock.ok ? { t: Math.round(this.clock.toHost(now) * 10) / 10 } : {}) });
    }
  }

  // ---- this page's place in the room, kept over a reload ---------------------------------------------------

  // (left: the page is going – a reload –; a copy of the tab, made while this page was in the room, has no such mark)
  save(left = false) {
    if (this.closed || !this.code || !this.id || !this.key) return;
    const s = { code: this.code, id: this.id, key: this.key, pass: this.pass, host: this.isHost, hostPid: this.hostPid, hostId: this.hostId, members: this.members, name: this.name, access: this.access, city: this.city, circuit: this.circuitCode, racing: !!this.racing, race: this.raceId, cid: this.cid, edit: this.editNow(), at: Date.now(), ...(left ? { left: true } : {}) };
    try { sessionStorage.setItem(SESSION, JSON.stringify(s)); } catch { /* storage full or unavailable */ }
  }
  // (now, and every few seconds while in the room: a page reloaded later than a few minutes on starts afresh.
  // And every second, whether this screen was stopped meanwhile – a phone put away –: a host that was is the one
  // that was away, should the room have gone on without it.)
  keepSaved() {
    this.save();
    if (!this.saveT && !this.closed) {
      let n = 0;
      this.beatAt = Date.now();
      this.saveT = setInterval(() => {
        const now = Date.now();
        if (now - this.beatAt > 3000 && this.isHost) this.awayAt = now;
        this.beatAt = now;
        if (++n % 5 === 0) this.save();
      }, 1000);
    }
  }

  // Out of the room. soon: maybe only for a moment – the page is going, and may be a reload –: the others keep this
  // player's place a while (and the room's host is waited for), and this page keeps it for when it is back.
  close(soon = false) {
    const p = this.peer, f = this.front;
    clearInterval(this.pingT); clearInterval(this.saveT); this.saveT = 0;
    if (this.lobby) { this.lobby.close(); this.lobby = null; }
    // (goodbye, so the others know at once that this was no lost connection: best done, never waited for)
    const bye = { k: 'bye', ...(soon ? { soon: true } : {}) };
    try { if (this.isHost) this.broadcast(bye); else if (this.conn && this.conn.open) this.conn.send(bye); } catch { /* gone */ }
    if (soon) this.save(true); else if (this.id) forgetRoom(this.code, this.id);
    this.closed = true;
    for (const l of this.links.values()) clearTimeout(l.dropT);
    this.peer = null; this.front = null; this.racing = false; this.attempt = null;
    this.links.clear(); this.conn = null; this.fast = null; this.members = [];
    for (const x of new Set([p, f])) if (x) setTimeout(() => { try { x.destroy(); } catch { /* gone */ } }, 100);
  }

  inviteUrl() {
    const u = new URL(location.href);
    // (a room with a password: the link carries it, so who gets the invite is not asked for it)
    u.hash = 'room=' + this.code + (this.access === 'password' && this.pass ? '&pass=' + encodeURIComponent(this.pass) : '');
    u.search = '';
    return u.toString();
  }
}
