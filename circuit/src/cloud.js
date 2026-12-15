// The Cloudflare Worker (cloud/): the room list and the cap on people racing
// online (its Lobby, src/lobby.js), and the servers a connection is made
// through (STUN, and a relay for networks that block direct connections once
// the Worker's TURN keys are set up – cloud/README.md). Empty: no room list –
// rooms are joined by code or invite link, as they always could be.
// `?cloud=<url>` (kept in localStorage 'circuit.cloud'; `?cloud=off` forgets
// it) points the game at another one, for testing – only on a page served
// from this computer: on the published game a link could otherwise move a
// player's room list and connection servers somewhere else for good.
//
// Finding each other (the WebRTC handshake) stays with PeerJS's public broker
// (src/net.js); the game never needs the Worker to open or join a room.
export const CLOUD_URL = 'https://klic.games/circuit';

const KEY = 'circuit.cloud';
function override() {
  if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return '';
  let v = '';
  try { v = new URLSearchParams(location.search).get('cloud') || ''; } catch { /* no location */ }
  try {
    if (v === 'off') { localStorage.removeItem(KEY); v = ''; }
    else if (v) localStorage.setItem(KEY, v);
    else v = localStorage.getItem(KEY) || '';
  } catch { /* storage unavailable */ }
  return /^https?:\/\//.test(v) ? v : '';
}
// (read as the page loads)
const CLOUD = typeof location === 'undefined' ? CLOUD_URL : override() || CLOUD_URL;
export const cloudUrl = () => CLOUD;

// One of the Worker's endpoints ('rooms', 'lobby', ...), below its address –
// which has a path (https://klic.games/circuit).
export function cloudEndpoint(name) {
  return new URL(name, CLOUD.endsWith('/') ? CLOUD : CLOUD + '/');
}

// The servers a connection is made through. Asked of the Worker once and kept
// (a relay credential lives two hours, and the Worker gives a network only a
// dozen an hour: a join that is tried again every few seconds must not ask
// each time); if it does not answer within three seconds, plain STUN – which
// is all it hands out itself until its TURN keys are set up.
export const STUN = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
const ICE_KEEP = 60 * 60e3;
let ice = null, iceAt = 0;
export function iceServers() {
  if (!CLOUD) return Promise.resolve(STUN);
  if (ice && Date.now() - iceAt < ICE_KEEP) return ice;
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 3000);
  const p = fetch(cloudEndpoint('ice'), { cache: 'no-store', signal: stop.signal })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => {
      const list = (Array.isArray(j?.iceServers) ? j.iceServers : []).filter((s) => s && s.urls && [].concat(s.urls).length);
      if (!list.length) throw new Error('none');
      // (the Worker's own, and Google's STUN beside it as before)
      return [...list, STUN[0]];
    })
    .catch(() => { if (ice === p) ice = null; return STUN; }) // (asked again next time)
    .finally(() => clearTimeout(timer));
  ice = p; iceAt = Date.now();
  return p;
}
