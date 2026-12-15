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
// on their own screen and tells the host where it is ~15 times a second; the
// host tells everybody where every car is.
//
// Messages are JSON over PeerJS's reliable channel:
//   guest → host  hello {name, color, pass}   car {s}   out   emoji {e}
//   host → guest  welcome {id, members, circuit, racing, name, access}  members {list}  circuit {code}
//                 room {name, access, pass}  start {seed, players}  lights  cars {list, phase}  done  back
//                 emoji {id, e}  full {why}  refused {why}
//
// The broker is only the matchmaker: it is needed while someone joins, and a phone drops it whenever the
// game is not in front (the host has gone to WhatsApp to send the invite). So losing it never ends a
// room: the players already in stay connected to each other, and the host goes back to it by itself.
import { cleanPlayerName, cleanTeamName, cleanNumber, cleanRoomName } from './names.js?v=28c2355.12150847';
import { iceServers } from './cloud.js?v=28c2355.12150847';
import { LobbyLink } from './lobby.js?v=28c2355.12150847';
import { encodeCircuit, decodeCircuit } from './circuit.js?v=28c2355.12150847';
import { COMPOUNDS } from './rules.js?v=28c2355.12150847';

const PEERJS_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';
const PEERJS_SRI = 'sha384-x0YgkOr/3UOZP2CRDxGW9e0Q+2Qjyr3uJrm4xU32Y7ZCNAo7Cc7bjhrZMi/dwczu';
const PEER_PREFIX = 'circuitmaker-v1-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const MAX_MEMBERS = 8;
export const ACCESS = ['public', 'password', 'private'];
export const cleanPass = (p) => String(p ?? '').trim().slice(0, 20);
// all that players can say to each other (a host passes nothing else on)
export const ROOM_EMOJIS = ['👍', '😂', '😮', '🏁', '❤️'];
const SEND_EVERY = 1 / 15;
const TYRES = Object.keys(COMPOUNDS);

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

const clamp01 = (v) => Math.min(1, Math.max(0, v));
// a car as a short array, and back
export function packCar(c) {
  const flags = (c.finished ? 1 : 0) | (c.boosting ? 2 : 0) | (c.drs ? 4 : 0) | (c.ot.active ? 8 : 0) | (c.pit.state ? 16 : 0) | (c.respawn > 0 ? 32 : 0) | (c.ghost > 0 ? 64 : 0) | ((c.aero || 0) > 0.5 ? 128 : 0);
  const r = (v, k = 100) => Math.round(v * k) / k;
  return [c.id, r(c.x), r(c.y), r(c.h), r(c.yaw, 1000), r(c.v), r(c.steer), r(c.prog), c.lap, flags, r(c.finishT), TYRES.indexOf(c.tyre.c), r(c.best), c.pit.stops, r(c.tyre.wear),
    // (added with the tyre model: sideways speed, turning rate, gear, engine speed, throttle; a game from before reads past them)
    r(c.vl || 0), r(c.yr || 0), c.gear | 0, Math.round((c.rpm || 0) / 50), r(c.thr || 0, 10),
    // (added with the fuel: how full the tank is)
    r(c.fuel ?? 1),
    // (added with the pit crews: where in its stop it is – 1 coming in, 2 standing, 3 leaving, 4 more when it
    // is called in –, how long it has stood, how long the wheels and the whole stop take, whether fuel goes in,
    // and the tyres that go on)
    ({ in: 1, stop: 2, out: 3 }[c.pit.state] || 0) + (c.pit.want ? 4 : 0), c.pit.state === 'stop' ? r(c.pit.t) : 0, r(c.pit.quick || 0, 10), r(c.pit.work || 0, 10), c.pit.fuelling ? 1 : 0, TYRES.indexOf(c.tyre.next)];
}
export function unpackCar(car, a) {
  const [, x, y, h, yaw, v, steer, prog, lap, flags, finishT, tyre, best, stops, wear, vl, yr, gear, rpm, thr, fuel, pit, pitT, quick, work, fuelling, next] = a;
  if (![x, y, h, yaw, v, prog].every(Number.isFinite)) return;
  const num = (n, d = 0) => (Number.isFinite(n) ? n : d);
  car.remote = { x, y, h, yaw, v, vl: num(vl), at: performance.now() };
  car.vl = num(vl); car.yr = num(yr); car.thr = clamp01(num(thr, v > 1 ? 0.6 : 0));
  // (a game from before the gears sends none: about the right note for its speed)
  car.gear = Number.isFinite(gear) ? Math.min(8, Math.max(0, gear | 0)) : Math.min(8, 1 + Math.floor(Math.abs(v) / 11)); car.rpm = Number.isFinite(rpm) ? Math.min(14000, Math.max(0, rpm * 50)) : 6000 + ((Math.abs(v) % 11) / 11) * 6000;
  car.v = v; car.steer = steer; car.prog = prog; car.lap = lap | 0;
  car.finished = !!(flags & 1); car.boosting = !!(flags & 2); car.drs = !!(flags & 4); car.ot.active = !!(flags & 8); car.aero = flags & 128 ? 1 : 0;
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
}

// what a host says about who is in the room, cleaned (it is shown on screen)
export function cleanMembers(list) {
  return (Array.isArray(list) ? list : []).slice(0, MAX_MEMBERS).filter((x) => x && typeof x.id === 'string').map((x) => ({
    id: x.id.slice(0, 12), name: cleanPlayerName(x.name) || 'Racer', color: /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : '#ffffff', host: x.host === true,
    team: cleanTeamName(x.team), number: cleanNumber(x.number),
  }));
}
// the names a host gave its computer drivers, cleaned
export const cleanAiNames = (list) => (Array.isArray(list) ? list : []).slice(0, 12).map((n) => cleanPlayerName(n));

export class Room {
  constructor() {
    this.peer = null; this.code = ''; this.isHost = false; this.id = '';
    this.links = new Map();          // host: id → { conn, member }
    this.conn = null;                // guest: the link to the host
    this.members = [];
    this.on = {};                    // members, circuit, start, lights, cars, done, closed, emoji, status
    this.carsIn = new Map();         // host: latest packed car from each guest
    this.sendT = 0;
    this.name = ''; this.access = 'private'; this.pass = '';   // the room's name, who can join, the password
    this.city = '';                  // host: the city its circuit is in (for the list)
    this.lobby = null;               // host: its place in the room list
    this.wrong = 0; this.lockedUntil = 0;
  }
  // 'ok': the Lobby has it (and lists it, unless it is friends only) · 'wait': it is being asked · 'busy': too
  // many rooms from this network · 'none': it cannot be reached
  get listed() { return this.lobby ? this.lobby.state : 'none'; }
  emit(k, ...a) { if (this.on[k]) this.on[k](...a); }
  get open() { return !!this.peer; }

  async host(me, circuit, opts = {}) {
    const Peer = await loadPeer();
    for (let tries = 0; tries < 4; tries++) {
      const code = newCode();
      try { this.peer = await openPeer(Peer, PEER_PREFIX + code); this.code = code; break; }
      catch (e) { if (e.type !== 'unavailable-id') throw e; }
    }
    if (!this.peer) throw new Error('no code');
    this.isHost = true; this.id = 'h';
    this.members = [{ id: 'h', name: cleanPlayerName(me.name) || 'Host', color: me.color, host: true, team: cleanTeamName(me.team), number: cleanNumber(me.number) }];
    this.circuitCode = await encodeCircuit(circuit);
    this.city = String(circuit.city || '');
    this.name = cleanRoomName(opts.name) || `Room ${this.code}`;
    this.pass = cleanPass(opts.pass);
    this.access = ACCESS.includes(opts.access) && (opts.access !== 'password' || this.pass) ? opts.access : 'private';
    if (this.access !== 'password') this.pass = '';
    this.peer.on('connection', (conn) => this.accept(conn));
    this.stayListed();
    // (the room is open now; the list hears of it when the Lobby answers, and the room does not wait)
    this.lobby = new LobbyLink((state) => this.emit('listed', state));
    this.list();
    this.lobby.open();
    this.emit('members', this.members);
    return this.code;
  }

  // The room's line in the list (lobby.js sends it on when it has changed). A friends-only room says only
  // that it is there and how many are in it: it counts towards the people online, and is never listed.
  list() {
    if (!this.lobby) return;
    const hidden = this.access === 'private';
    this.lobby.update({ code: this.code, name: hidden ? '' : this.name, players: this.members.length, max: MAX_MEMBERS, locked: this.access === 'password', live: !!this.racing, hidden, city: hidden ? '' : this.city });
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

  // The host, off the broker: back to it, under the same code, as often as it takes (at once, then after
  // longer and longer waits, up to 5 s). Nobody can join while it is away; those in the room are not touched.
  stayListed() {
    const peer = this.peer;
    let wait = 300;
    const again = () => { if (this.peer === peer && !peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch (e) { console.warn('broker:', e.message); } };
    peer.on('disconnected', () => { clearTimeout(this.listT); this.listT = setTimeout(again, wait); wait = Math.min(5000, wait * 2); });
    peer.on('open', () => { wait = 300; });
    this.relist = () => { wait = 300; clearTimeout(this.listT); again(); };
  }
  // The game is in front again (the host was away sending the invite, or the phone slept). A socket that
  // was left sleeping for a while is often dead without saying so: it is dropped for a fresh one.
  wake(awayMs = 0) {
    const peer = this.peer;
    if (!this.isHost || !peer || peer.destroyed) return;
    if (!peer.disconnected && awayMs > 4000) { try { peer.disconnect(); } catch { /* closed */ } }
    if (this.relist) this.relist();
    // (and its place in the room list, which a host that went silent has lost)
    if (this.lobby) this.lobby.wake(awayMs);
  }

  accept(conn) {
    let link = null;
    conn.on('data', async (m) => {
      if (!m || typeof m !== 'object') return;
      if (m.k === 'hello' && !link) {
        if (this.members.length >= MAX_MEMBERS) { conn.send({ k: 'full' }); setTimeout(() => conn.close(), 300); return; }
        // (too many people racing online, says the Lobby: nobody new until there is room again)
        if (this.lobby && this.lobby.full) { conn.send({ k: 'full', why: 'online' }); setTimeout(() => conn.close(), 300); return; }
        // A room with a password: only who sends it comes in. (Twenty wrong ones in a row and nobody is
        // let in for a minute, so it cannot be found by trying them all.)
        if (this.access === 'password') {
          const now = Date.now();
          if (now < this.lockedUntil || cleanPass(m.pass) !== this.pass) {
            if (now >= this.lockedUntil && ++this.wrong >= 20) { this.wrong = 0; this.lockedUntil = now + 60000; }
            conn.send({ k: 'refused', why: 'pass' }); setTimeout(() => conn.close(), 300); return;
          }
          this.wrong = 0;
        }
        const id = 'g' + Math.random().toString(36).slice(2, 8);
        const used = new Set(this.members.map((x) => x.color));
        let color = /^#[0-9a-f]{6}$/i.test(m.color) && !used.has(m.color) ? m.color : null;
        if (!color) color = ['#2f7bff', '#ffd23b', '#22c55e', '#ff8a00', '#a855f7', '#00d1d1', '#ff5fb7', '#ff3b3b'].find((c) => !used.has(c));
        // (a number someone here already races with goes back to the race to give out)
        const number = cleanNumber(m.number);
        const member = { id, name: cleanPlayerName(m.name) || 'Racer', color, team: cleanTeamName(m.team), number: this.members.some((x) => x.number === number) ? undefined : number };
        link = { conn, member };
        this.links.set(id, link);
        this.members.push(member);
        // (racing: a race is on; they are in the room and race in the next one)
        conn.send({ k: 'welcome', id, members: this.members, circuit: this.circuitCode, racing: !!this.racing, name: this.name, access: this.access });
        this.broadcast({ k: 'members', list: this.members });
        this.list();
        this.emit('members', this.members, { joined: member.name });
        return;
      }
      if (!link) return;
      if (m.k === 'car' && Array.isArray(m.s) && m.s[0] === link.member.id && !link.out) this.carsIn.set(link.member.id, m.s);
      // (out: they have left the race, not the room)
      if (m.k === 'out' && !link.out) { link.out = true; this.carsIn.delete(link.member.id); this.emit('out', link.member.id); }
      if (m.k === 'emoji' && ROOM_EMOJIS.includes(m.e)) { this.broadcast({ k: 'emoji', id: link.member.id, e: m.e }); this.emit('emoji', link.member.id, m.e); }
    });
    const gone = () => {
      if (!link) return;
      this.links.delete(link.member.id);
      this.members = this.members.filter((x) => x.id !== link.member.id);
      this.carsIn.delete(link.member.id);
      this.broadcast({ k: 'members', list: this.members });
      this.list();
      this.emit('members', this.members, { left: link.member.name });
      this.emit('out', link.member.id);
      link = null;
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  broadcast(m) { for (const { conn } of this.links.values()) if (conn.open) conn.send(m); }

  async join(code, me, pass = '') {
    code = cleanCode(code);
    if (code.length !== 4) throw new Error('bad code');
    const Peer = await loadPeer();
    this.peer = await openPeer(Peer, PEER_PREFIX + code + '-' + Math.random().toString(36).slice(2, 10));
    this.code = code; this.isHost = false; this.pass = cleanPass(pass);
    return new Promise((resolve, reject) => {
      const conn = this.peer.connect(PEER_PREFIX + code, { reliable: true, serialization: 'json' });
      this.conn = conn;
      const timer = setTimeout(() => { reject(new Error('timeout')); this.close(); }, 12000);
      conn.on('open', () => conn.send({ k: 'hello', name: me.name, color: me.color, team: me.team, number: me.number, pass: this.pass }));
      const take = async (m) => {
        if (!m || typeof m !== 'object') return;
        if (m.k === 'full') { clearTimeout(timer); reject(Object.assign(new Error('full'), { type: m.why === 'online' ? 'online' : 'full' })); this.close(); return; }
        // (the room has a password, and ours was not it)
        if (m.k === 'refused') { clearTimeout(timer); reject(Object.assign(new Error('refused'), { type: 'pass' })); this.close(); return; }
        if (m.k === 'welcome') {
          clearTimeout(timer);
          this.id = String(m.id); this.members = cleanMembers(m.members); this.racing = m.racing === true;
          this.name = cleanRoomName(m.name) || `Room ${code}`;
          this.access = ACCESS.includes(m.access) ? m.access : 'private';
          if (this.access !== 'password') this.pass = '';
          const circuit = await decodeCircuit(m.circuit).catch(() => null);
          resolve(circuit);
          this.emit('members', this.members);
          return;
        }
        if (m.k === 'members') m.list = cleanMembers(m.list);
        if (m.k === 'members') { const before = new Set(this.members.map((x) => x.id)); this.members = m.list; const j = m.list.find((x) => !before.has(x.id)); this.emit('members', this.members, j ? { joined: j.name } : {}); }
        if (m.k === 'circuit') { const c = await decodeCircuit(m.code).catch(() => null); if (c) this.emit('circuit', c); }
        if (m.k === 'room' && ACCESS.includes(m.access)) { this.name = cleanRoomName(m.name) || this.name; this.access = m.access; this.pass = m.access === 'password' ? cleanPass(m.pass) : ''; this.emit('room'); }
        if (m.k === 'start') { this.racing = true; this.emit('start', m); }
        if (m.k === 'lights') this.emit('lights');
        if (m.k === 'cars' && Array.isArray(m.list)) this.emit('cars', m.list, m);
        if (m.k === 'done') { this.racing = false; this.emit('done'); }
        if (m.k === 'emoji' && ROOM_EMOJIS.includes(m.e)) this.emit('emoji', String(m.id), m.e);
        if (m.k === 'back') { this.racing = false; this.emit('back'); }
      };
      // One after the other, in the order they were sent: a circuit takes a moment to unpack, and the start
      // that comes right behind it must find that circuit there, not the one before.
      let line = Promise.resolve();
      conn.on('data', (m) => { line = line.then(() => take(m)).catch((e) => console.warn('room:', e)); });
      conn.on('close', () => { clearTimeout(timer); if (this.peer) { this.emit('closed', 'hostLeft'); this.close(); } });
      conn.on('error', () => { clearTimeout(timer); reject(new Error('join failed')); });
      this.peer.on('error', (e) => { clearTimeout(timer); reject(e); });
    });
  }

  // ---- the host's side of a race ------------------------------------------------

  async setCircuit(c) {
    if (!this.isHost) return;
    this.circuitCode = await encodeCircuit(c);
    this.broadcast({ k: 'circuit', code: this.circuitCode });
    if (this.city !== c.city) { this.city = String(c.city || ''); this.list(); }
  }
  startRace(seed, players, aiNames = []) { this.racing = true; this.carsIn.clear(); for (const l of this.links.values()) l.out = false; this.broadcast({ k: 'start', seed, players, aiNames }); this.list(); }
  // a guest, out of the race but still in the room (back in the editor): the host's computer drives their car on
  leaveRace() { if (!this.isHost && this.conn?.open) this.conn.send({ k: 'out' }); }
  lights() { this.broadcast({ k: 'lights' }); }
  done() { this.racing = false; this.broadcast({ k: 'done' }); this.list(); }
  backToLobby() { this.racing = false; this.broadcast({ k: 'back' }); this.list(); }
  emoji(e) { if (!ROOM_EMOJIS.includes(e)) return; if (this.isHost) { this.broadcast({ k: 'emoji', id: 'h', e }); this.emit('emoji', 'h', e); } else if (this.conn?.open) this.conn.send({ k: 'emoji', e }); }

  // every frame of a race: send what this screen drives, take in the others
  tick(dt, race) {
    if (!race) return;
    // the host applies what guests sent as soon as it has it
    if (this.isHost) for (const [id, s] of this.carsIn) { const car = race.cars.find((c) => c.id === id); if (car) unpackCar(car, s); }
    this.sendT += dt;
    if (this.sendT < SEND_EVERY) return;
    this.sendT = 0;
    if (this.isHost) {
      const list = race.cars.map((c) => (c.local ? packCar(c) : this.carsIn.get(c.id))).filter(Boolean);
      this.broadcast({ k: 'cars', list, phase: race.phase, sc: race.sc });
    } else if (this.conn?.open) {
      const me = race.cars.find((c) => c.id === this.id);
      if (me) this.conn.send({ k: 'car', s: packCar(me) });
    }
  }

  close() {
    const p = this.peer;
    clearTimeout(this.listT); this.relist = null;
    if (this.lobby) { this.lobby.close(); this.lobby = null; }
    this.peer = null; this.racing = false;
    this.links.clear(); this.conn = null; this.members = [];
    if (p) try { p.destroy(); } catch { /* gone */ }
  }

  inviteUrl() {
    const u = new URL(location.href);
    // (a room with a password: the link carries it, so who gets the invite is not asked for it)
    u.hash = 'room=' + this.code + (this.access === 'password' && this.pass ? '&pass=' + encodeURIComponent(this.pass) : '');
    u.search = '';
    return u.toString();
  }
}
