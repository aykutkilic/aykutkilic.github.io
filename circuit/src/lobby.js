// The public room list (the Worker's Lobby, cloud/src/lobby.js), as in caput.
//
//  * A room is counted while its host is online, and listed when it is open
//    to others: the host keeps a socket to the Lobby and sends its room's
//    line (name, people, password or not, race on, the circuit's city) only
//    when that changes – at most every SEND_GAP.
//  * The list is fetched only while a player looks at it. Racing alone never
//    touches the network.
//  * The Lobby also keeps the people racing online under a cap: when it is
//    reached, hosts turn new guests away until there is room again.
//
// Without the Worker (src/cloud.js) there is no list: rooms are joined by
// code or invite link. And a room never waits for the Lobby – one that cannot
// reach it is simply not in the list.

import { cloudUrl, cloudEndpoint } from './cloud.js?v=28c2355.12150847';

const PING_MS = 25000;  // keeps the socket – and the listing – alive (answered without waking the Lobby)
const SEND_GAP = 2000;  // ms between two updates of a room's line (each wakes the Lobby)
const RETRY_MS = [3000, 10000, 30000, 60000];

export const lobbyAvailable = () => !!cloudUrl();

// The rooms, the nearest first: { players, cap, full, rooms: [{ code, name, players, max, locked, live, city }] }
export async function fetchRooms() {
  if (!cloudUrl()) throw new Error('no room list here');
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 8000);
  try {
    const res = await fetch(cloudEndpoint('rooms'), { cache: 'no-store', signal: stop.signal });
    if (!res.ok) throw new Error(`room list: ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}

// We couldn't reach this listed room: two networks' worth takes it off the
// list for a while (no rooms that are not there any more).
export function reportUnreachable(code) {
  if (!cloudUrl() || !/^[A-Z]{4}$/.test(code || '')) return;
  const u = cloudEndpoint('unreachable');
  u.searchParams.set('room', code);
  fetch(u, { cache: 'no-store' }).catch(() => { /* only a hint */ });
}

// A hosted room's place in the list.
export class LobbyLink {
  constructor(onChange = () => {}) {
    this.ws = null;
    this.state = 'wait'; // 'wait' asking for the first time · 'ok' in the Lobby · 'busy' too many rooms from this network · 'none' not reached
    this.full = false;   // online play is full: turn new guests away
    this.closed = false;
    this.line = null;    // the room as it should be listed
    this.sent = '';      // ... as the Lobby last heard it
    this.sentAt = 0;
    this.timer = 0;
    this.tries = 0;
    this.onChange = onChange;
    this.pinger = setInterval(() => this.beat(), 5000);
  }
  set(state) { if (state !== this.state) { this.state = state; this.onChange(state); } }

  open() {
    if (!cloudUrl() || this.closed || this.ws) return;
    clearTimeout(this.retry);
    const u = cloudEndpoint('lobby');
    u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    try { ws = new WebSocket(u); } catch { this.again(); return; }
    this.ws = ws;
    // (no answer: not listed for now, and tried again)
    let answered = false;
    const wait = setTimeout(() => { if (ws === this.ws && !answered) { this.drop(); this.set('none'); this.again(); } }, 6000);
    ws.onmessage = (e) => {
      if (ws !== this.ws || e.data === 'pong') return;
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'ok') {
        answered = true;
        this.full = !!m.full; this.tries = 0;
        this.sent = ''; this.beatAt = Date.now();
        this.set('ok');
        this.flush();
      } else if (m.t === 'refused') {
        // (online play full: tried again as any other failure; too many rooms from here: later)
        answered = true;
        if (m.why === 'full') this.full = true;
        this.refused = m.why === 'full' ? 'none' : 'busy';
      } else if (m.t === 'full') this.full = !!m.full;
    };
    ws.onclose = () => {
      clearTimeout(wait);
      if (ws !== this.ws) return;
      this.ws = null;
      this.set(this.refused || 'none'); this.refused = '';
      this.again();
    };
  }

  // lost the Lobby (a network blip, a Worker update): back in a moment,
  // spread out so the hosts don't all return at once
  again() {
    if (this.closed) return;
    const ms = RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)] * (0.6 + Math.random() * 0.8);
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.open(), ms);
  }

  // a ping when nothing's been said for PING_MS
  beat(now = Date.now()) {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1 || now - (this.beatAt || 0) < PING_MS) return;
    this.beatAt = now;
    try { ws.send('ping'); } catch { /* closing */ }
  }

  // The game is in front again. A socket that slept for a while is often dead
  // without saying so, and the Lobby has dropped a host it did not hear from:
  // a fresh one, at once.
  wake(awayMs = 0) {
    if (this.closed || !cloudUrl()) return;
    if (this.ws && this.ws.readyState <= 1 && awayMs <= 4000) { this.beatAt = 0; this.beat(); return; }
    this.drop();
    this.tries = 0;
    this.open();
  }

  // the room's line in the list; sent when it changed
  update(line) {
    this.line = line;
    this.flush();
  }

  flush() {
    clearTimeout(this.timer);
    const ws = this.ws;
    if (!this.line || !ws || ws.readyState !== 1 || this.state !== 'ok') return;
    const s = JSON.stringify({ t: 'room', ...this.line });
    if (s === this.sent) return;
    const wait = this.sentAt + SEND_GAP - Date.now();
    if (wait > 0) { this.timer = setTimeout(() => this.flush(), wait); return; }
    try { ws.send(s); this.sent = s; this.sentAt = this.beatAt = Date.now(); } catch { /* closing */ }
  }

  drop() {
    const ws = this.ws;
    this.ws = null;
    if (ws) { try { ws.close(1000, 'bye'); } catch { /* ignore */ } }
  }

  close() {
    this.closed = true;
    clearInterval(this.pinger);
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    this.drop();
  }
}
