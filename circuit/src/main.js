// The app: the globe → the editor → the race, rooms with friends, the
// headset. One canvas, one renderer; whichever screen is up draws.
import { THREE, drawLogo } from './gfx.js?v=3ebeea7.01011127';
import { t, setLang, initialLang, LANGS, getLang, applyDom, onLang } from './i18n.js?v=3ebeea7.01011127';
import { Globe } from './globe.js?v=3ebeea7.01011127';
import { World } from './world.js?v=3ebeea7.01011127';
import { Post } from './post.js?v=3ebeea7.01011127';
import { Editor } from './editor.js?v=3ebeea7.01011127';
import { Racer } from './racer.js?v=3ebeea7.01011127';
import { Room, cleanCode, unpackCar, cleanAiNames, cleanPass, ROOM_EMOJIS, RESUME_S, savedRoom, markLeft } from './net.js?v=3ebeea7.01011127';
import { fetchRooms, lobbyAvailable, reportUnreachable } from './lobby.js?v=3ebeea7.01011127';
import { XR } from './xr.js?v=3ebeea7.01011127';
import { CITIES, flagOf } from './cities.js?v=3ebeea7.01011127';
import { cityOf } from './places.js?v=3ebeea7.01011127';
import { attachCitySearch, cityArea } from './city-search.js?v=3ebeea7.01011127';
import { newCircuit, sanitizeCircuit, encodeCircuit, decodeCircuit, buildable, SHAPES, LOGO_ICONS } from './circuit.js?v=3ebeea7.01011127';
import { makePack, openPack, isLocked, canLock, packCode, fromCode, packFile, fromFile, fileName, nameFromFile, PackError, MAX_FILE, PASS_MIN, PASS_MAX } from './pack.js?v=3ebeea7.01011127';
import { DEPTH, MAX_PACKS, keyOf, dirOf, nameOf, inside, inDir, packsOf, look, allIn, canMove, carried } from './folders.js?v=3ebeea7.01011127';
import { TEMPLATES, TEMPLATE_ORDER } from './templates.js?v=3ebeea7.01011127';
import { PIECES, build, fitToPlot, centreline } from './track.js?v=3ebeea7.01011127';
import { PRESETS, PRESET_ORDER, makeRules, sanitizeRules, COMPOUNDS, ASSISTS, WEATHER, SEASONS, TIMES } from './rules.js?v=3ebeea7.01011127';
const WEATHER_ICON = { sun: '☀️', rain: '🌧️', snow: '❄️', fog: '🌫️', storm: '⛈️', changing: '🌦️' }, SEASON_ICON = { spring: '🌱', summer: '🏖️', autumn: '🍂', winter: '⛄' }, TIME_ICON = { day: '🌞', evening: '🌇', night: '🌙' };
import { PROP_ICONS } from './props.js?v=3ebeea7.01011127';
import { cleanPlayerName, cleanRoomName, cleanTeamName, cleanNumber, TEAM_MAX } from './names.js?v=3ebeea7.01011127';
import { startLights, handOver, takeOver, handBack, driveHere, letGo, COLORS, AI_NAMES } from './sim.js?v=3ebeea7.01011127';
import { unlock, sfx, setMuted, isMuted, silence } from './audio.js?v=3ebeea7.01011127';
import { words as appWords } from './appinfo-words.js?v=3ebeea7.01011127';
import { initAppInfo } from './appinfo.js?v=3ebeea7.01011127';
import { LogoPad } from './logo.js?v=3ebeea7.01011127';
import { allSaves, changeSaves, newestOf } from './store.js?v=3ebeea7.01011127';
import { recentFiles } from './recent-files.js?v=3ebeea7.01011127';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// ---- the renderer ------------------------------------------------------------------

const canvas = $('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMappingExposure = 0.9;
// (asking after each shader's mistakes makes the browser stop and wait for it: only where they are being written)
renderer.debug.checkShaderErrors = new URLSearchParams(location.search).has('debug');
const world = new World(renderer);
const MAX_SAVES = 100;
const globe = new Globe(renderer, $('#pin-labels'), MAX_SAVES);
globe.attach(canvas);
try { renderer.compile(globe.scene, globe.camera); } catch { /* made as they are first drawn, then */ }
const editor = new Editor(world, canvas);
const racer = new Racer(world, $('#race'));
const xr = new XR(renderer, world);
let room = null;
let screen = 'home';

function resize() {
  const w = innerWidth, h = innerHeight;
  if (!renderer.xr.isPresenting) renderer.setSize(w, h, false);
  world.resize(w, h);
  globe.resize(w, h);
  editor.resize?.();
}
addEventListener('resize', resize);
// (where the title and its buttons end: on a narrow screen they take two or three rows, and the box for
// finding a city goes below them, wherever that is)
{
  const head = $('.home-top'), mark = () => {
    const b = Math.round(head.getBoundingClientRect().bottom + 8);
    document.documentElement.style.setProperty('--head-end', b + 'px');
    globe.setTopInset?.(b - 8);
  };
  if (head && typeof ResizeObserver === 'function') new ResizeObserver(mark).observe(head);
  // (and the editor's bars, which take one row or two: the hints, the room's corner and the side panels keep off them)
  const keepOff = (el, name) => { if (el && typeof ResizeObserver === 'function') new ResizeObserver(() => { const h = el.offsetHeight; if (h) document.documentElement.style.setProperty(name, h + 'px'); }).observe(el); };
  keepOff($('#ed-top'), '--ed-top'); keepOff($('#ed-bottom'), '--ed-bottom');
}

// Graphics quality: phones and tablets start in the middle, computers at the
// top; a race that runs slowly steps down by itself.
// Automatic quality stops at High. Ultra is an explicit, device-local choice.
const TIERS = [{ shadows: 0, pr: 1, crowd: 120 }, { shadows: 1024, pr: 1.5, crowd: 300 }, { shadows: 2048, pr: 2, crowd: 900, post: true },
  { shadows: 4096, pr: 2, crowd: 900, post: true, ultra: true }];
const post = new URLSearchParams(location.search).get('post') === '0' ? null : new Post(renderer);
// (remembered: a visit starts at the level the last one settled on, and not at the top to step down again)
const keep = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* no storage */ } } };
const TOP = matchMedia('(pointer: coarse)').matches ? 1 : 2;
const tierOf = (v, d) => (v === null || v === '' || !Number.isFinite(+v) ? d : Math.max(0, Math.min(TOP, Math.round(+v))));
const fixedTier = (v) => /^[0-3]$/.test(v) ? Number(v) : null;
let fixed = fixedTier(new URLSearchParams(location.search).get('tier') ?? keep.get('cm-graphics'));
let tier = fixed ?? tierOf(keep.get('cm-tier'), TOP);
function applyTier() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, TIERS[tier].pr));
  const q = TIERS[tier];
  world.setQuality({ shadows: Math.min(q.shadows, renderer.capabilities.maxTextureSize), crowd: q.crowd, ultra: !!q.ultra });
  if (post) post.setUltra(!!q.ultra);
  if (post && !TIERS[tier].post) post.dispose();
  resize();
}
applyTier();
const perf = { t: 0, frames: 0, warm: 0, good: 0, tried: false };
const tierTop = () => { const [v, at] = String(keep.get('cm-tier-top') || '').split('|'); return Date.now() - +at < 7 * 864e5 ? tierOf(v, TOP) : TOP; };
function watchSpeed(dt) {
  if (fixed !== null) return;
  perf.warm += dt;
  // Use the grid to find sustained low frame rates before the green
  // light. Ignore the first few frames and keep manual choices fixed.
  const grid = racer.race.phase === 'grid' || racer.race.phase === 'lights';
  if (perf.warm < .35) return;
  perf.t += dt; perf.frames++;
  if (perf.t < (grid ? 1 : 3)) return;
  const fps = perf.frames / perf.t;
  perf.t = 0; perf.frames = 0;
  if (fps < (grid ? 34 : 38) && tier > 0) {
    tier--; applyTier(); perf.good = 0;
    keep.set('cm-tier', tier);
    // (the level above was tried and was too much: it is not tried again for a week)
    if (perf.tried) keep.set('cm-tier-top', tier + '|' + Date.now());
    return;
  }
  // A slow moment is not for ever: after half a minute of running freely below the top, the level above is
  // tried, once a visit.
  if (grid) return;
  if (fps > 55 && !perf.tried && tier < tierTop()) {
    perf.good += 3;
    if (perf.good >= 30) { perf.tried = true; tier++; applyTier(); keep.set('cm-tier', tier); perf.warm = 2; }
  } else perf.good = 0;
}

// ---- small helpers -------------------------------------------------------------------

function toast(text, ms = 1800) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, ms);
}
// Something that takes a moment (a city built, a race got ready): say so first. The work is done in one go and
// the page cannot draw while it runs, so the notice is put up, two frames are waited for (it is on the screen
// then), and only then does the work start. Nothing is drawn or raced under the notice (loop: busyN).
let busyN = 0;
// (a tab in the background draws no frames: it is not kept waiting for one)
const twoFrames = () => Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise((r) => setTimeout(r, 150))]);
async function busy(key, work) {
  // (in the headset the page is not what is seen: no notice, and nothing is put off)
  if (xr.on) return work();
  $('#busy-text').textContent = t(key);
  busyN++;
  $('#busy').hidden = false;
  await twoFrames();
  try {
    const done = await work();
    if (screen === 'editor' && key === 'busy_build') await firstPicture();
    return done;
  } finally { if (--busyN === 0) $('#busy').hidden = true; }
}
// The race's shaders, made ready before its first frame and not in it: asked for now, and waited for while the
// browser makes them in the background (where it can; where it cannot, they are made in the first frame as before).
// (not three's own compileAsync: that one fails if any material is thrown away while it waits, and the editor's
// speed markers are, a moment after the road last changed)
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const programsOf = (materials) => [...materials].flatMap((m) => [...(renderer.properties.get(m).programs?.values() || [])]);
// (each is kept for good, also while no circuit happens to need it: making one can take a second in Safari)
const keepPrograms = () => { for (const p of renderer.info.programs) if (!p.held) { p.held = true; p.usedTimes++; } };
async function made(programs, ms) {
  const until = performance.now() + ms;
  while (performance.now() < until && programs.some((p) => p.isReady && !p.isReady())) await pause(16);
}
async function warm(ms = 5000) {
  try {
    renderer.compile(world.scene, world.camera);
    if (post && TIERS[tier].post) post.warm();
  } catch { return; }
  keepPrograms();
  await made([...renderer.info.programs], ms);
}
// One thing for each kind of shader the world has now (seen: only of what is in sight – the race's cars, its
// crowd and the rain are there all along).
function kinds(seen) {
  const m = new Map(), add = (o) => { if (o.material) m.set([o.material].flat().map((x) => x.uuid).join() + !!o.isInstancedMesh + !!o.receiveShadow, o); };
  if (seen) world.scene.traverseVisible(add); else world.scene.traverse(add);
  return [...m.values()];
}
// asks for the shaders of these, as the editor shows them, and gives them back
function ask(things) {
  const tone = renderer.toneMapping, out = [];
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  for (const o of things) { try { out.push(...programsOf(renderer.compile(o, world.camera, world.scene))); } catch { /* made when it is seen, then */ } }
  renderer.toneMapping = tone;
  keepPrograms();
  return out;
}
// The editor's first picture is made under the notice as well. It used to come after it, and the plot stood there
// dead for seconds while a hand already drew on it: all of that came out as a road nobody meant.
async function firstPicture() {
  editor.updateCamera(0);
  world.update(0);
  await made(ask(kinds(true)), 15000);
  if (screen !== 'editor') return;
  renderer.render(world.scene, world.camera);
  await twoFrames();     // (what was pressed meanwhile lands on the notice, and not on the plot)
}
// While one looks at the globe, the editor's shaders are made in the background: a city, and then the same one with a
// road and all that belongs to it, is laid out unseen. One kind of shader at a time and only while the hand is still:
// what is asked for cannot be taken back, and a city opened meanwhile would have to wait for all of it.
let handAt = 0;
for (const e of ['pointerdown', 'pointermove', 'wheel', 'keydown']) addEventListener(e, () => { handAt = performance.now(); }, { capture: true, passive: true });
async function warmSoon() {
  const gone = () => screen !== 'home' || room || current || busyN;     // (it is done there, then)
  const quiet = async () => { while (!gone() && (document.hidden || performance.now() - handAt < 600)) await pause(300); return !gone(); };
  while ($('#boot')) await pause(200);      // (the globe first)
  await pause(1000);
  const city = newCircuit('istanbul'), road = { ...city, track: { ...city.track, pts: fitToPlot(TEMPLATES.monza.pts) } };
  // (what a city shows at once, then what a road adds, and last what is not in sight yet)
  for (const [c, seen] of [[city, true], [road, true], [road, false]]) {
    if (!(await quiet())) return;
    world.setCircuit(c);
    for (const o of kinds(seen)) {
      if (!(await quiet())) return;
      const p = ask([o]);
      await pause(0);
      await made(p, 5000);
    }
  }
}

function hint(key) {
  const el = $('#ed-hint');
  el.textContent = key ? t(key) : '';
  clearTimeout(hint.timer);
  if (key) hint.timer = setTimeout(() => { el.textContent = ''; }, 4500);
}
// (Esc closes a dialog, as a press beside it does; its buttons stay in sight at its foot however long it is; what
// is under it cannot be reached with the keyboard; and the focus goes back to where it was.)
let modalFrom = null;
function modal(html, onOpen) {
  const m = $('#modal'), body = $('.modal-body', m);
  if (m.hidden) modalFrom = document.activeElement;
  body.innerHTML = html;
  applyDom(body);
  const last = body.lastElementChild;
  if (last && last.matches('.row') && $('.big', last)) last.classList.add('actions');
  m.hidden = false;
  body.scrollTop = 0;
  body.focus({ preventScroll: true });
  const close = () => { m.hidden = true; body.innerHTML = ''; };
  m.onclick = (e) => { if (e.target === m) close(); };
  $$('[data-close]', body).forEach((b) => b.addEventListener('click', close));
  if (onOpen) onOpen(body, close);
  return close;
}
{
  // (closed in many ways, not all of them through close(): what follows from it is hung on the dialog itself)
  const m = $('#modal');
  new MutationObserver(() => {
    for (const s of ['#home', '#editor', '#race']) $(s).inert = !m.hidden;
    if (m.hidden && modalFrom) { const f = modalFrom; modalFrom = null; if (f.isConnected && f !== document.body) f.focus({ preventScroll: true }); }
  }).observe(m, { attributes: true, attributeFilter: ['hidden'] });
  addEventListener('keydown', (e) => {
    if (m.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); m.click(); return; }
    // (Enter in a dialog's name or number box: its main button)
    // (not the Enter that only takes a word from the list a Chinese keyboard offers: isComposing, 229)
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229 && e.target.matches?.('input[data-enter]')) { e.preventDefault(); $('.actions .big.go', m)?.click(); }
  }, true);
  racer.blocked = () => !m.hidden;               // (nor do the game's own keys work under it)
}
function confirmBox(text, yes, no = () => {}) {
  modal(`<h2>${esc(text)}</h2><div class="row"><button class="big go" data-yes data-t="yes"></button><button class="big" data-close data-t="no"></button></div>`, (b, close) => {
    $('[data-close]', b).addEventListener('click', no);
    $('[data-yes]', b).addEventListener('click', () => { close(); yes(); });
  });
}

// ---- the player's profile ---------------------------------------------------------------

const profile = (() => {
  let p = {};
  try { p = JSON.parse(localStorage.getItem('circuit.profile') || '{}'); } catch { /* none */ }
  return { name: cleanPlayerName(p.name) || '', color: COLORS.includes(p.color) ? p.color : COLORS[0], team: cleanTeamName(p.team), number: cleanNumber(p.number) };
})();
// the names the player gave the computer drivers (on this device only; a host's go to its room)
const RIVALS = 'circuit.rivals';
const readRivals = () => { try { return cleanAiNames(JSON.parse(localStorage.getItem(RIVALS) || '[]')); } catch { return []; } };
const saveProfile = () => { try { localStorage.setItem('circuit.profile', JSON.stringify(profile)); } catch { /* none */ } };

function askProfile(then = () => {}) {
  modal(`<h2>🏎️ <span data-t="myTeam"></span></h2>
    <h3 data-t="yourName"></h3>
    <input class="text-in" id="pf-name" data-enter maxlength="16" value="${esc(profile.name)}">
    <div class="pf-row"><div><h3 data-t="teamName"></h3><input class="text-in" id="pf-team" data-enter maxlength="${TEAM_MAX}" value="${esc(profile.team)}"></div>
      <div class="pf-num"><h3 data-t="carNumber"></h3><input class="text-in" id="pf-num" data-enter type="number" inputmode="numeric" min="1" max="99" value="${profile.number ?? ''}"></div></div>
    <p class="err" id="pf-err" style="color:#d00;font-weight:800"></p>
    <h3 data-t="carColour"></h3>
    <div class="swatches" id="pf-col">${COLORS.map((c) => `<button style="background:${c}" data-c="${c}" class="${c === profile.color ? 'on' : ''}"></button>`).join('')}</div>
    <div class="row"><button class="big go" id="pf-ok" data-t="ok"></button><button class="big" id="pf-rivals">🤖 <span data-t="rivals"></span></button><button class="big" data-close data-t="cancel"></button></div>`, (b, close) => {
    $$('#pf-col button', b).forEach((x) => x.addEventListener('click', () => { profile.color = x.dataset.c; $$('#pf-col button', b).forEach((y) => y.classList.toggle('on', y === x)); }));
    $('#pf-rivals', b).addEventListener('click', () => askRivals(() => askProfile(then)));
    $('#pf-ok', b).addEventListener('click', () => {
      const n = cleanPlayerName($('#pf-name', b).value), teamIn = $('#pf-team', b).value.trim(), team = cleanTeamName(teamIn);
      const numIn = $('#pf-num', b).value.trim(), num = cleanNumber(Number(numIn));
      const bad = !n ? '#pf-name' : teamIn && !team ? '#pf-team' : numIn && !num ? '#pf-num' : '';
      if (bad) { $('#pf-err', b).textContent = t(bad === '#pf-num' ? 'numberBad' : 'nameBad'); $(bad, b).focus(); return; }
      Object.assign(profile, { name: n, team, number: num }); saveProfile(); close(); then();
    });
    $('#pf-name', b).focus();
  });
}

// the computer drivers' names, the player's own
function askRivals(then = () => {}) {
  const cur = readRivals();
  modal(`<h2>🤖 <span data-t="rivals"></span></h2><p data-t="rivalsInfo"></p>
    <div class="rivals">${AI_NAMES.slice(0, 11).map((d, k) => `<input class="text-in" data-enter maxlength="16" data-k="${k}" placeholder="${esc(d)}" value="${esc(cur[k] && cur[k] !== d ? cur[k] : '')}">`).join('')}</div>
    <p class="err" id="rv-err" style="color:#d00;font-weight:800"></p>
    <div class="row"><button class="big go" id="rv-ok" data-t="ok"></button><button class="big" id="rv-reset" data-t="resetNames"></button><button class="big" data-close data-t="cancel"></button></div>`, (b, close) => {
    $('#rv-reset', b).addEventListener('click', () => $$('[data-k]', b).forEach((x) => { x.value = ''; }));
    $('#rv-ok', b).addEventListener('click', () => {
      const out = [];
      for (const x of $$('[data-k]', b)) {
        const v = x.value.trim(), n = v ? cleanPlayerName(v) : '';
        if (v && !n) { $('#rv-err', b).textContent = t('nameBad'); x.focus(); return; }
        out.push(n || AI_NAMES[x.dataset.k]);
      }
      try { localStorage.setItem(RIVALS, JSON.stringify(out)); } catch { /* storage unavailable */ }
      close(); then();
    });
  });
}

// ---- saved circuits ------------------------------------------------------------------------

// The list is held here and kept in the browser's database (store.js). localStorage has only what is left of older
// versions, which is moved over at the start; the circuit in hand when the page goes (LAST: the database may not
// get to finish then); and the whole list where the browser has no database.
const SAVES = 'circuit.saves', LAST = 'circuit.last';
const fromLocal = (k) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return Array.isArray(v) ? v : v ? [v] : []; } catch { return []; } };
const forget = (k) => { try { localStorage.removeItem(k); } catch { /* no storage */ } };
let _saves = newestOf(fromLocal(SAVES), fromLocal(LAST)), _madeDirty = false, inDb = false;
const readSaves = () => _saves;
const unstored = new Map();   // what has still to be stored: id → the save, or null for one that is taken out
let storing = Promise.resolve(true);
let loading = loadSaves();
const savesReady = Promise.race([loading, pause(2500)]);     // (nothing waits longer than this for a list that is slow to come)
async function loadSaves() {
  try {
    const kept = await allSaves(), byId = new Map(kept.map((s) => [s.id, s]));
    const old = newestOf(fromLocal(SAVES), fromLocal(LAST)), moving = old.filter((s) => (s.updated || 0) > (byId.get(s.id)?.updated ?? -1));
    if (moving.length) await changeSaves(moving);
    // (taken out of the old place only when each is seen to be in the new one)
    const now = moving.length ? new Map((await allSaves()).map((s) => [s.id, s])) : byId;
    if (old.length && old.every((s) => (now.get(s.id)?.updated ?? -1) >= (s.updated || 0))) { forget(SAVES); forget(LAST); }
    _saves = newestOf([...now.values()], _saves).filter((s) => unstored.get(s.id) !== null);   // (null: taken out meanwhile)
    inDb = true;
  } catch { /* no database here, or it does not answer: localStorage until it does */ }
}
// The new list, and what is different in it stored. True once it is.
function writeSaves(list) {
  const was = new Map(_saves.map((s) => [s.id, s]));
  for (const s of list) { if (was.get(s.id) !== s) unstored.set(s.id, s); was.delete(s.id); }
  for (const id of was.keys()) unstored.set(id, null);
  _saves = list;
  return (storing = storing.then(storeSaves));
}
let saidAt = -1e9, fellBack = false;
async function storeSaves() {
  await loading;
  if (!unstored.size) return true;
  if (!inDb) { await (loading = loadSaves()); if (inDb) savesCame(); }
  const now = [...unstored];
  let ok = false;
  if (inDb) {
    try {
      await changeSaves(now.map((x) => x[1]).filter(Boolean), now.filter((x) => !x[1]).map((x) => x[0]));
      for (const [id, s] of now) if (unstored.get(id) === s) unstored.delete(id);
      // (all of it is in the database now: a list put in localStorage meanwhile would bring back what is deleted later)
      if (!unstored.size) { forget(LAST); if (fellBack) { forget(SAVES); fellBack = false; } }
      return true;
    } catch { /* the other place, then; what is not in the database yet is tried again with the next change */ }
  }
  try { localStorage.setItem(SAVES, JSON.stringify(_saves)); ok = fellBack = true; } catch { /* full, or none */ }
  if (ok) forget(LAST);
  else if (performance.now() - saidAt > 60000) { saidAt = performance.now(); toast(t('saveFailed'), 7000); }   // (said, and not after every change)
  return ok;
}
// the list is there, later than the page: what shows it is brought up to date
function savesCame() {
  syncMade();
  if (screen === 'home') fillCard();
  if (!$modal.hidden && $('#sv-list')) showSaves();
}
const syncMade = () => { if (screen === 'home') { _madeDirty = false; globe.setMade(madeIn()); } else _madeDirty = true; };
let current = null;   // { id, circuit }
const newId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// A save: { id, name, city, place?, dir?, updated, road, code } (dir: the pack it is in, folders.js; code: the circuit as its share code; where the browser
// cannot pack one, json: the circuit as it is). road: it has a road in it.
const packSave = async (c) => { try { return { code: await encodeCircuit(c) }; } catch { return { json: JSON.stringify(sanitizeCircuit(c)) }; } };
const openSave = async (s) => { try { return s.code ? await decodeCircuit(s.code) : sanitizeCircuit(JSON.parse(s.json)); } catch { return null; } };
// As many as are kept. When there are more, the ones without a road go first (oldest first), and only then
// the oldest of the others: a city that was only looked at never pushes a circuit out.
function trimSaves(list) {
  list = [...list].sort((a, b) => (b.updated || 0) - (a.updated || 0));
  while (list.length > MAX_SAVES) {
    let k = list.length - 1;
    for (let n = list.length - 1; n >= 0; n--) if (!list[n].road) { k = n; break; }
    list = list.filter((_, n) => n !== k);
  }
  return list;
}
// The cities one has made a circuit in, for the globe: a saved circuit with a road in it.
const madeIn = () => readSaves().filter((s) => s.road).map(cityOf).filter(Boolean);
// At the start. Saves from before it was noted whether they have a road are opened to see. And, one time
// only: older versions saved a city as a circuit the moment it was opened, and those filled the list. The
// ones that are in every part what opening the city gives (no road, the city's own name, the first rules,
// nothing planted, painted or drawn) are taken out. Anything with a change in it stays.
const sameBut = (c) => JSON.stringify({ ...c, rules: { ...c.rules, weather: 0, time: 0 } });
async function markMade() {
  await loading;
  savesCame();
  const tidy = !keep.get('cm-tidy'), learnt = new Map(), empty = new Set(), packed = new Map();
  const canPack = typeof CompressionStream === 'function';
  for (const s of readSaves()) {
    if (!(s.json && canPack) && (s.road === true || (typeof s.road === 'boolean' && !tidy))) continue;
    const c = await openSave(s);
    if (!c) continue;
    // (a save written in a hurry, as the page was going, is packed now)
    if (s.json && canPack) { try { packed.set(s.id, { json: s.json, code: await encodeCircuit(c) }); } catch { /* stays as it is */ } }
    const road = c.track.pts.length >= 2;
    if (typeof s.road !== 'boolean') learnt.set(s.id, road);
    if (tidy && !road && (!current || current.id !== s.id)) {
      const city = cityOf(c);
      const fresh = sanitizeCircuit({ ...newCircuit(city, { seed: c.seed }), name: cleanRoomName(`${city?.name || ''} GP`) || '' });
      if (sameBut(c) === sameBut(fresh)) empty.add(s.id);
    }
  }
  // (written into the list as it is now: a save made meanwhile is not lost)
  if (learnt.size || empty.size || packed.size) {
    writeSaves(readSaves().filter((s) => !empty.has(s.id)).map((s) => {
      if (learnt.has(s.id) && typeof s.road !== 'boolean') s = { ...s, road: learnt.get(s.id) };
      const p = packed.get(s.id);
      if (p && s.json === p.json) { s = { ...s, code: p.code }; delete s.json; }
      return s;
    }));
  }
  keep.set('cm-tidy', '1');
  globe.setMade(madeIn());
}
// The save of the circuit in hand, without the circuit itself; null while there is nothing of one's own in
// it. A city that was only opened is not saved (it used to be, and enough of those pushed circuits out).
function saveHead() {
  if (!current || editor.readOnly) return null;
  const c = current.circuit, road = c.track.pts.length >= 2;
  if (!road && current.pristine && JSON.stringify(sanitizeCircuit(c)) === current.pristine) {
    // (back to the city as it was opened, by undoing or starting again: a save made of it meanwhile goes too)
    const list = readSaves();
    if (list.some((q) => q.id === current.id)) {
      writeSaves(list.filter((q) => q.id !== current.id));
      syncMade();
      if (screen === 'home') fillCard();
    }
    return null;
  }
  return inDir({ id: current.id, name: c.name, city: c.city, ...(c.place && { place: c.place }), updated: Date.now(), road }, dirOf(readSaves().find((q) => q.id === current.id)));
}
// Into the list, at the top. Says so when the list is full and a circuit with a road has to make room.
let askedToKeep = false;
async function putSave(entry) {
  const before = readSaves(), was = before.find((s) => s.id === entry.id);
  if (was) entry = inDir(entry, dirOf(was));      // (it stays in its pack, also if it was moved a moment ago)
  const list = trimSaves([entry, ...before.filter((s) => s.id !== entry.id)]);
  const stored = writeSaves(list);
  const lost = before.find((s) => s.road && s.id !== entry.id && !list.some((q) => q.id === s.id));
  if (lost) toast('📂 ' + t('savesFull', { name: lost.name || t('untitled') }), 4500);
  syncMade();
  if (screen === 'home') fillCard();
  // (the browser is asked, once, not to clear what is stored here when it tidies up by itself)
  if (entry.road && !askedToKeep) { askedToKeep = true; try { navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => {}); } catch { /* not offered */ } }
  return stored;
}
async function saveCurrent(quiet = true) {
  const head = saveHead();
  if (!head) return;
  const packed = await packSave(current.circuit);
  await savesReady;
  if ((await putSave({ ...head, ...packed })) && !quiet) toast(t('saved') + ' 💾');
}
// The same at once, with no waiting, for when the page is going: the circuit as it is, not packed. (It is
// packed by the next save if the page lives on, and otherwise at the next start.)
function saveNow() {
  if (screen !== 'editor' && screen !== 'race') return;
  const head = saveHead();
  if (!head) return;
  clearTimeout(saveTimer);
  const entry = { ...head, json: JSON.stringify(sanitizeCircuit(current.circuit)) };
  try { localStorage.setItem(LAST, JSON.stringify(entry)); } catch { /* full: the database, then, if it gets to it */ }
  putSave(entry);
}
let saveTimer = null;
const autosave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => saveCurrent(true), 800); };

// The packs made by hand or seen before, so that one with nothing in it stays (folders.js).
const readPacks = () => { try { return packsOf([], JSON.parse(keep.get('cm-packs') || '[]')); } catch { return []; } };
let _packs = readPacks();
addEventListener('storage', (e) => { if (e.key === 'cm-packs') _packs = readPacks(); });
function allPacks() {
  const all = packsOf(readSaves(), _packs);
  if (JSON.stringify(all) !== JSON.stringify(_packs)) { _packs = all; keep.set('cm-packs', JSON.stringify(all)); }
  return all;
}
// Circuits and packs into other places: what each one's place becomes (null: it goes away).
function refile(ofSave, ofPack) {
  const out = readSaves().map((s) => { const d = dirOf(s), to = ofSave(s, d); return to && (keyOf(to) === keyOf(d) ? s : inDir(s, to)); }).filter(Boolean);
  _packs = _packs.map(ofPack).filter(Boolean);
  keep.set('cm-packs', JSON.stringify(_packs));
  const stored = writeSaves(out);
  syncMade();
  if (screen === 'home') fillCard();
  return stored;
}

// One's circuits as a list, with packs in it that open like folders: tap a circuit to open it, tick some (packs
// too) to send or move them together.
let inPack = [];              // (the pack that is looked into; []: the list itself)
const picked = new Set();     // (what is ticked here, a circuit's id or a pack's key: kept, since the list is drawn again when the saves come late)
const cityLine = (doc, more = '') => { const city = cityOf(doc); return `${city ? flagOf(city.cc) + ' ' : ''}${esc(city?.name || '')}${more ? ` · ${more}` : ''}`; };
const ROAD_PIC = '<canvas class="road-pic" width="120" height="84"></canvas>';
// the roads beside the names, one after the other (each has to be unpacked), for as long as the list is there
async function drawRoads(b, circuitOf) {
  for (const c of $$('.road-pic', b)) {
    const doc = await circuitOf(c.dataset.of);
    if (!c.isConnected) return;
    if (doc && doc.track.pts.length > 1) drawRoad(c.getContext('2d'), centreline(doc.track.pts, doc.track.open, 6).xy, doc.track.open);
  }
}
const packPath = (dir) => dir.map(esc).join(' › ');
async function showSaves() {
  await savesReady;
  const saves = readSaves(), packs = allPacks();
  while (inPack.length && !packs.some((p) => keyOf(p) === keyOf(inPack))) inPack = inPack.slice(0, -1);
  const dir = inPack, here = look(saves, packs, dir), inIt = allIn(saves, packs, dir), rows = here.packs.length + here.saves.length;
  const keys = new Set([...here.packs.map(keyOf), ...here.saves.map((s) => s.id)]);
  for (const k of picked) if (!keys.has(k)) picked.delete(k);
  const tick = (k) => `<label class="pick"><input type="checkbox" data-pick="${esc(k)}" data-tt="select"${picked.has(k) ? ' checked' : ''}></label>`;
  modal(`${dir.length ? `<nav class="crumbs">${dir.map((_, n) => `<button data-up="${n}">${n ? '📦 ' + esc(dir[n - 1]) : `📂 <span data-t="myCircuits"></span>`}</button>`).join('<span>›</span>')}</nav>` : ''}
    <h2 class="sv-head">${dir.length ? `📦 <span>${esc(nameOf(dir))}</span>` : '📂 <span data-t="myCircuits"></span>'}${saves.length ? ` <small class="count">${dir.length ? inIt.length : `${saves.length} / ${MAX_SAVES}`}</small>` : ''}${dir.length ? '<button class="icon" id="sv-name" data-tt="renamePack">✏️</button>' : ''}</h2>
    <div class="row sv-top">${rows > 1 ? '<span class="pick all"><label><input type="checkbox" id="sv-all"> <span data-t="selectAll"></span></label></span>' : ''}
      ${dir.length < DEPTH ? '<button class="chip" id="sv-new">➕ <span data-t="newPack"></span></button>' : ''}</div>
    <div class="saves" id="sv-list">${here.packs.map((p) => {
      const k = esc(keyOf(p)), n = allIn(saves, packs, p).length;
      return `<div class="save-item pack">${tick(keyOf(p))}
      <button class="nm" data-into="${k}"><span class="pack-pic">📦</span><span>${esc(nameOf(p))}<small>${esc(t('packCircuits', { n }))}</small></span></button>
      ${n ? `<button class="icon" data-sharepack="${k}" data-tt="sharePack">📤</button>` : ''}<button class="icon" data-delpack="${k}" data-tt="delete">🗑️</button></div>`;
    }).join('')}${here.saves.map((s) => `<div class="save-item">${tick(s.id)}
      <button class="nm" data-open="${esc(s.id)}">${ROAD_PIC.replace('class', `data-of="${esc(s.id)}" class`)}<span>${esc(s.name || t('untitled'))}<small>${cityLine(s, new Date(s.updated).toLocaleDateString(getLang()))}</small></span></button>
      <button class="icon" data-share="${esc(s.id)}" data-tt="share">📤</button><button class="icon" data-del="${esc(s.id)}" data-tt="delete">🗑️</button></div>`).join('')}${rows ? '' : `<p>${esc(dir.length ? t('packEmpty', { a: t('move') }) : t('noCircuits'))}</p>`}</div>
    <div class="row"><button class="big go" id="sv-share"></button><button class="big" id="sv-move">📁 <span data-t="move"></span></button>${dir.length ? '' : '<button class="big" id="sv-pack">📦 <span data-t="openPack"></span></button><button class="big" id="sv-recent">🕘 <span data-t="rf_title"></span></button>'}<button class="big" data-close data-t="close"></button></div>`, (b, close) => {
    const find = (id) => readSaves().find((q) => q.id === id);
    const share = async (list, name = '', from = dir) => {
      const got = (await Promise.all(list.map(async (s) => ({ c: await openSave(s), dir: dirOf(s).slice(from.length) })))).filter((x) => x.c);
      if (got.length) showShare(got, name, list.length - got.length);
    };
    const sharePack = (p) => share(allIn(saves, packs, p), nameOf(p), p);
    const pickedPacks = () => here.packs.filter((p) => picked.has(keyOf(p)));
    const pickedSaves = () => [...pickedPacks().flatMap((p) => allIn(saves, packs, p)), ...here.saves.filter((s) => picked.has(s.id))];
    const paint = () => {
      const x = $('#sv-share', b), n = pickedSaves().length, all = $('#sv-all', b);
      x.hidden = !(picked.size ? n : dir.length && inIt.length);
      x.textContent = picked.size ? `📤 ${t('share')} (${n})` : `📤 ${t('sharePack')}`;
      $('#sv-move', b).hidden = !picked.size;
      if (all) { all.checked = picked.size === rows; all.indeterminate = picked.size > 0 && picked.size < rows; }
    };
    const into = (d) => { inPack = d; picked.clear(); showSaves(); };
    const packAt = (k) => packs.find((p) => keyOf(p) === k);
    $$('[data-pick]', b).forEach((x) => x.addEventListener('change', () => { if (x.checked) picked.add(x.dataset.pick); else picked.delete(x.dataset.pick); paint(); }));
    $('#sv-all', b)?.addEventListener('change', (e) => { picked.clear(); $$('[data-pick]', b).forEach((x) => { x.checked = e.target.checked; if (x.checked) picked.add(x.dataset.pick); }); paint(); });
    // (one pack ticked and nothing else is that pack; some of what is in a pack goes under the pack's name)
    $('#sv-share', b).addEventListener('click', () => {
      const p = pickedPacks();
      if (!picked.size) sharePack(dir); else if (p.length === 1 && picked.size === 1) sharePack(p[0]); else { const l = pickedSaves(); share(l, l.length > 1 ? nameOf(dir) : ''); }
    });
    $('#sv-move', b).addEventListener('click', () => showMove(pickedPacks(), here.saves.filter((s) => picked.has(s.id)).map((s) => s.id)));
    $('#sv-new', b)?.addEventListener('click', () => askPack('newPack', '', dir, (d) => { _packs = packsOf([], [..._packs, d]); keep.set('cm-packs', JSON.stringify(_packs)); into(d); }));
    $('#sv-name', b)?.addEventListener('click', () => askPack('renamePack', nameOf(dir), dir.slice(0, -1), (d) => { inPack = d; refile((s, x) => carried(x, dir, d), (x) => carried(x, dir, d)); showSaves(); }));
    $('#sv-pack', b)?.addEventListener('click', () => pickPack());
    $('#sv-recent', b)?.addEventListener('click', () => { close(); recent.show(); });
    $$('[data-up]', b).forEach((x) => x.addEventListener('click', () => into(dir.slice(0, +x.dataset.up))));
    $$('[data-into]', b).forEach((x) => x.addEventListener('click', () => into(packAt(x.dataset.into))));
    $$('[data-share]', b).forEach((x) => x.addEventListener('click', () => { const s = find(x.dataset.share); if (s) share([s]); }));
    $$('[data-sharepack]', b).forEach((x) => x.addEventListener('click', () => sharePack(packAt(x.dataset.sharepack))));
    $$('[data-open]', b).forEach((x) => x.addEventListener('click', async () => {
      const s = find(x.dataset.open);
      if (!s) return;
      const c = await openSave(s);
      if (c) { close(); busy('busy_build', () => openEditor(c, s.id)); }
    }));
    $$('[data-del]', b).forEach((x) => x.addEventListener('click', () => confirmBox(t('confirmDelete'), () => { refile((s, d) => (s.id === x.dataset.del ? null : d), (d) => d); showSaves(); }, showSaves)));
    $$('[data-delpack]', b).forEach((x) => x.addEventListener('click', () => {
      const p = packAt(x.dataset.delpack), gone = (d) => (inside(d, p) ? null : d);
      confirmBox(t('confirmDeletePack', { name: nameOf(p), n: allIn(readSaves(), packs, p).length }), () => { refile((s, d) => gone(d), gone); showSaves(); }, showSaves);
    }));
    paint();
    drawRoads(b, (id) => { const s = find(id); return s && openSave(s); });
  });
}
// A pack's name: a new one in dir, or another name for one there.
function askPack(title, name, dir, then) {
  modal(`<h2>📦 <span data-t="${title}"></span></h2>
    <input class="text-in" id="fo-name" data-enter maxlength="28" autocomplete="off" value="${esc(name)}" data-tp="packName">
    <p class="err" id="fo-err" role="status"></p>
    <div class="row"><button class="big go" id="fo-ok" data-t="ok"></button><button class="big" id="fo-no" data-t="cancel"></button></div>`, (b) => {
    const x = $('#fo-name', b), err = (k) => { $('#fo-err', b).textContent = t(k); x.focus(); };
    $('#fo-no', b).addEventListener('click', showSaves);
    $('#fo-ok', b).addEventListener('click', () => {
      const n = cleanRoomName(x.value), d = [...dir, n], packs = allPacks();
      if (!n) return err('nameBad');
      if (n === name) return showSaves();
      if (packs.some((p) => keyOf(p) === keyOf(d))) return err('packExists');
      if (!name && packs.length >= MAX_PACKS) return err('packsFull');
      then(d);
    });
    x.focus(); x.select();
  });
}
// Where to: any pack, a new one, or out of all of them. (A pack does not go into itself.)
function showMove(movedPacks, ids) {
  const packs = allPacks(), from = inPack;
  const go = (to) => {
    const all = new Set(ids), of = (d) => { const p = movedPacks.find((q) => inside(d, q)); return p ? carried(d, p, [...to, nameOf(p)]) : d; };
    const n = ids.length + movedPacks.reduce((k, p) => k + allIn(readSaves(), packs, p).length, 0);
    refile((s, d) => (all.has(s.id) ? to : of(d)), of);
    picked.clear();
    showSaves();
    toast(t('packMoved', { n }) + ' 📦');
  };
  const row = (d) => `<button class="save-item move-to" data-to="${esc(keyOf(d))}" style="margin-left:${d.length * 18}px"${keyOf(d) === keyOf(from) || !canMove(packs, movedPacks, d) ? ' disabled' : ''}>${d.length ? `📦 <span>${esc(nameOf(d))}</span>` : '📂 <span data-t="myCircuits"></span>'}</button>`;
  modal(`<h2>📁 <span data-t="moveTo"></span></h2>
    <div class="saves">${[[], ...packs].map(row).join('')}</div>
    <div class="row">${from.length < DEPTH && canMove(packs, movedPacks, [...from, '']) ? '<button class="big go" id="mv-new">➕ <span data-t="newPack"></span></button>' : ''}<button class="big" id="mv-no" data-t="cancel"></button></div>`, (b) => {
    $$('[data-to]', b).forEach((x) => x.addEventListener('click', () => go(JSON.parse(x.dataset.to))));
    $('#mv-new', b)?.addEventListener('click', () => askPack('newPack', '', from, (d) => { _packs = packsOf([], [..._packs, d]); go(d); }));
    $('#mv-no', b).addEventListener('click', showSaves);
  });
}

// ---- sending circuits to a friend, and what a friend sent (pack.js) --------------------------------

const LINK_MAX = 8000;        // (some circuits in one link, up to here: a chat may cut a longer one; the file has no such limit)
const gameUrl = () => { const u = new URL(location.href); u.search = ''; u.hash = ''; return u.toString(); };
// (what is wrong with a pack that came; one of one's own can only be too big)
const packWhy = (e) => t({ new: 'packNew', pass: 'passwordWrong' }[e?.why] || 'packBad');

// One circuit or some: as a link or a file, by whatever the device can send with (WhatsApp, Messages, mail…).
// Both are made before a button is pressed: a browser opens its share sheet only straight from the press.
// (of: [{ c: a circuit, dir: where in the pack }]; name: the pack's, '' for loose ones; lost: could not be read)
function showShare(of, name = '', lost = 0) {
  const fit = of.filter((x) => buildable(x.c)), good = fit.map((x) => x.c), dirs = fit.map((x) => x.dir), n = good.length;
  if (!n) { toast(t('packBig'), 4000); return; }
  const one = n === 1 && !name, title = name || (one ? good[0].name || t('untitled') : `${t('appName')} (${n})`);
  lost += of.length - n;
  const link = `<div id="sh-links"><h3>🔗 <span data-t="link"></span></h3>
    <div class="row invite" id="sh-link">${navigator.share ? '<button class="chip" id="sh-send">📤 <span data-t="sendLink"></span></button>' : ''}<button class="chip" id="sh-copy">🔗 <span data-t="copyLink"></span></button></div></div>
    <p class="note" id="sh-long" data-t="packLong" hidden></p>`;
  modal(`<h2>📤 <span data-t="share"></span></h2>
    ${name ? `<p class="sh-pack">📦 <b>${esc(name)}</b> <small>${esc(t('packCircuits', { n }))}</small></p>` : ''}
    <p class="note">${good.slice(0, 6).map((c) => esc(c.name || t('untitled'))).join(', ')}${n > 6 ? ` +${n - 6}` : ''}</p>
    ${lost ? `<p class="err">${esc(t('packLeft', { n: lost }))}</p>` : ''}
    ${one ? link : ''}
    <h3>📦 <span data-t="file"></span></h3>
    <div class="row invite"><button class="chip" id="sh-file" hidden>📤 <span data-t="sendFile"></span></button><button class="chip" id="sh-save">💾 <span data-t="saveFile"></span></button></div>
    ${one ? '' : link}
    ${canLock() ? `<h3>🔒 <span data-t="packPass"></span></h3>
    <input class="text-in" id="sh-pass" type="text" maxlength="${PASS_MAX}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-tp="password">` : ''}
    <p class="note" id="sh-note" role="status"></p>
    <div class="row"><button class="big" data-close data-t="close"></button></div>`, (b) => {
    const pass = $('#sh-pass', b), btns = $$('.invite button', b), note = $('#sh-note', b);
    let job = 0, timer = 0, made = null;
    const say = (text, bad = false) => { note.textContent = text; note.className = bad ? 'err' : 'note'; };
    // (while a password is being typed nothing can be sent: what went out would not have it yet)
    const make = async () => {
      const id = ++job, p = pass ? pass.value : '';
      made = null;
      btns.forEach((x) => { x.disabled = true; });
      // (too short: the buttons can be pressed, to be told why nothing is sent)
      if (p && p.length < PASS_MIN) { say(t('packPassShort', { n: PASS_MIN }), true); btns.forEach((x) => { x.disabled = false; x.classList.add('off'); }); return; }
      try {
        const pack = await makePack(good, p, { name, dirs });
        const code = one && !p ? 'c=' + await encodeCircuit(good[0]) : 'p=' + packCode(pack);
        if (id !== job || !note.isConnected) return;
        const text = packFile(pack, `${t('packFileNote', { a: t('myCircuits'), b: t('openPack') })}\n${gameUrl()}`);
        made = { url: one || code.length <= LINK_MAX ? `${gameUrl()}#${code}` : '', file: new File([text], fileName(good, name), { type: 'text/plain' }) };
        say(t(p ? 'packLockedNote' : 'packOpenNote'));
        $('#sh-links', b).hidden = !made.url; $('#sh-long', b).hidden = !!made.url;
        let can = false;
        try { can = !!navigator.canShare?.({ files: [made.file] }); } catch { /* it cannot */ }
        $('#sh-file', b).hidden = !can;
        btns.forEach((x) => { x.disabled = false; x.classList.remove('off'); });
      } catch (e) { console.warn(e); if (id === job) say(t('packBig'), true); }
    };
    pass?.addEventListener('input', () => { job++; made = null; btns.forEach((x) => { x.disabled = true; }); clearTimeout(timer); timer = setTimeout(make, 350); });
    const send = (data, otherwise) => navigator.share(data).catch((e) => { if (e.name !== 'AbortError') otherwise(); });
    const copy = async () => { const { url } = made; try { await navigator.clipboard.writeText(url); toast(t('linkCopied') + ' 🔗'); } catch { prompt('', url); } };
    const save = () => { const { file } = made; recent.save(file, file.name, { keep: true, types: PACK_TYPES }).catch((e) => { console.warn(e); toast(t('rf_failed')); }); };
    const press = (id, f) => $(id, b)?.addEventListener('click', () => { if (made) f(); else if (pass) { pass.focus(); note.scrollIntoView({ block: 'nearest' }); } });
    press('#sh-send', () => send({ title, url: made.url }, copy));
    press('#sh-copy', copy);
    press('#sh-file', () => send({ files: [made.file] }, save));
    press('#sh-save', save);
    make();
  });
}

const packInput = Object.assign(document.createElement('input'), { type: 'file', accept: '.txt,text/plain' });
packInput.addEventListener('change', () => { const f = packInput.files[0]; packInput.value = ''; if (f) takeFile(f); });
const PACK_TYPES = [{ description: 'Circuit Maker', accept: { 'text/plain': ['.txt'] } }];
// (from: where the dialog begins, 'downloads'…; '': where it was the last time)
async function pickPack(from = '') {
  if (!window.showOpenFilePicker) { packInput.click(); return; }
  try {
    const [h] = await showOpenFilePicker({ types: PACK_TYPES, ...(from ? { startIn: from } : { id: 'packs' }) });
    await takeFile(await h.getFile(), h);
  } catch (e) { if (e.name !== 'AbortError') packInput.click(); }
}
// The pack files opened and saved here, to find them again (recent-files.js). A small copy of each is kept, for the
// browsers that cannot open a file a second time by themselves.
const WORDS = { close: 'close', cancel: 'cancel', ok: 'ok', place_downloads: 'rf_downloads' };
const recent = recentFiles({
  app: 'circuit', say: toast, places: ['files', 'downloads', 'desktop', 'documents'],
  text: (k) => { const key = WORDS[k] || 'rf_' + k, s = t(key); return s === key ? undefined : s; },
  choose: (from) => pickPack(from === 'files' ? '' : from),
  open: ({ file, handle }) => takeFile(file, handle),
});
// (or dropped on the page; whatever else is dropped does not take the page away from the game)
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', async (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files[0];
  if (!f || screen === 'race') return;
  // (its handle can be asked for only now)
  const h = [...e.dataTransfer.items].find((i) => i.kind === 'file')?.getAsFileSystemHandle?.();
  takeFile(f, await h?.catch(() => null));
});
// (only what really is a pack gets on the list of files)
const takeFile = (f, handle) => takePack(async () => {
  if (f.size > MAX_FILE) throw new PackError('big');
  const bytes = fromFile(await f.text());
  recent.opened({ name: f.name, size: f.size, handle: handle?.kind === 'file' ? handle : undefined, copy: new Blob([f], { type: 'text/plain' }) });
  return bytes;
}, nameFromFile(f.name));
addEventListener('keydown', (e) => {
  if (screen !== 'home' || busyN || !(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== 'o' || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  $('#modal').hidden = true;
  if (e.shiftKey) recent.show(); else pickPack();
});
// A file shared to the installed game (sw.js keeps it until now), one opened with it, and the shortcuts of its icon.
async function fromOutside() {
  const q = new URLSearchParams(location.search), go = q.get('go');
  if (q.has('shared') || go) { q.delete('shared'); q.delete('go'); history.replaceState(null, '', location.pathname + (q.size ? '?' + q : '') + location.hash); }
  window.launchQueue?.setConsumer(async ({ files }) => { if (files?.[0] && screen !== 'race') takeFile(await files[0].getFile(), files[0]); });
  try {
    const kept = await caches.open('shared-circuit'), [key] = await kept.keys();
    if (key) { const r = await kept.match(key), name = decodeURIComponent(r.headers.get('X-Name') || '') || 'circuits.txt'; await kept.delete(key); takeFile(new File([await r.blob()], name, { type: 'text/plain' })); return; }
  } catch { /* no cache here: nothing was shared */ }
  if (go === 'circuits') showSaves(); else if (go === 'files') recent.show();
}

// What a friend sent. It is shown first: nothing goes into the list until it is asked for.
async function takePack(read, called = '') {
  try {
    const bytes = await read();
    if (isLocked(bytes)) askPackPass(bytes, called); else showPack(await openPack(bytes), called);
  } catch (e) { console.warn(e); toast(packWhy(e), 5000); }
}
function askPackPass(bytes, called) {
  modal(`<h2>🔒 <span data-t="packAsk"></span></h2>
    <input class="text-in" id="pk-pass" data-enter type="text" maxlength="${PASS_MAX}" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-tp="password">
    <p class="err" id="pk-err"></p>
    <div class="row"><button class="big go" id="pk-ok" data-t="open"></button><button class="big" data-close data-t="cancel"></button></div>`, (b) => {
    const go = $('#pk-ok', b), pass = $('#pk-pass', b), err = $('#pk-err', b);
    go.addEventListener('click', async () => {
      go.disabled = true; err.textContent = '';
      try { const got = await openPack(bytes, pass.value); if (go.isConnected) showPack(got, called); }
      catch (e) { err.textContent = packWhy(e.why === 'locked' ? { why: 'pass' } : e); pass.focus(); }
      go.disabled = false;
    });
    pass.focus();
  });
}
// The circuits in it, to choose from. One's own are never touched: each that is added is a new circuit in the
// list, and only as many go in as there is room for (nothing is pushed out to make some). They go into a pack of
// the name it came with, or another; into one's own of that name if there is one.
async function showPack({ name = '', circuits, dirs = [], left }, called = '') {
  await savesReady;
  if (!circuits.length) { toast(t('packBad'), 5000); return; }
  const codes = (await Promise.all(circuits.map(packSave)));
  const mine = new Set(readSaves().map((s) => s.code).filter(Boolean)), have = codes.map((c) => mine.has(c.code));
  const room = () => Math.max(0, MAX_SAVES - readSaves().length);
  let free = room();
  const on = new Set(circuits.map((_, k) => k).filter((k) => !have[k] && free-- > 0));
  // (one circuit by itself needs no pack)
  const alone = circuits.length === 1 && !name && !dirs[0]?.length, groups = packsOf(dirs.map((dir) => ({ dir })));
  const row = (c, k) => `<label class="save-item pick"><input type="checkbox" data-k="${k}"${on.has(k) ? ' checked' : ''}>
      <span class="nm">${ROAD_PIC.replace('class', `data-of="${k}" class`)}<span>${esc(c.name || t('untitled'))}<small>${cityLine(c, have[k] ? esc(t('packHave')) : '')}</small></span></span></label>`;
  const rowsIn = (d) => circuits.map((c, k) => (keyOf(dirs[k] || []) === keyOf(d) ? row(c, k) : '')).join('');
  modal(`<h2>📦 <span data-t="packFor"></span></h2><p class="note" data-t="packChoose"></p>
    ${alone ? '' : `<h3 data-t="packName"></h3><input class="text-in" id="pk-name" data-enter maxlength="28" autocomplete="off" value="${esc(name || called)}" data-tp="noPack"><p class="err" id="pk-bad" role="status"></p>`}
    ${left ? `<p class="err">${esc(t('packLeft', { n: left }))}</p>` : ''}
    <div class="saves">${rowsIn([])}${groups.map((d) => { const r = rowsIn(d); return r && `<h3 class="in-pack">📦 ${packPath(d)}</h3>${r}`; }).join('')}</div>
    <p class="err" id="pk-room" role="status"></p>
    <div class="row"><button class="big go" id="pk-add"></button><button class="big" data-close data-t="cancel"></button></div>`, (b) => {
    const add = $('#pk-add', b);
    const paint = () => {
      const r = room();
      add.textContent = `➕ ${t('packAdd', { n: on.size })}`;
      add.disabled = !on.size || on.size > r;
      $('#pk-room', b).textContent = on.size > r || !r ? t('packRoom', { n: r }) : '';
    };
    $$('[data-k]', b).forEach((x) => x.addEventListener('change', () => { if (x.checked) on.add(+x.dataset.k); else on.delete(+x.dataset.k); paint(); }));
    add.addEventListener('click', () => {
      if (!on.size || on.size > room()) { paint(); return; }
      const typed = alone ? '' : $('#pk-name', b).value.trim(), into = cleanRoomName(typed);
      if (typed && !into) { $('#pk-bad', b).textContent = t('nameBad'); $('#pk-name', b).focus(); return; }
      const base = into ? [into] : [];
      const at = Date.now(), k = [...on].sort((p, q) => p - q);
      // (its place in the list, its name and its city are taken from the circuit itself, as for one's own)
      writeSaves([...k.map((i, j) => {
        const c = circuits[i];
        return inDir({ id: newId(), name: c.name, city: c.city, ...(c.place && { place: c.place }), updated: at - j, road: c.track.pts.length >= 2, ...codes[i] }, [...base, ...(dirs[i] || [])].slice(0, DEPTH));
      }), ...readSaves()]);
      syncMade();
      if (screen === 'home') fillCard();
      inPack = base; picked.clear();
      showSaves();
      toast(t('packAdded', { n: k.length }) + ' 📦');
    });
    paint();
    drawRoads(b, (k) => circuits[k]);
  });
}

// ---- screens --------------------------------------------------------------------------------

function show(name) {
  screen = name;
  $('#home').hidden = name !== 'home';
  $('#editor').hidden = name !== 'editor';
  $('#race').hidden = name !== 'race';
  globe.setActive(name === 'home');
  if (name !== 'home') citySearch.suspend();
  if (name === 'home') {
    if (_madeDirty) { _madeDirty = false; globe.setMade(madeIn()); }
    fillCard();
  }
  editor.active = name === 'editor';
  world.setLook(name === 'race' ? 'race' : 'build');
  renderer.toneMapping = name === 'home' ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  perf.warm = perf.t = perf.frames = 0;
  if (name !== 'race') {
    silence();
    if (post) post.dispose();
  }
}

// ---- home: the globe -------------------------------------------------------------------------

let pickedCity = null;
// One's own circuits in the chosen city, to open again (those with a road first, then the newest), and then
// the button below makes a new one. Before, a city one had built in only ever offered an empty new circuit.
function fillCard() {
  const c = pickedCity, card = $('#city-card');
  if (!c) return;
  const mine = readSaves().filter((s) => s.city === c.id).sort((a, b) => (b.road === true) - (a.road === true) || (b.updated || 0) - (a.updated || 0)).slice(0, 4);
  const box = $('.cc-mine', card);
  box.innerHTML = mine.map((s) => `<button class="mine" data-open="${esc(s.id)}">${s.road ? '🏁' : '📂'} <span>${esc(s.name || t('untitled'))}</span></button>`).join('');
  box.hidden = !mine.length;
  $$('[data-open]', box).forEach((x) => x.addEventListener('click', async () => {
    const s = readSaves().find((q) => q.id === x.dataset.open), saved = s && (await openSave(s));
    if (saved) busy('busy_build', () => openEditor(saved, s.id));
  }));
  const build = $('#btn-build');
  build.dataset.t = mine.length ? 'newCircuit' : 'buildHere';
  build.textContent = (mine.length ? '➕ ' : '') + t(build.dataset.t);
  build.classList.toggle('go', !mine.length);
}
globe.onPick = (c) => {
  unlock(); sfx.click();
  pickedCity = c;
  globe.focus(c);
  const card = $('#city-card');
  $('.cc-flag', card).textContent = flagOf(c.cc);
  $('.cc-name', card).textContent = c.name;
  $('.cc-area', card).textContent = cityArea(c);
  $('.cc-lms', card).textContent = c.lm.map((id) => LM_ICON[id] || '🏛️').join('');
  fillCard();
  card.hidden = false;
  $('#home').classList.add('picked');           // (the hint how to pick one has done its work)
  citySearch.clear();
};
$('#btn-build').addEventListener('click', () => {
  if (!pickedCity) return;
  const c = newCircuit(pickedCity);
  // (a new circuit starts with the rules last chosen, its weather and time of day its own)
  try { const last = JSON.parse(keep.get('cm-rules') || 'null'); if (last) c.rules = sanitizeRules({ ...last, weather: c.rules.weather, time: c.rules.time }); } catch { /* none kept */ }
  c.name = cleanRoomName(`${pickedCity.name} GP`) || '';
  busy('busy_build', () => { openEditor(c, null); hint('hint_draw'); });
});
const citySearch = attachCitySearch(globe, modal);
$('#btn-saves').addEventListener('click', showSaves);
$('#btn-team').addEventListener('click', () => askProfile());
// (in a room already – its host can be at the globe, by the city button – it is that room's dialog)
$('#btn-join').addEventListener('click', () => (room ? showLobby() : showRooms()));
$('#btn-lang').addEventListener('click', () => {
  modal(`<h2>🌐 <span data-t="language"></span></h2><div class="langs">${LANGS.map(([c, n, f]) => `<button data-l="${c}" class="${c === getLang() ? 'on' : ''}">${f} ${n}</button>`).join('')}</div>`, (b, close) => {
    $$('[data-l]', b).forEach((x) => x.addEventListener('click', async () => { await setLang(x.dataset.l); close(); }));
  });
});
function showGraphics() {
  const labels = ['assist_low', 'assist_medium', 'assist_high', 'ultra'];
  const options = ['graphicsAuto', ...labels].map((key, i) => {
    const id = i - 1, active = id === (fixed ?? -1);
    const suffix = id < 0 && active ? ' · ' + t(labels[tier]) : '';
    return `<button data-quality="${id}" aria-pressed="${active}" class="${active ? 'on' : ''}">${active ? '✓ ' : ''}${esc(t(key) + suffix)}</button>`;
  });
  modal(`<h2>🎨 <span data-t="graphics"></span></h2><div class="langs">${options.join('')}</div>
    <p class="note"><strong data-t="ultra"></strong> · <span data-t="ultraInfo"></span></p>
    <button class="big" data-close data-t="close"></button>`, (b, close) => {
    for (const btn of $$('[data-quality]', b)) btn.onclick = () => {
      fixed = fixedTier(btn.dataset.quality);
      keep.set('cm-graphics', fixed ?? 'auto');
      tier = fixed ?? tierOf(keep.get('cm-tier'), TOP);
      Object.assign(perf, { t: 0, frames: 0, warm: 0, good: 0, tried: false });
      close(); applyTier();
    };
  });
}
$('#btn-graphics').onclick = showGraphics;
racer.onGraphics = showGraphics;
const paintMute = () => { $('#btn-mute').textContent = isMuted() ? '🔇' : '🔊'; };
$('#btn-mute').addEventListener('click', () => { setMuted(!isMuted()); paintMute(); if (!isMuted()) { unlock(); sfx.click(); } });
paintMute();
racer.onSound = paintMute;                      // (the same switch in the pause menu)

const LM_ICON = {
  galata: '🗼', domes: '🕌', bridgeSusp: '🌉', tvtower: '📡', tallTower: '🏢', clocktower: '🕰️', yachts: '🛥️', bigben: '🕰️', wheel: '🎡',
  towerBridge: '🌉', eiffel: '🗼', arch: '⛩️', colosseum: '🏟️', domeChurch: '⛪', spires: '⛪', gate: '🏛️', twinDomes: '⛪', mountains: '🏔️',
  palace: '🏰', belem: '🏰', windmill: '🌬️', canalHouses: '🏘️', atomium: '⚛️', castle: '🏰', parliament: '🏛️', parthenon: '🏛️', onion: '🕌',
  kremlin: '🏰', casino: '🎰', spire: '📍', palaceTower: '🏢', burj: '🏙️', sailHotel: '⛵', palms: '🌴', ringTower: '💍', pyramids: '🔺',
  sphinx: '🦁', minaret: '🕌', tableMountain: '⛰️', lighthouse: '🗼', acacias: '🌳', tokyoTower: '🗼', fuji: '🗻', pagoda: '🛕', castleJp: '🏯',
  temple: '🛕', greatWall: '🧱', pearlTower: '🗼', skyline: '🌆', junk: '⛵', seoulTower: '🗼', marinaTowers: '🏨', twinTowers: '🏢', stupa: '🛕',
  gateway: '⛩️', tajDome: '🕌', indiaGate: '⛩️', flameTowers: '🔥', operaHouse: '🎭', archBridge: '🌉', needleTower: '🗼', liberty: '🗽',
  observatory: '🔭', goldenGate: '🌉', sphere: '🟡', bean: '🫘', capitol: '🏛️', cnTower: '🗼', biosphere: '🔮', sunPyramid: '🔺', angel: '👼',
  sugarloaf: '⛰️', redeemer: '✝️', obelisk: '📍',
};

// landmark names on their buttons (proper names: the same in every language)
const LM_NAME = {
  galata: 'Galata', domes: 'Domes', bridgeSusp: 'Bridge', tvtower: 'TV tower', tallTower: 'Tower', clocktower: 'Clock tower', yachts: 'Yachts',
  bigben: 'Big Ben', wheel: 'Big wheel', towerBridge: 'Tower Bridge', eiffel: 'Eiffel', arch: 'Arc', colosseum: 'Colosseo', domeChurch: 'Dome',
  spires: 'Spires', gate: 'Brandenburg', twinDomes: 'Twin towers', mountains: 'Alps', palace: 'Palace', belem: 'Belém', windmill: 'Windmill',
  canalHouses: 'Canal houses', atomium: 'Atomium', castle: 'Castle', parliament: 'Parliament', parthenon: 'Parthenon', onion: 'St Basil', kremlin: 'Kremlin',
  casino: 'Casino', spire: 'Spire', palaceTower: 'Palace tower', burj: 'Burj', sailHotel: 'Sail hotel', palms: 'Palms', ringTower: 'Ring tower',
  pyramids: 'Pyramids', sphinx: 'Sphinx', minaret: 'Minaret', tableMountain: 'Table Mountain', lighthouse: 'Lighthouse', acacias: 'Acacias',
  tokyoTower: 'Tokyo Tower', fuji: 'Fuji', pagoda: 'Pagoda', castleJp: 'Castle', temple: 'Temple', greatWall: 'Great Wall', pearlTower: 'Pearl Tower',
  skyline: 'Skyline', junk: 'Junk boat', seoulTower: 'N Tower', marinaTowers: 'Marina Bay', twinTowers: 'Petronas', stupa: 'Stupa', gateway: 'Gateway',
  tajDome: 'Taj', indiaGate: 'India Gate', flameTowers: 'Flame Towers', operaHouse: 'Opera House', archBridge: 'Harbour Bridge', needleTower: 'Needle',
  liberty: 'Liberty', observatory: 'Observatory', goldenGate: 'Golden Gate', sphere: 'Sphere', bean: 'Bean', capitol: 'Capitol', cnTower: 'CN Tower',
  biosphere: 'Biosphere', sunPyramid: 'Pyramid', angel: 'Angel', sugarloaf: 'Sugarloaf', redeemer: 'Redeemer', obelisk: 'Obelisco',
};

// ---- the editor --------------------------------------------------------------------------------

function openEditor(c, id, readOnly = false) {
  // (pristine: a new circuit as it was made, to tell whether anything of one's own is in it yet)
  current = { id: id || newId(), circuit: c, pristine: id || readOnly ? null : JSON.stringify(sanitizeCircuit(c)) };
  editor.readOnly = readOnly;
  editor.load(c);
  show('editor');
  setViewing(false);
  fillEditorUi();
  setTool(c.track.pts.length >= 3 ? 'move' : 'draw');
  if (!readOnly && !id) autosave();
}

// the road's own buttons: join the ends of a road still being laid, and start it again
function roadButtons() {
  const tr = editor.circuit && editor.circuit.track;
  $('#ed-close').hidden = editor.readOnly || !(tr && tr.open && tr.pts.length >= 3);
  $('#ed-clear').hidden = editor.readOnly || !(tr && tr.pts.length);
  $('#ed-undo').disabled = !editor.canUndo;
  $('#ed-redo').disabled = !editor.canRedo;
}
$('#ed-close').addEventListener('click', () => { sfx.click(); if (editor.closeTrack()) hint('loopClosed'); });
$('#ed-clear').addEventListener('click', () => { sfx.click(); editor.clearTrack(); setTool('draw'); });
// (a road with open ends is not a track yet: going racing joins them, as a drawing's ends always were)
function finishRoad() {
  const c = current.circuit;
  if (c.track.open && c.track.pts.length) { if (!editor.closeTrack()) return false; toast(t('closedForYou')); }
  return true;
}
editor.onChange = (c) => {
  autosave();
  fillEditorUi(true);
  if (room?.isHost) { clearTimeout(editor.sendTimer); editor.sendTimer = setTimeout(() => room.setCircuit(c), 500); }
};
editor.onHint = (k) => hint(k);
// (how much of each side of the screen the bars and the panels take: what is framed is framed between them)
editor.insets = () => {
  if ($('#editor').classList.contains('viewing')) return { l: 0, r: 0, t: 60, b: 90 };
  const side = (id) => (innerWidth > 900 ? $(id).offsetWidth : 0);
  return { l: side('#ed-left'), r: side('#ed-right'), t: $('#ed-top').offsetHeight, b: $('#ed-bottom').offsetHeight };
};
editor.onTouch = () => { $('#ed-hint').textContent = ''; openSide(null); };   // (building has begun: nothing in its way)
// (the road: it can only be taken away; its bar has that one button)
editor.onSelect = (p) => { $('#ed-select').hidden = !(p || editor.roadHeld) || editor.readOnly; $('#ed-select').classList.toggle('road', !p && editor.roadHeld); };

function setTool(id) {
  editor.setTool(id);
  $$('#editor [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === id));
  $('#ed-pieces').hidden = id !== 'pieces';
  const h = { draw: 'hint_draw', pieces: 'hint_pieces', points: 'hint_points', erase: 'hint_erase', move: 'hint_move', zone: 'hint_zone', szone: 'hint_szone', pitbox: 'hint_pitbox', pitlane: 'hint_pitlane', kerb: 'hint_kerb', bridge: 'hint_bridge', wall: 'hint_wall', start: 'hint_start', hill: 'hint_hill' }[id];
  hint(h || (id.startsWith('paint:') ? 'hint_paint' : id.startsWith('place:') || id.startsWith('lm:') ? 'hint_place' : ''));
  openSide(null);
  // (picked with a key, or from the road's state: the tool is scrolled to where it can be seen)
  const on = $('#ed-strip .tool.on');
  if (on) on.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}
// the side panels of a small screen: one at a time (null: none)
function openSide(id) {
  for (const s of ['left', 'right']) {
    const on = s === id;
    $('#ed-' + s).classList.toggle('open', on);
    $('#ed-open-' + s).classList.toggle('on', on);
    $('#ed-open-' + s).setAttribute('aria-expanded', String(on));
  }
}
// a row that scrolls sideways: it fades out where there is more of it, and a mouse's wheel moves it
function sideScroller(el) {
  const mark = () => { const x = el.scrollLeft, max = el.scrollWidth - el.clientWidth; el.classList.toggle('more-l', x > 4); el.classList.toggle('more-r', x < max - 4); };
  el.addEventListener('scroll', mark, { passive: true });
  el.addEventListener('wheel', (e) => { if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return; e.preventDefault(); el.scrollLeft += e.deltaY; }, { passive: false });
  if (typeof ResizeObserver === 'function') { const o = new ResizeObserver(mark); o.observe(el); for (const c of el.children) o.observe(c); }
  mark();
}
sideScroller($('#ed-strip'));

$$('#editor [data-tool]').forEach((b) => b.addEventListener('click', () => { sfx.click(); setTool(b.dataset.tool); }));
$('#ed-undo').addEventListener('click', () => editor.undo());
$('#ed-redo').addEventListener('click', () => editor.redo());
let topView = true;
$('#ed-view').addEventListener('click', () => { topView = !topView; editor.setView(topView); });
$('#ed-fit').addEventListener('click', () => editor.frame());
// the lap's fastest stretches and slowest corners, shown on the road
$('#ed-speeds').classList.toggle('on', editor.showSpeeds);
$('#ed-speeds').addEventListener('click', () => { sfx.click(); editor.setShowSpeeds(!editor.showSpeeds); $('#ed-speeds').classList.toggle('on', editor.showSpeeds); if (editor.showSpeeds) toast(t('speedsTip'), 3200); });
for (const s of ['left', 'right']) $('#ed-open-' + s).addEventListener('click', () => openSide($('#ed-' + s).classList.contains('open') ? null : s));
$('#ed-back').addEventListener('click', () => { saveCurrent(true); leaveRoom(); show('home'); });
$('#ed-name').addEventListener('change', (e) => {
  const n = cleanRoomName(e.target.value);
  e.target.value = n;
  editor.change([], (c) => { c.name = n; });
  world.updateTrackSign();
});
$('#ed-city').addEventListener('click', () => { saveCurrent(true); show('home'); });
$('#ed-examples').addEventListener('click', showExamples);
$('#ed-sponsor').addEventListener('click', showSponsor);
// (Race asks how the race is to be – laps, computer cars, the help – and then starts it)
$('#ed-race').addEventListener('click', () => { if (raceable()) showRules(() => startRace()); });
$('#ed-share').addEventListener('click', shareCircuit);
$('#ed-friends').addEventListener('click', () => (room ? showLobby() : askRoom()));
$('#ed-room').addEventListener('click', showLobby);
$('#ed-autokerb').addEventListener('click', () => editor.change(['track'], (c) => { c.autoKerbs = !c.autoKerbs; }));
// how smooth the road is: each tap goes on to the next level, and the road follows at once
const SMOOTH_ICON = ['✍️', '〰️', '🌊', '📏'];
function smoothButton() {
  const l = editor.smoothLevel();
  $('#ed-smooth').innerHTML = `${SMOOTH_ICON[l]}<small>${t('smooth_' + l)}</small>`;
}
$('#ed-smooth').addEventListener('click', () => {
  sfx.click();
  editor.setSmooth((editor.smoothLevel() + 1) % SMOOTH_ICON.length);
  smoothButton();
  toast(`${SMOOTH_ICON[editor.smoothLevel()]} ${t('smooth_' + editor.smoothLevel())}: ${t('smoothInfo_' + editor.smoothLevel())}`, 2600);
});
// Edit mode on: building. Off: the circuit turns slowly to be looked at, a big button brings the tools back.
function setViewing(on) {
  $('#editor').classList.toggle('viewing', on);
  $('#ed-editmode').classList.toggle('on', !on);
  editor.spin = on;
  editor.setView(on ? false : topView);
  if (on) editor.frame();
}
$('#ed-editmode').addEventListener('click', () => setViewing(!$('#editor').classList.contains('viewing')));
$('#ed-backtoedit').addEventListener('click', () => setViewing(false));
function selected(k) {
  if (k === 'rotL') editor.rotateSelected(-Math.PI / 8);
  if (k === 'rotR') editor.rotateSelected(Math.PI / 8);
  if (k === 'small') editor.scaleSelected(1 / 1.15);
  if (k === 'big') editor.scaleSelected(1.15);
  if (k === 'copy') editor.duplicateSelected();
  if (k === 'del') editor.deleteSelected();
}
$$('#ed-select [data-sel]').forEach((b) => b.addEventListener('click', () => selected(b.dataset.sel)));
// the keyboard in the editor (the same as the buttons, whose titles name the keys)
addEventListener('keydown', (e) => {
  if (screen !== 'editor' || busyN || !$modal.hidden || e.target.matches?.('input, select, textarea')) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key, mod = e.metaKey || e.ctrlKey;
  const did = (f) => { e.preventDefault(); f(); };
  if (mod) {
    if (key === 'z') did(() => (e.shiftKey ? editor.redo() : editor.undo()));
    else if (key === 'y') did(() => editor.redo());
    else if (key === 'd' && editor.selected) did(() => selected('copy'));
    return;
  }
  if (e.altKey) return;
  const step = e.shiftKey ? 0.2 : 0.08;
  switch (key) {
    case 'Escape':
      did(() => {
        if ($('#editor').classList.contains('viewing')) setViewing(false);
        else if ($$('.side.open').length) openSide(null);
        else if (editor.selected || editor.roadHeld) editor.select(null);
        else if (editor.tool !== 'move' && !editor.readOnly) setTool('move');
      });
      break;
    case 'Delete': case 'Backspace': if (editor.selected || editor.roadHeld) did(() => selected('del')); break;
    case 'r': if (editor.selected) did(() => selected(e.shiftKey ? 'rotL' : 'rotR')); break;
    case '+': case '=': did(() => (editor.selected ? selected('big') : editor.zoomBy(1 / 1.2))); break;
    case '-': case '_': did(() => (editor.selected ? selected('small') : editor.zoomBy(1.2))); break;
    case 'v': did(() => $('#ed-view').click()); break;
    case 'f': did(() => editor.frame()); break;
    case 'ArrowLeft': did(() => editor.nudge(-step, 0)); break;
    case 'ArrowRight': did(() => editor.nudge(step, 0)); break;
    case 'ArrowUp': did(() => editor.nudge(0, -step)); break;
    case 'ArrowDown': did(() => editor.nudge(0, step)); break;
    default:
  }
});

// the road pieces palette, with little drawings of each piece
(function piecesUi() {
  const box = $('#ed-pieces');
  const svg = (id) => {
    const p = PIECES[id];
    let x = 4, y = 30, d = -Math.PI / 2, path = `M${x} ${y}`;
    const n = 12;
    for (let i = 1; i <= n; i++) {
      let dd = d + (p.turn * (i - 0.5)) / n;
      if (p.wiggle) dd = d + Math.sin((i / n) * Math.PI * 2) * 0.9;
      x += Math.cos(dd) * (22 / n) * (p.len / 80); y += Math.sin(dd) * (22 / n) * (p.len / 80);
      path += ` L${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    return `<svg viewBox="-12 -12 40 48"><path d="${path}" fill="none" stroke="#1b1b2f" stroke-width="7" stroke-linecap="round"/><path d="${path}" fill="none" stroke="#9aa3ad" stroke-width="4" stroke-linecap="round"/></svg>`;
  };
  box.innerHTML = Object.keys(PIECES).map((id) => `<button class="tool" data-piece="${id}">${svg(id)}<small data-t="piece_${id}"></small></button>`).join('') + `<button class="tool" data-piece="undo">↩️<small data-t="undo"></small></button>`;
  $$('[data-piece]', box).forEach((b) => b.addEventListener('click', () => {
    sfx.click();
    // (a piece is a change like any other: the one undo takes it back)
    if (b.dataset.piece === 'undo') editor.undo(); else editor.addPiece(b.dataset.piece);
  }));
})();

let _edSpSig = '';
const TYRE_LIST = ['soft', 'medium', 'hard', 'inter', 'wet'];
// a tyre's letter (two where two share one in this language)
function tyreLetter(k) {
  const first = TYRE_LIST.map((x) => [...t('tyre_' + x)][0]), i = TYRE_LIST.indexOf(k);
  return first.filter((f) => f === first[i]).length > 1 ? [...t('tyre_' + k)].slice(0, 2).join('') : first[i];
}

function fillEditorUi(light = false) {
  const c = current?.circuit;
  if (!c) return;
  roadButtons();
  const city = cityOf(c);
  const nameEl = $('#ed-name');
  if (nameEl.value !== c.name) nameEl.value = c.name;
  const cityTxt = `${flagOf(city.cc)} ${city.name}`;
  const cityEl = $('#ed-city');
  if (cityEl.textContent !== cityTxt) cityEl.textContent = cityTxt;
  const spSig = JSON.stringify(c.sponsor);
  if (spSig !== _edSpSig) {
    _edSpSig = spSig;
    const lc = $('#ed-sponsor canvas'), g = lc.getContext('2d');
    g.clearRect(0, 0, 64, 64); drawLogo(g, c.sponsor, 32, 32, 26);
  }
  $('#ed-autokerb').classList.toggle('on', c.autoKerbs);
  smoothButton();
  if (light) return;
  const bld = ['hotel', 'waterfront', 'house', 'block', 'skyscraper', 'ferris', 'fountain', 'statue', 'balloon', 'marshal'];
  $('#ed-buildings').innerHTML = bld.map((k) => `<button class="tool" data-tool="place:${k}">${PROP_ICONS[k]}<small data-t="prop_${k}"></small></button>`).join('');
  $('#ed-landmarks').innerHTML = city.lm.map((id) => `<button class="tool" data-tool="lm:${id}" title="${id}">${LM_ICON[id] || '🏛️'}<small>${esc(LM_NAME[id] || id)}</small></button>`).join('');
  const nat = [['paint:water', 'water', 'ground_water'], ['paint:grass', 'grass', 'ground_grass'], ['paint:sand', 'sand', 'ground_sand'], ['paint:gravel', 'gravel', 'ground_gravel'], ['paint:flowers', 'flowers', 'ground_flowers'], ['paint:plaza', 'plaza', 'ground_plaza'], ['place:tree', 'tree', 'prop_tree'], ['place:palm', 'palm', 'prop_palm'], ['place:pine', 'pine', 'prop_pine'], ['place:bush', 'bush', 'prop_bush']];
  $('#ed-nature').innerHTML = nat.map(([tool, icon, key]) => `<button class="tool" data-tool="${tool}">${PROP_ICONS[icon]}<small data-t="${key}"></small></button>`).join('');
  applyDom($('#editor'));
  $$('#ed-buildings [data-tool], #ed-landmarks [data-tool], #ed-nature [data-tool]').forEach((b) => b.addEventListener('click', () => { sfx.click(); setTool(b.dataset.tool); }));
  $$('#editor .side button, #editor .tools .tool').forEach((b) => { b.disabled = editor.readOnly && b.id !== 'ed-editmode'; });
  $('#ed-race').hidden = editor.readOnly;
  $('#ed-examples').hidden = editor.readOnly;
}

// a road, small, in the middle of a canvas
function drawRoad(g, xy, open) {
  const { width: w, height: h } = g.canvas;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of xy) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const k = Math.min((w - 20) / Math.max(1, maxX - minX), (h - 20) / Math.max(1, maxY - minY));
  g.lineJoin = g.lineCap = 'round';
  g.beginPath();
  for (const [x, y] of xy) g.lineTo(w / 2 + (x - (minX + maxX) / 2) * k, h / 2 + (y - (minY + maxY) / 2) * k);
  if (!open) g.closePath();
  for (const [lw, col] of [[10, '#1b1b2f'], [6, '#9aa3ad']]) { g.strokeStyle = col; g.lineWidth = lw; g.stroke(); }
}
const _tplCache = new Map();
function showExamples() {
  modal(`<h2>🗺️ <span data-t="examples"></span></h2><div class="tpls">${TEMPLATE_ORDER.map((id) => `<button data-tpl="${id}"><canvas width="160" height="110"></canvas>${TEMPLATES[id].icon} <span data-t="tpl_${id}"></span></button>`).join('')}</div><div class="row"><button class="big" data-close data-t="close"></button></div>`, (b, close) => {
    $$('[data-tpl]', b).forEach((x) => {
      const id = x.dataset.tpl, g = $('canvas', x).getContext('2d');
      let cached = _tplCache.get(id);
      if (!cached) {
        cached = document.createElement('canvas'); cached.width = 160; cached.height = 110;
        const cg = cached.getContext('2d'), T = build({ pts: TEMPLATES[id].pts });
        if (T) {
          drawRoad(cg, Array.from({ length: T.n }, (_, i) => [T.x[i], T.y[i]]), false);
        }
        _tplCache.set(id, cached);
      }
      g.drawImage(cached, 0, 0);
      x.addEventListener('click', () => { close(); busy('busy_build', () => { editor.applyTemplate(id); setTool('move'); }); });
    });
  });
}

const SW = ['#ff3b3b', '#ff8a00', '#ffd23b', '#22c55e', '#00d1d1', '#2f7bff', '#a855f7', '#ff5fb7', '#ffffff', '#1b1b2f'];
const LP_TOOLS = [['select', '✋'], ['pen', '✏️'], ['line', '╱'], ['rect', '⬛'], ['ellipse', '⚫'], ['tri', '🔺'], ['star', '⭐'], ['heart', '❤️']];
const PEN = [...SW, '#8b5a2b', '#9ca3af'];
function showSponsor() {
  const c = current.circuit;
  const sp = { ...c.sponsor, art: (c.sponsor.art || []).map((a) => ({ ...a, p: a.p.slice() })) };
  modal(`<h2>🎨 <span data-t="designLogo"></span></h2>
    <canvas class="logo-pad"></canvas>
    <div class="lp-tools">${LP_TOOLS.map(([k, i]) => `<button data-lp="${k}" data-tt="lp_${k}">${i}</button>`).join('')}</div>
    <div class="lp-opts">
      <button id="lp-fill" data-tt="lp_fill"></button>
      ${[0, 1, 2].map((w) => `<button class="lw" data-lw="${w}" data-tt="lp_width"><i style="width:${6 + w * 6}px;height:${6 + w * 6}px"></i></button>`).join('')}
      <button id="lp-undo" data-tt="lp_undo">↩️</button><button id="lp-del" data-tt="lp_delete">🗑️</button><button id="lp-clear" data-tt="lp_clear">🧽</button>
    </div>
    <div class="swatches lp-col" id="lp-col">${PEN.map((x) => `<button style="background:${x}" data-c="${x}"></button>`).join('')}</div>
    <h3 data-t="shape"></h3><div class="seg" id="sp-shape">${SHAPES.map((s) => `<button data-s="${s}">${{ circle: '⚪', shield: '🛡️', star: '⭐', square: '⬜', diamond: '🔷', hexagon: '⬡', none: '∅' }[s]}</button>`).join('')}</div>
    <h3 data-t="colours"></h3><div class="swatches" id="sp-bg">${SW.map((x) => `<button style="background:${x}" data-c="${x}"></button>`).join('')}</div>
    <div class="swatches" id="sp-fg" style="margin-top:6px">${SW.map((x) => `<button style="background:${x}" data-c="${x}">A</button>`).join('')}</div>
    <h3 data-t="text"></h3><input class="text-in" id="sp-text" maxlength="10" value="${esc(sp.text)}">
    <h3 data-t="picture"></h3><div class="emoji-grid" id="sp-icon"><button data-i="">∅</button>${LOGO_ICONS.map((i) => `<button data-i="${i}">${i}</button>`).join('')}</div>
    <div class="row"><button class="big go" id="sp-ok" data-t="done"></button><button class="big" data-close data-t="cancel"></button></div>`, (b, close) => {
    const pad = new LogoPad($('.logo-pad', b), sp);
    // the pad's tools show what is drawn next, or what the selected shape is
    const tools = () => {
      const s = pad.selected;
      $$('[data-lp]', b).forEach((x) => x.classList.toggle('on', x.dataset.lp === pad.tool));
      const fill = s ? s.f : pad.fill, w = s ? s.w : pad.width, col = s ? s.c : pad.color;
      $('#lp-fill', b).textContent = fill ? '◼' : '◻';
      $('#lp-fill', b).style.color = col;
      $$('[data-lw]', b).forEach((x) => x.classList.toggle('on', +x.dataset.lw === w));
      $$('#lp-col button', b).forEach((x) => x.classList.toggle('on', x.dataset.c === col));
      $('#lp-del', b).disabled = !s;
      $('#lp-undo', b).disabled = !pad.undoStack.length;
    };
    pad.onSelect = tools;
    pad.onChange = tools;
    $$('[data-lp]', b).forEach((x) => x.addEventListener('click', () => { pad.setTool(x.dataset.lp); if (x.dataset.lp !== 'select') { pad.sel = -1; pad.draw(); } tools(); }));
    $('#lp-fill', b).addEventListener('click', () => { pad.setFill(!(pad.selected ? pad.selected.f : pad.fill)); tools(); });
    $$('[data-lw]', b).forEach((x) => x.addEventListener('click', () => { pad.setWidth(+x.dataset.lw); tools(); }));
    $$('#lp-col button', b).forEach((x) => x.addEventListener('click', () => { pad.setColor(x.dataset.c); tools(); }));
    $('#lp-undo', b).addEventListener('click', () => { pad.undo(); tools(); });
    $('#lp-del', b).addEventListener('click', () => { pad.remove(); tools(); });
    $('#lp-clear', b).addEventListener('click', () => { pad.clear(); tools(); });
    tools();
    const draw = () => {
      pad.draw();
      $$('#sp-shape button', b).forEach((x) => x.classList.toggle('on', x.dataset.s === sp.shape));
      $$('#sp-bg button', b).forEach((x) => x.classList.toggle('on', x.dataset.c === sp.bg));
      $$('#sp-fg button', b).forEach((x) => x.classList.toggle('on', x.dataset.c === sp.fg));
      $$('#sp-icon button', b).forEach((x) => x.classList.toggle('on', x.dataset.i === sp.icon));
    };
    $$('#sp-shape button', b).forEach((x) => x.addEventListener('click', () => { sp.shape = x.dataset.s; draw(); }));
    $$('#sp-bg button', b).forEach((x) => x.addEventListener('click', () => { sp.bg = x.dataset.c; draw(); }));
    $$('#sp-fg button', b).forEach((x) => x.addEventListener('click', () => { sp.fg = x.dataset.c; draw(); }));
    $$('#sp-icon button', b).forEach((x) => x.addEventListener('click', () => { sp.icon = x.dataset.i; draw(); }));
    $('#sp-text', b).addEventListener('input', (e) => { sp.text = cleanPlayerName(e.target.value).toUpperCase().slice(0, 10); draw(); });
    $('#sp-ok', b).addEventListener('click', () => { close(); editor.change([], (cc) => { cc.sponsor = sp; }); world.updateTrackSign(); });
    draw();
  });
}

// The race's settings, chosen as a race is begun (go: what starts it, after the choices are kept in the circuit's
// rules, where the next race starts from and a room's friends get them): the rules at a glance – how many laps,
// how many computer cars and how good, the driving help – and the rest under "More rules".
function showRules(go = null) {
  const c = current.circuit;
  const host = !room || room.isHost;
  let r = { ...c.rules };
  const seg = (key, opts, label) => `<div class="row"><label>${label}</label><div class="seg" data-key="${key}">${opts.map(([v, txt]) => `<button data-v="${v}">${txt}</button>`).join('')}</div></div>`;
  const num = (key, label, min, max) => `<div class="row"><label>${label}</label><div class="step-num" data-num="${key}" data-min="${min}" data-max="${max}"><button data-d="-1">−</button><b></b><button data-d="1">+</button></div></div>`;
  const yn = (key, label) => seg(key, [['1', '✅'], ['0', '❌']], label);
  modal(`<h2>${go ? '🏁 <span data-t="startRace"></span>' : '📋 <span data-t="rules"></span>'}</h2>
    <div class="presets">${PRESET_ORDER.map((p) => `<button data-p="${p}">${t('preset_' + p)}<small>${t('presetInfo_' + p)}</small></button>`).join('')}</div>
    ${num('laps', t('laps'), 1, 30)}${num('ai', t('opponents'), 0, 11)}
    ${seg('aiLevel', [['easy', t('level_easy')], ['normal', t('level_normal')], ['pro', t('level_pro')]], t('aiLevel'))}
    ${seg('assist', ASSISTS.map((a) => [a, t('assist_' + a)]), t('assist'))}<p class="rule-info" id="ru-assist"></p>
    <details class="more-rules"${go ? '' : ' open'}><summary data-t="moreRules"></summary>
    <div class="row"><label>${t('tyres')}</label><div class="tyres" id="ru-tyres">${TYRE_LIST.map((k) => `<button class="tyre-btn" style="--tc:${COMPOUNDS[k].color}" data-tyre="${k}" title="${t('tyre_' + k)}">${tyreLetter(k)}</button>`).join('')}</div></div>
    ${seg('tyreWear', [['0', t('wear_0')], ['1', t('wear_1')], ['2', t('wear_2')]], t('tyreWear'))}
    ${yn('fuel', '⛽ ' + t('fuel'))}${yn('pitRequired', t('pitRequired'))}
    ${seg('overtake', [['none', t('ot_none')], ['overtake', t('ot_overtake')], ['drs', t('ot_drs')]], t('overtakeHelp'))}
    ${yn('boost', t('boostButton'))}${yn('damage', t('damage'))}
    ${seg('collisions', [['bumper', t('col_bumper')], ['ghost', t('col_ghost')]], t('collisions'))}
    ${seg('offTrack', [['gentle', t('off_gentle')], ['normal', t('off_normal')]], t('offTrack'))}
    ${yn('autoThrottle', t('autoThrottle'))}${yn('catchup', t('catchup'))}${yn('flags', t('flags'))}
    ${seg('safetyCar', [['off', '❌'], ['vsc', 'VSC'], ['sc', '🚨 SC'], ['both', 'SC + VSC']], t('safetyCar'))}
    ${seg('weather', WEATHER.map((w) => [w, WEATHER_ICON[w]]), t('weather'))}<p class="rule-info" id="ru-weather"></p>
    <div id="ru-season">${seg('season', SEASONS.map((w) => [w, SEASON_ICON[w]]), t('season'))}</div>
    ${seg('time', TIMES.map((w) => [w, TIME_ICON[w]]), t('timeOfDay'))}
    <h3 data-t="flags"></h3>
    <p style="font-size:14px;line-height:1.6">🟩 ${t('flag_green')}<br>🟨 ${t('flag_yellow')}<br>🟦 ${t('flag_blue')}<br>🟥 ${t('flag_red')}<br>⬜ ${t('flag_white')}<br>🏁 ${t('flag_chequered')}</p>
    </details>
    ${host ? '' : `<p><b>${t('onlyHost')}</b></p>`}
    <div class="row">${go && host ? '<button class="big go" id="ru-ok" data-t="race"></button><button class="big" data-close data-t="cancel"></button>' : '<button class="big go" id="ru-ok" data-t="done"></button>'}</div>`, (b, close) => {
    const paint = () => {
      $$('[data-p]', b).forEach((x) => x.classList.toggle('on', x.dataset.p === r.preset));
      $$('[data-key]', b).forEach((s) => {
        const k = s.dataset.key, v = typeof r[k] === 'boolean' ? (r[k] ? '1' : '0') : String(k === 'tyreWear' ? Math.min(2, Math.round(r[k])) : r[k]);
        $$('button', s).forEach((x) => x.classList.toggle('on', x.dataset.v === v));
      });
      $$('[data-num]', b).forEach((s) => { $('b', s).textContent = r[s.dataset.num]; });
      $$('[data-tyre]', b).forEach((x) => x.classList.toggle('off', !r.compounds.includes(x.dataset.tyre)));
      $('#ru-assist', b).textContent = t('assistInfo_' + r.assist);
      $('#ru-weather', b).textContent = t('weather_' + r.weather) + (r.weather === 'changing' ? ' · ' + t('season_' + r.season) + ' – ' + t('changingInfo') : '');
      $('#ru-season', b).hidden = r.weather !== 'changing';
    };
    if (host) {
      $$('[data-p]', b).forEach((x) => x.addEventListener('click', () => { r = makeRules(x.dataset.p, { weather: r.weather, time: r.time, season: r.season }); paint(); }));
      $$('[data-key]', b).forEach((s) => $$('button', s).forEach((x) => x.addEventListener('click', () => {
        const k = s.dataset.key, cur = r[k];
        r[k] = typeof cur === 'boolean' ? x.dataset.v === '1' : (k === 'tyreWear' ? +x.dataset.v : x.dataset.v);
        paint();
      })));
      // (the tyres there are to race on: at least one)
      $$('[data-tyre]', b).forEach((x) => x.addEventListener('click', () => {
        const k = x.dataset.tyre, has = r.compounds.includes(k);
        if (has && r.compounds.length > 1) r.compounds = r.compounds.filter((y) => y !== k);
        else if (!has) r.compounds = [...r.compounds, k];
        paint();
      }));
      $$('[data-num]', b).forEach((s) => $$('button', s).forEach((x) => x.addEventListener('click', () => {
        const k = s.dataset.num;
        r[k] = Math.max(+s.dataset.min, Math.min(+s.dataset.max, r[k] + +x.dataset.d));
        paint();
      })));
    }
    $('#ru-ok', b).addEventListener('click', () => {
      close();
      if (!host) return;
      const weatherChanged = r.weather !== c.rules.weather || r.time !== c.rules.time, otChanged = r.overtake !== c.rules.overtake;
      // (unchanged rules are no change to undo)
      if (JSON.stringify(sanitizeRules(r)) !== JSON.stringify(c.rules)) editor.change(otChanged ? ['track'] : [], (cc) => { cc.rules = sanitizeRules(r); });
      keep.set('cm-rules', JSON.stringify(sanitizeRules(r)));
      if (weatherChanged) world.setWeather(r.weather, r.time);
      if (go) go();
    });
    paint();
  });
}

function shareCircuit() { showShare([{ c: sanitizeCircuit(current.circuit), dir: [] }]); }

// ---- racing -------------------------------------------------------------------------------------

// whether the circuit on the screen can be raced (an open road is closed first); if not, the child is shown why
function raceable() {
  const c = current.circuit;
  if (!finishRoad()) return false;
  if (!c.track.pts.length || !build(c.track)) { hint('needTrack'); if (!room || room.isHost) setTool('draw'); return false; }
  return true;
}

function renderRace() {
  if (post && TIERS[tier].post && post.on !== false) {
    post.floodlit = world.air ? world.air.lamps : 0;
    post.bloom = 0.05 + 0.4 * post.floodlit;
    post.render(world.scene, world.camera, world.roadMesh, world.air?.wet || 0);
  } else renderer.render(world.scene, world.camera);
}

// Compiling materials alone misses shadow passes, texture uploads and
// post-processing targets. Draw the actual grid under the loading screen
// without ticking the simulation. A guest follows the host's clock.
async function prepareGrid(host = null) {
  const race = racer.race;
  const currentGrid = () => race && screen === 'race' && racer.race === race && (!host || room === host);
  const guest = racer.net && !host;
  if (!xr.on) {
    if (!guest) await warm();
    if (!currentGrid()) return;
    racer.draw(0);
    renderRace();
    await twoFrames();
  }
  if (guest || !currentGrid()) return;
  setTimeout(() => {
    if (!currentGrid() || race.phase !== 'grid' || (host && !host.isHost)) return;
    startLights(race);
    if (host) host.lights();
  }, host ? 2500 : 1500);
}

function startRace(net = null) {
  const c = current.circuit;
  if (!raceable()) return;
  unlock();
  saveCurrent(true);
  if (net) return;
  const me = { id: 'me', name: profile.name || t('you'), team: profile.team, number: profile.number, color: profile.color, local: true };
  racer.net = null;
  busy('busy_race', async () => {
    show('race');
    racer.start(c, [me], { seed: (Math.random() * 1e9) | 0, localId: 'me', aiNames: readRivals() });
    await prepareGrid();
  });
}

racer.onExit = (where) => {
  // (a race of one's own while in a room – a solo race – is nobody else's business)
  if (room && racer.net) {
    if (where === 'again' && room.isHost) return roomStart();
    if (room.isHost) room.backToLobby(); else if (where !== 'home') room.leaveRace();
    racer.stop();
    if (where === 'home') { leaveRoom(); show('home'); return; }
    show('editor');
    editor.load(current.circuit);
    fillEditorUi();
    return;
  }
  racer.stop();
  if (where === 'again') return startRace();
  if (where === 'edit') { busy('busy_build', () => { show('editor'); editor.load(current.circuit); fillEditorUi(); }); return; }
  show('home');
};

// ---- rooms --------------------------------------------------------------------------------------

let askedNewer = 0;
function setupRoom(r) {
  // (never two rooms at once: one left behind would stay open, and in the list, with nobody in it)
  if (room && room !== r) room.close();
  room = r;
  r.on.members = (list, info = {}) => {
    if (info.joined) toast(t('joinedMsg', { name: info.joined }));
    if (info.left) toast(t('leftMsg', { name: info.left }));
    updateRoomPill();
    if (!$('#modal').hidden && $('#lobby-members')) renderMembers();
  };
  r.on.closed = () => { toast(t('hostLeft')); leaveRoom(); racer.stop(); show('home'); };
  // (its place in the room list changed, or the host changed who can join: the room's dialog says so)
  r.on.listed = () => lobbyAccess();
  r.on.room = () => { if (!$('#modal').hidden && $('#lobby-members')) showLobby(); };
  r.on.emoji = (id, e) => popEmoji(id, e);
  // (the host: a friend who leaves in the middle of a race – the computer takes their car on)
  r.on.out = (id) => { const race = racer.race; if (race && race.phase !== 'done') handOver(race, race.cars.find((c) => c.id === id)); };
  // (the host: a friend whose connection is lost in a race – the computer drives their car until they are back,
  // and gives it back after a countdown: net.js)
  const nameOf = (id) => r.members.find((m) => m.id === id)?.name || '';
  r.on.away = (id) => { const race = racer.race, car = race?.cars.find((c) => c.id === id); if (!car || race.phase === 'done') return; takeOver(race, car); racer.toast(t('playerAway', { name: nameOf(id) }), 2600, 'net'); };
  r.on.returning = (id) => { if (racer.race) racer.toast(t('playerBack', { name: nameOf(id) }), 2000, 'net'); };
  r.on.handback = (id) => { const car = racer.race?.cars.find((c) => c.id === id); if (car) handBack(car, performance.now()); };
  // The room changed hands (net.js): this screen hosts it now – its host was lost, or it is its own host's
  // again –, or it hosts it no more. A race goes on: the computer cars are driven by whoever hosts.
  r.on.promoted = (was) => {
    editor.readOnly = false;
    const race = racer.race;
    if (race && racer.net) {
      racer.net = { isHost: true };
      race.host = true;
      racer.raceDoneSent = race.phase === 'done';
      for (const car of race.cars) {
        if (car.id === r.id) continue;
        if (!car.human) driveHere(car);
        // (a friend who had left the race: the computer drives on)
        else if (!r.members.some((m) => m.id === car.id)) handOver(race, car);
      }
      if (race.phase !== 'done') {
        // (the lights had not come on yet: they do now)
        if (race.phase === 'grid') setTimeout(() => { if (racer.race === race && room === r && r.isHost) { startLights(race); r.lights(); } }, 2500);
        // this screen's own car, driven by the computer while the host was lost: back where it was then (as every
        // other car is), and the player's again after the countdown
        racer.restoreLost();
        racer.netEvent('count', { n: RESUME_S, held: false });
      }
      racer.hostChanged();
    }
    toast(t('youHost'), 2600);
    if (screen === 'editor') fillEditorUi();
    updateRoomPill();
    if (!$('#modal').hidden && $('#lobby-members')) showLobby();
  };
  r.on.demoted = () => {
    editor.readOnly = true;
    const race = racer.race;
    if (race && racer.net) {
      racer.net = { isHost: false };
      race.host = false;
      const now = performance.now();
      for (const car of race.cars) if (car.id !== r.id) letGo(car, now);
      racer.hostChanged();
    }
    if (screen === 'editor') fillEditorUi();
    updateRoomPill();
    if (!$('#modal').hidden && $('#lobby-members')) showLobby();
  };
  // (a friend came with a newer version of the game: this host is asked to update – the room waits, and is
  // opened again after the reload)
  // (asked once a minute at most, and not in the middle of a race)
  // (back in a room whose host has a newer game now: this one is updated, and goes back in after the reload)
  r.on.update = () => { racer.stop(); show('home'); leaveRoom(true); askUpdate('updateToJoin'); };
  r.on.newer = () => {
    if (Date.now() - askedNewer < 60000 || (racer.race && racer.net && racer.race.phase !== 'done')) return;
    askedNewer = Date.now();
    askUpdate('hostOldYou');
  };
  {
    r.on.circuit = (c) => { current.circuit = c; if (screen === 'editor') { editor.load(c); fillEditorUi(); } };
    // (late: this page was reloaded in the middle of the race, and goes back into it: the host's computer drives
    // its car meanwhile, and gives it back after the countdown)
    r.on.start = (m) => {
      if (!build(current.circuit.track)) return;
      const players = (Array.isArray(m.players) ? m.players : []).slice(0, 12).filter((p) => p && typeof p.id === 'string')
        .map((p) => ({ id: p.id.slice(0, 12), name: cleanPlayerName(p.name) || 'Racer', team: cleanTeamName(p.team), color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : null, number: cleanNumber(p.number), human: p.human === true, local: p.id === r.id }));
      $('#modal').hidden = true;
      racer.net = { isHost: false };
      busy('busy_race', () => {
        show('race');
        racer.start(current.circuit, players, { seed: m.seed, host: false, localId: r.id, aiNames: cleanAiNames(m.aiNames) });
        if (m.late && racer.race) {
          const race = racer.race;
          if (m.phase === 'race') { race.phase = 'race'; race.lit = 0; race.lightsT = race.goAt; race.raceT0 = race.t; } else startLights(race);
          // (the car follows the host's computer until it is given back: net.js)
          const me = racer.me;
          me.local = false; me.remote = null; me.netErr = null; me.bot = true;
          r.found();
        } else editToast();
        return prepareGrid();
      });
    };
    r.on.lights = () => { if (racer.race && racer.net) startLights(racer.race); };
    r.on.cars = (list, m, at = []) => {
      const race = racer.race;
      if (!race || !racer.net) return;
      for (let i = 0; i < list.length; i++) { const a = list[i]; if (!Array.isArray(a)) continue; const car = race.cars.find((c) => c.id === a[0]); if (car && !car.local) unpackCar(car, a, at[i]); }
      // The start is the host's: lights that were missed (this screen was not ready when they were sent) come on
      // now, and when the host's race is off, so is this one – nobody is left standing on the grid.
      if ((m.phase === 'lights' || m.phase === 'race') && race.phase === 'grid') startLights(race);
      if (m.phase === 'race' && race.phase === 'lights') race.lightsT = Math.max(race.lightsT, race.goAt);
      if (m.phase === 'done' && race.phase !== 'done') { race.phase = 'done'; race.leaderDone = true; }
      // A screen that was stopped a while (a phone put away) missed that much of the race's clock: it is put
      // forward to the host's, so lap and finish times and the weather are as long as the race really was.
      if (m.phase === 'race' && race.phase === 'race' && Number.isFinite(m.rt)) {
        const behind = m.rt + Math.max(0, performance.now() - (at[0] ?? performance.now())) / 1000 - (race.t - race.raceT0);
        if (behind > 0.5) race.t += behind;
      }
      // the host's safety car (checked: it came over the network)
      const s = m.sc;
      if (s && ['', 'vsc', 'sc', 'in'].includes(s.state) && Number.isFinite(s.prog) && Number.isFinite(s.v)) {
        race.sc.state = s.state; race.sc.prog = s.prog; race.sc.v = Math.max(0, Math.min(80, s.v));
      }
    };
    r.on.done = () => { if (racer.race && racer.net) { racer.race.phase = 'done'; racer.race.leaderDone = true; } lobbyNote(); };
    r.on.back = () => { if (!racer.net && racer.race) return; racer.stop(); show('editor'); editor.load(current.circuit); fillEditorUi(); showLobby(); };
    // the connection to the host: lost (in a race, the computer drives this car), back, the countdown, the car ours again
    r.on.net = (what, info) => {
      if (racer.race && racer.net && screen === 'race') racer.netEvent(what, info);
      else if (what === 'lost') toast(t('reconnecting'), 4000);
      else if (what === 'found') $('#toast').hidden = true;
    };
  }
  updateRoomPill();
}

// ---- the room panel: create a room, join one by its code, or pick one from the list of open rooms ----

let roomsTimer = 0;
function showRooms() {
  modal(`<h2>👫 <span data-t="friends"></span></h2>
    <div class="row"><button class="big go" id="rm-create">➕ <span data-t="createRoom"></span></button></div>
    <h3 data-t="joinFriend"></h3>
    <div class="row code-row"><input class="text-in" id="jn-code" maxlength="4" data-tp="enterCode" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="big" id="jn-go" data-t="join"></button></div>
    ${lobbyAvailable() ? `<h3 class="rooms-head"><span data-t="openRooms"></span><span id="rm-count"></span><button class="icon" id="rm-refresh" data-tt="refresh">🔄</button></h3><div class="rooms" id="rm-list"><p data-t="connecting"></p></div>` : ''}
    <div class="row"><button class="big" data-close data-t="close"></button></div>`, (b, close) => {
    $('#rm-create', b).addEventListener('click', () => { close(); askRoom(); });
    const go = () => { const c = cleanCode($('#jn-code', b).value); if (c.length === 4) { close(); joinRoom(c); } else $('#jn-code', b).focus(); };
    $('#jn-go', b).addEventListener('click', go);
    $('#jn-code', b).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    $('#rm-refresh', b)?.addEventListener('click', () => loadRooms());
    $('#rm-list', b)?.addEventListener('click', (e) => {
      const x = e.target.closest('[data-code]');
      if (!x || x.disabled) return;
      close();
      // (a room with a lock: its password is asked for first)
      if (x.dataset.locked) askPass(x.dataset.code, false, true); else joinRoom(x.dataset.code, false, '', true);
    });
    loadRooms();
  });
}
// The list, fetched now and every 8 s for as long as it is on the screen (and the game is in front).
async function loadRooms() {
  clearTimeout(roomsTimer);
  if (!$('#rm-list')) return;
  let data = null;
  if (!document.hidden) {
    try { data = await fetchRooms(); } catch (e) { console.warn('rooms:', e.message); }
    const box = $('#rm-list');
    if (!box) return;
    renderRooms(box, data);
  }
  clearTimeout(roomsTimer);
  roomsTimer = setTimeout(loadRooms, 8000);
}
function renderRooms(box, data) {
  const rooms = data && Array.isArray(data.rooms) ? data.rooms.filter((r) => r && /^[A-Z]{4}$/.test(r.code) && (!room || r.code !== room.code)).slice(0, 60) : null;
  const count = $('#rm-count');
  if (count) count.textContent = rooms && rooms.length ? ` · ${rooms.length}` : '';
  if (!rooms) { box.innerHTML = `<p>${esc(t('roomsError'))}</p>`; return; }
  if (!rooms.length) { box.innerHTML = `<p>${esc(t('noRooms'))}</p>`; return; }
  // (everything here was written by other people: shown as text, and the name is cleaned again)
  box.innerHTML = rooms.map((r) => {
    const city = cityOf(r), n = Math.max(1, r.players | 0), max = Math.max(2, r.max | 0), full = n >= max || data.full;
    return `<button class="room-item" data-code="${r.code}"${r.locked ? ' data-locked="1"' : ''}${full ? ' disabled' : ''}>
      <span class="rn">${city ? flagOf(city.cc) + ' ' : ''}${esc(cleanRoomName(r.name) || r.code)}<small>${city ? esc(city.name) : ''}${r.live ? `${city ? ' · ' : ''}🏁 ${esc(t('racingNow'))}` : ''}</small></span>
      <span class="rp">${r.locked ? '🔒 ' : ''}${n}/${max}</span></button>`;
  }).join('');
}

// A new room: its name, who can join and, from the globe, the circuit it opens with (the host can go on
// drawing it in the room: everyone sees the changes).
const ACCESS_ICON = { public: '🌍', password: '🔒', private: '👫' };
const ACCESS_KEY = { public: 'accPublic', password: 'accPassword', private: 'accPrivate' };
const accessChips = (on) => `<div class="seg acc">${['public', 'password', 'private'].map((a) => `<button class="${a === on ? 'on' : ''}" data-acc="${a}">${ACCESS_ICON[a]} <span data-t="${ACCESS_KEY[a]}"></span></button>`).join('')}</div>`;
function askRoom() {
  if (!profile.name) return askProfile(askRoom);
  if (room) return showLobby();
  // (in the editor with a circuit of one's own: the room opens with that one)
  const here = screen === 'editor' && current && !editor.readOnly;
  const saves = here ? [] : readSaves().filter((q) => q.road);
  let access = ['public', 'password', 'private'].includes(keep.get('cm-room-access')) ? keep.get('cm-room-access') : 'public';
  modal(`<h2>➕ <span data-t="createRoom"></span></h2>
    <h3 data-t="roomName"></h3>
    <input class="text-in" id="cr-name" data-enter maxlength="28" value="${esc(cleanRoomName(t('roomOf', { name: profile.name })))}">
    <h3 data-t="whoCanJoin"></h3>
    ${accessChips(access)}
    <p class="note" id="cr-hint"></p>
    <input class="text-in" id="cr-pass" data-enter maxlength="20" autocomplete="off" data-tp="password" hidden>
    ${here ? '' : `<h3 data-t="pickCircuit"></h3><select class="text-in" id="cr-circuit">
      ${[[], ...allPacks()].map((d) => {
        const rows = look(saves, [], d).saves.map((q) => { const city = cityOf(q); return `<option value="s:${esc(q.id)}">${city ? flagOf(city.cc) + ' ' : ''}${esc(q.name || t('untitled'))}</option>`; }).join('');
        return d.length && rows ? `<optgroup label="📦 ${packPath(d)}">${rows}</optgroup>` : rows;
      }).join('')}
      ${TEMPLATE_ORDER.map((id) => `<option value="t:${id}">${TEMPLATES[id].icon} ${esc(t('tpl_' + id))} (${esc(t('examples'))})</option>`).join('')}</select>`}
    <p class="err" id="cr-err"></p>
    <div class="row"><button class="big go" id="cr-ok" data-t="createRoom"></button><button class="big" data-close data-t="cancel"></button></div>`, (b, close) => {
    const sync = () => {
      $$('[data-acc]', b).forEach((x) => x.classList.toggle('on', x.dataset.acc === access));
      $('#cr-hint', b).textContent = t(ACCESS_KEY[access] + 'Hint');
      $('#cr-pass', b).hidden = access !== 'password';
    };
    $$('[data-acc]', b).forEach((x) => x.addEventListener('click', () => { access = x.dataset.acc; sync(); if (access === 'password') $('#cr-pass', b).focus(); }));
    sync();
    $('#cr-ok', b).addEventListener('click', async () => {
      const typed = $('#cr-name', b).value.trim(), name = cleanRoomName(typed), pass = cleanPass($('#cr-pass', b).value);
      if (typed && !name) { $('#cr-err', b).textContent = t('nameBad'); $('#cr-name', b).focus(); return; }
      if (access === 'password' && !pass) { $('#cr-err', b).textContent = t('typePassword'); $('#cr-pass', b).focus(); return; }
      const pick = $('#cr-circuit', b)?.value || '';
      keep.set('cm-room-access', access);
      close();
      if (!here && !(await openForRoom(pick))) { toast(t('joinFailed')); return; }
      hostRoom({ name, access, pass });
    });
  });
}
// The circuit a room made from the globe opens with: one of one's own, or an example laid out in a city
// (the one picked on the globe, else the one last built in, else any).
async function openForRoom(pick) {
  if (pick.startsWith('s:')) {
    const q = readSaves().find((x) => x.id === pick.slice(2)), c = q && (await openSave(q));
    if (!c) return false;
    await busy('busy_build', () => openEditor(c, q.id));
    return true;
  }
  const tpl = TEMPLATES[pick.slice(2)] ? pick.slice(2) : TEMPLATE_ORDER[0];
  const city = pickedCity || cityOf(readSaves()[0]) || CITIES[(Math.random() * CITIES.length) | 0];
  const c = newCircuit(city);
  c.name = cleanRoomName(`${city.name} GP`) || '';
  await busy('busy_build', () => { openEditor(c, null); editor.applyTemplate(tpl); setTool('move'); });
  return true;
}

async function hostRoom(opts = {}) {
  if (!profile.name) return askProfile(() => hostRoom(opts));
  toast(t('connecting'), 4000);
  const r = new Room();
  r.cid = current.id;
  try {
    await r.host(profile, current.circuit, opts);
  } catch (e) { console.warn(e); toast(t('joinFailed')); return; }
  $('#toast').hidden = true;
  setupRoom(r);
  showLobby();
}

// A page copied with its tab (the browser's Duplicate) brings this page's place in the room along: it is not
// taken twice. (Every page in a room answers for its place. A reloaded page marked its place as it went, and
// asks only a moment; a place without that mark – a copy of a tab still in the room – waits longer for the
// answer: the other tab may be busy drawing.)
const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('cm-room') : null;
if (tabs) tabs.onmessage = (e) => { const q = e.data; if (q && q.ask && room && room.code === q.code && room.id === q.id) tabs.postMessage({ have: q.ask }); };
function inOtherTab(s) {
  if (!tabs) return Promise.resolve(false);
  const ask = Math.random().toString(36).slice(2);
  return new Promise((ok) => {
    const t = setTimeout(() => { tabs.removeEventListener('message', on); ok(false); }, s.left ? 400 : 2500);
    const on = (e) => { if (e.data && e.data.have === ask) { clearTimeout(t); tabs.removeEventListener('message', on); ok(true); } };
    tabs.addEventListener('message', on);
    tabs.postMessage({ ask, code: s.code, id: s.id });
  });
}

// This page was in a room a moment ago (it was reloaded, or came back from the browser's Back): back in, as the
// same player – into the race, if one is on. A host whose room nobody took on opens it again.
async function resumeRoom(s) {
  if (!profile.name || room) return;
  toast(t('reconnecting'), 30000);
  const r = new Room();
  r.cid = s.cid;
  try {
    const got = await r.comeBack(s, profile);
    if (room) { r.close(); return; }
    $('#toast').hidden = true;
    if (got.hosted) {
      const c = await decodeCircuit(s.circuit).catch(() => null);
      const id = readSaves().some((x) => x.id === s.cid) ? s.cid : null;
      if (c) await busy('busy_build', () => openEditor(sanitizeCircuit(c), id));
      setupRoom(r);
      showLobby();
      return;
    }
    if (!got.circuit) throw new Error('no circuit');
    setupRoom(r);
    openEditor(got.circuit, null, !r.isHost);
    busy('busy_build', () => {});      // (its first picture under the notice; not waited for: a race may be starting)
    if (r.lateStart) { const m = r.lateStart; r.lateStart = null; r.on.start({ ...m, late: m.phase !== 'grid' }); }
    else showLobby();
  } catch (e) {
    console.warn('room, back:', e.type || e.message);
    r.close();
    $('#toast').hidden = true;
    if (e.type === 'update') askUpdate('updateToJoin', s.code, s.pass);
    else if (e.type === 'hostOld') toast(t('hostOldThem'), 5000);
    else toast(t('joinFailed'), 3000);
  }
}

// Another version of the game than the room's: the older one is updated (the page is reloaded with the new
// version), and goes back into the room after (code, pass: the room to join; none: this page's own room, kept
// over the reload by net.js).
function askUpdate(key, code = '', pass = '') {
  modal(`<h2>⬆️ <span data-t="updateTitle"></span></h2><p>${esc(t(key))}</p>
    <div class="row"><button class="big go" id="up-go" data-t="updateNow"></button><button class="big" data-close data-t="${code ? 'cancel' : 'later'}"></button></div>`, (b, close) => {
    $('#up-go', b).addEventListener('click', async () => {
      close();
      toast(t('updating'), 20000);
      if (code) history.replaceState(null, '', location.pathname + location.search + '#room=' + code + (pass ? '&pass=' + encodeURIComponent(pass) : ''));
      try { await appInfo.apply(); } catch (e) { console.warn('update:', e.message); }
      // (no newer version to be had – or a development build –: the page is loaded again all the same)
      location.reload();
    });
  });
}

// pass: the room's password (from an invite link, or typed); listed: picked from the room list
async function joinRoom(code, byLink = false, pass = '', listed = false) {
  if (!profile.name) return askProfile(() => joinRoom(code, byLink, pass, listed));
  // (by an invite link it keeps trying for a minute: the host's phone pauses the game while they are in WhatsApp
  // or Messages sending the link, and is back at the matchmaker a moment after they return to the game. A code
  // typed in gets a few tries: it may be mistyped, and a minute is long to wait to be told so.)
  let r = null;
  // (a host with an older game was asked to update: it is waited for – a minute – and then joined; one from
  // before versions cannot be asked, and is not waited for)
  const final = (e) => ['full', 'online', 'pass', 'update'].includes(e.type) || (e.type === 'hostOld' && e.legacy) || e.message === 'bad code';
  try {
    let c = null, waitHost = false;
    for (let tries = 0, until = Date.now() + (byLink ? 60000 : 9000); ; tries++) {
      toast(waitHost ? t('waitHostUpdate') : t('connecting') + (tries ? ` (${tries + 1})` : ''), 30000);
      r = new Room();
      try { c = await r.join(code, profile, pass); break; }
      catch (e) {
        if (e.type === 'hostOld' && !waitHost) { waitHost = true; until = Date.now() + 60000; }
        if (final(e) || Date.now() > until) throw e;
        console.warn('join, again:', e.type || e.message); r.close(); await new Promise((ok) => setTimeout(ok, 2500));
      }
    }
    if (!c) throw new Error('no circuit');
    $('#toast').hidden = true;
    setupRoom(r);
    openEditor(c, null, true);
    busy('busy_build', () => {});
    showLobby();
  } catch (e) {
    console.warn(e);
    r?.close();
    $('#toast').hidden = true;
    // (a room with a password: asked for – again, if the one tried was not it)
    if (e.type === 'pass') { askPass(code, !!pass, listed); return; }
    // (another version of the game: this one is older, and is updated; or the host's is)
    if (e.type === 'update') { askUpdate('updateToJoin', code, pass); return; }
    if (e.type === 'hostOld') { toast(t('hostOldThem'), 5000); return; }
    // (a room in the list that cannot be reached: the list is told, and takes it off when a second network says so)
    if (listed && !final(e)) reportUnreachable(code);
    toast(t(e.type === 'full' ? 'roomFull' : e.type === 'online' ? 'onlineFull' : 'joinFailed'), 3000);
  }
}
function askPass(code, wrong = false, listed = false) {
  modal(`<h2>🔒 <span data-t="passwordNeeded"></span></h2>
    <p class="err">${wrong ? esc(t('passwordWrong')) : ''}</p>
    <input class="text-in" id="pw-in" maxlength="20" autocomplete="off" data-tp="password">
    <div class="row"><button class="big go" id="pw-go" data-t="join"></button><button class="big" data-close data-t="cancel"></button></div>`, (b, close) => {
    const go = () => { const p = cleanPass($('#pw-in', b).value); if (!p) { $('#pw-in', b).focus(); return; } close(); joinRoom(code, false, p, listed); };
    $('#pw-go', b).addEventListener('click', go);
    $('#pw-in', b).addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    $('#pw-in', b).focus();
  });
}

// (soon: the page is going, and may be back in a moment – a reload –: the others keep this player's place a while)
function leaveRoom(soon = false) {
  if (!room) return;
  if (!soon) markLeft(room.code, room.id);
  room.close(soon);
  room = null;
  editor.readOnly = false;
  racer.net = null;
  updateRoomPill();
}

// The room, at the editor's corner: its code and how many are in it, how long the circuit has been in the making
// (or took: a race is on with it), and who is in it – the host ✏️ making it, the others ⏳ waiting. (A small
// screen shows the first two only: the whole list is in the room's dialog.)
let roomClockT = 0, roomClockRun = null;
const roomEditing = () => !!room?.edit?.run && !room.racing;
function whoIcon(m) {
  if (m.away) return ' 📡';
  if (!roomEditing()) return '';
  return m.host ? ` <span title="${esc(t('roomMaking'))}">✏️</span>` : ` <span title="${esc(t('roomWaiting'))}">⏳</span>`;
}
// how long, as a clock: 4:07, 1:02:09
const fmtDur = (ms) => {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
};
function updateRoomPill() {
  const pill = $('#ed-room');
  pill.hidden = !room;
  clearInterval(roomClockT);
  if (!room) return;
  roomClockRun = roomEditing();
  pill.innerHTML = `<div>👫 ${esc(room.code)} · ${room.members.length}<span class="rp-short" id="ed-room-short"></span></div><div class="rp-clock" id="ed-room-clock"></div>
    <div class="rp-who">${room.members.map((m) => `<div><span class="dot" style="background:${m.color}"></span>${esc(m.name)}${whoIcon(m)}</div>`).join('')}</div>`;
  roomClock();
  roomClockT = setInterval(roomClock, 1000);
}
// (every second while in a room: the clock's text only – and everything again when it starts or stops)
function roomClock() {
  if (!room) return;
  if (roomEditing() !== roomClockRun) { updateRoomPill(); if (!$('#modal').hidden && $('#lobby-members')) renderMembers(); return; }
  const ms = room.editMs(), text = ms == null ? '' : '✏️ ' + t(roomClockRun ? 'editClock' : 'editTook', { time: fmtDur(ms) });
  for (const el of [$('#ed-room-clock'), $('#lobby-clock')]) if (el && el.textContent !== text) el.textContent = text;
  // (a small screen: the time alone, beside the code)
  const short = $('#ed-room-short'), st = ms == null ? '' : ` · ✏️ ${fmtDur(ms)}`;
  if (short && short.textContent !== st) { short.textContent = st; short.title = text; }
}
// at the start of a room's race: how long its circuit took to make
function editToast() {
  const ms = room?.editMs();
  if (ms != null && ms >= 1000 && racer.race) racer.toast('✏️ ' + t('editTook', { time: fmtDur(ms) }), 2400);
}

function renderMembers() {
  const box = $('#lobby-members');
  if (!box || !room) return;
  box.innerHTML = room.members.map((m) => `<div class="member"><span class="dot" style="background:${m.color}"></span>${esc(m.name)}${m.team ? ` <small class="team">${esc(m.team)}</small>` : ''}${m.number ? ` <small>#${m.number}</small>` : ''}${m.host ? ' 👑' : ''}${whoIcon(m)}${m.id === room.id ? ` (${t('you')})` : ''}</div>`).join('');
  roomClock();
  const s = $('#lobby-start');
  if (s) s.disabled = false;
  lobbyNote();
}
// under the players: who picks the circuit, or (to a friend who came while a race is on) that they are in the next one
function lobbyNote() {
  const el = $('#lobby-note');
  if (el && room) el.textContent = t(room.isHost ? 'hostPicks' : room.racing ? 'raceOn' : 'waiting');
}

// An invite, ready to send: a line of text, the room's code and the link (last, so the chat shows it as a card).
// WhatsApp takes it by its own link. Messages (iMessage on an iPhone, an iPad or a Mac; the text messages of an
// Android phone) by an sms: link with no number, so the child's grown-up picks who it goes to: Apple wants the
// text after "&", Android after "?". A computer that is not a Mac has no such app, and gets no such button.
const APPLE = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent), ANDROID = /Android/.test(navigator.userAgent);
function inviteLinks(code, url) {
  const text = `🏁 ${t('inviteText', { code })}\n${url}`;
  return {
    text,
    whatsapp: 'https://wa.me/?text=' + encodeURIComponent(text),
    messages: APPLE ? 'sms:&body=' + encodeURIComponent(text) : ANDROID ? 'sms:?body=' + encodeURIComponent(text) : '',
  };
}

// Who can join, in the room's dialog: the host's three choices (and the password, when it is that one), and
// under them what the choice means and whether the room list has the room.
function lobbyAccess() {
  const box = $('#lobby-access');
  if (!box || !room) return;
  const a = room.access;
  if (room.isHost) {
    $$('[data-acc]', box).forEach((x) => x.classList.toggle('on', x.dataset.acc === a));
    // (the dialog drawn for a guest, who hosts now: it is drawn again in a moment)
    const row = $('#lb-pass-row', box);
    if (row) row.hidden = a !== 'password' && !box.dataset.typing;
  }
  // (a room meant for the list that the list does not have: the host is told that instead)
  const down = room.isHost && a !== 'private' && !['ok', 'wait'].includes(room.listed);
  $('#lobby-listed', box).textContent = down ? t('listDown') : `${room.isHost ? '' : ACCESS_ICON[a] + ' '}${t(ACCESS_KEY[a] + 'Hint')}`;
}

function showLobby() {
  if (!room) return;
  const url = room.inviteUrl(), inv = inviteLinks(room.code, url);
  modal(`<h2>👫 ${esc(room.name || t('friends'))}</h2>
    <div><small data-t="roomCode"></small></div>
    <div class="code-big">${room.code}</div>
    <div id="lobby-access">
      ${room.isHost ? `<h3 data-t="whoCanJoin"></h3>${accessChips(room.access)}
      <div class="row" id="lb-pass-row" hidden><input class="text-in" id="lb-pass" maxlength="20" autocomplete="off" data-tp="password" value="${esc(room.pass)}"><button class="big" id="lb-pass-set" data-t="ok"></button></div>` : ''}
      <p class="note" id="lobby-listed"></p>
    </div>
    <h3 data-t="inviteFriends"></h3>
    <div class="row invite">
      <a class="chip wa" id="lb-wa" target="_blank" rel="noopener" href="${esc(inv.whatsapp)}">🟢 <span data-t="whatsapp"></span></a>
      ${inv.messages ? `<a class="chip im" id="lb-im" href="${esc(inv.messages)}">💬 <span data-t="${APPLE ? 'imessage' : 'sms'}"></span></a>` : ''}
      ${navigator.share ? `<button class="chip" id="lb-share">📤 <span data-t="invite"></span></button>` : ''}
      <button class="chip" id="lb-copy">🔗 <span data-t="copyLink"></span></button>
    </div>
    <h3 data-t="players"></h3>
    <p class="note" id="lobby-clock"></p>
    <div class="members" id="lobby-members"></div>
    <div class="emoji-bar">${ROOM_EMOJIS.map((e) => `<button data-e="${e}">${e}</button>`).join('')}</div>
    <p id="lobby-note"></p>
    <div class="row">${room.isHost ? `<button class="big go" id="lobby-start" data-t="startRace"></button>` : ''}<button class="big" data-close data-t="close"></button><button class="big" id="lb-leave" data-t="leave"></button></div>`, (b, close) => {
    renderMembers();
    lobbyAccess();
    // (the host: who can join, changed here while the room is open – a password takes effect when it is set)
    const box = $('#lobby-access', b);
    $$('[data-acc]', b).forEach((x) => x.addEventListener('click', () => {
      const a = x.dataset.acc;
      if (a === 'password') { box.dataset.typing = '1'; $('#lb-pass-row', b).hidden = false; $('#lb-pass', b).focus(); return; }
      if (room.setAccess(a)) { keep.set('cm-room-access', a); showLobby(); }
    }));
    const setPass = () => { const p = cleanPass($('#lb-pass', b).value); if (!p) { toast(t('typePassword')); $('#lb-pass', b).focus(); return; } if (room.setAccess('password', p)) { keep.set('cm-room-access', 'password'); showLobby(); } };
    $('#lb-pass-set', b)?.addEventListener('click', setPass);
    $('#lb-pass', b)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') setPass(); });
    $('#lb-copy', b).addEventListener('click', async () => { try { await navigator.clipboard.writeText(url); toast(t('linkCopied')); } catch { prompt('', url); } });
    $('#lb-share', b)?.addEventListener('click', () => navigator.share({ title: t('appName'), text: `🏁 ${t('inviteText', { code: room.code })}`, url }).catch(() => {}));
    $$('[data-e]', b).forEach((x) => x.addEventListener('click', () => room.emoji(x.dataset.e)));
    $('#lobby-start', b)?.addEventListener('click', () => { close(); if (raceable()) showRules(() => roomStart()); else showLobby(); });
    $('#lb-leave', b).addEventListener('click', () => { close(); leaveRoom(); show('home'); });
  });
}

function roomStart() {
  const c = current.circuit;
  if (!finishRoad()) return;
  if (!c.track.pts.length || !build(c.track)) { hint('needTrack'); return; }
  const seed = (Math.random() * 1e9) | 0;
  const players = room.members.map((m) => ({ id: m.id, name: m.name, team: m.team, number: m.number, color: m.color }));
  const aiNames = readRivals();
  room.setCircuit(c).then(() => {
    room.startRace(seed, players, aiNames);
    racer.net = { isHost: true };
    busy('busy_race', () => {
      show('race');
      racer.start(c, players.map((p) => ({ ...p, local: p.id === room.id })), { seed, host: true, localId: room.id, aiNames });
      editToast();
      return prepareGrid(room);
    });
    racer.raceDoneSent = false;
  });
}

function popEmoji(id, e) {
  const who = room?.members.find((m) => m.id === id);
  const el = document.createElement('div');
  el.className = 'emoji-pop';
  el.style.left = 20 + Math.random() * 60 + '%';
  el.innerHTML = `${esc(e)}<small>${esc(who?.name || '')}</small>`;
  $('#emojis').appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

// ---- VR ------------------------------------------------------------------------------------------

xr.supported().then((ok) => { $('#ed-vr').hidden = !ok; if (ok) racer.root.querySelector('.hud-top-btns').insertAdjacentHTML('afterbegin', '<button class="mini vrb">🥽 VR</button>'); racer.root.querySelector('.vrb')?.addEventListener('click', () => xr.start('race').catch((e) => toast(String(e.message || e)))); });
$('#ed-vr').addEventListener('click', () => xr.start('edit').then(() => hint('vrEditHint')).catch((e) => toast(String(e.message || e))));
racer.xrInput = () => xr.raceInput();
xr.onPit = () => racer.togglePit();
xr.onRaceFromEdit = () => {
  // from the table into the driver's seat
  xr.toTable(false);
  startRace();
  xr.enter('race');
};
xr.onEnd = () => resize();

// ---- the loop --------------------------------------------------------------------------------------

let last = performance.now(), edDrawAt = 0, pauseDrawAt = 0, homeDrawAt = 0, homeOwed = 0;
const $modal = $('#modal');
let boardT = 0;
renderer.setAnimationLoop((now) => {
  // (real: what the race is owed, in full; dt: what the picture moves on by)
  const real = (now - last) / 1000, dt = Math.min(0.1, real);
  last = now;
  if (xr.on) {
    if (screen === 'race' && racer.race) {
      racer.frame(dt, real);
      if (room && racer.net) room.tick(dt, racer.race);
      xr.followCar(racer.shownPose());
      boardT += dt;
      if (boardT > 0.15) { boardT = 0; const me = racer.me; xr.drawBoard([`P${me.place}/${racer.race.cars.length}  ${Math.round(Math.abs(me.v) * 3.6)} ${t('kmh')}`, t('lap', { n: Math.min(me.lap + 1, racer.race.rules.laps), total: racer.race.rules.laps })], me.flag); }
    } else {
      editor.updateCamera(dt);
      world.update(dt);
      xr.editFrame(editor, dt);
    }
    renderer.render(world.scene, xr.cam);
    return;
  }
  // (something is being built or got ready: what is there now is not drawn, and the race does not run on)
  if (busyN) return;
  if (screen === 'home') {
    if (!$modal.hidden && now - homeDrawAt < 50) { homeOwed += dt; return; }
    homeDrawAt = now;
    globe.update(Math.min(0.1, dt + homeOwed)); homeOwed = 0;
    globe.render();
  } else if (screen === 'editor') {
    const active = editor.isActive ? editor.isActive(now) : true;
    // When idle in editor (e.g. reading menus or modal open), throttle WebGL renders to ~20fps to save GPU/battery
    if (!active && now - edDrawAt < 50) return;
    edDrawAt = now;
    if (editor.spin) editor.cam.yaw += dt * 0.15;
    editor.updateCamera(dt);
    world.update(dt);
    renderer.render(world.scene, world.camera);
  } else if (screen === 'race') {
    if (racer.paused && now - pauseDrawAt < 66) return;
    if (racer.paused) pauseDrawAt = now;
    racer.frame(dt, real);
    if (!racer.paused) watchSpeed(dt);
    if (room && racer.race && racer.net) {
      room.tick(dt, racer.race);
      if (room.isHost && racer.race.phase === 'done' && !racer.raceDoneSent) { racer.raceDoneSent = true; room.done(); }
    }
    renderRace();
  }
});

// ---- start -------------------------------------------------------------------------------------------

onLang(() => {
  $('#lang-name').textContent = LANGS.find((l) => l[0] === getLang())?.[1] || '';
  if (pickedCity) $('.cc-area').textContent = cityArea(pickedCity);
  if (screen === 'editor') fillEditorUi();
});

// a shared circuit or a room invite in the address
async function fromAddress() {
  const h = location.hash.slice(1);
  if (!h) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (h.startsWith('c=')) {
    const c = await decodeCircuit(h.slice(2)).catch(() => null);
    if (!c || !buildable(c)) { toast(t('packBad'), 5000); return; }
    // (the same link again: the circuit it gave then. And a full list is not made room in by a link: it is asked)
    const code = await encodeCircuit(c), same = readSaves().find((s) => s.code === code);
    if (!same && readSaves().length >= MAX_SAVES) { showPack({ circuits: [c], left: 0 }); return; }
    leaveRoom(); racer.stop();
    $('#modal').hidden = true;
    await busy('busy_build', () => openEditor(c, same ? same.id : null));
    toast(t('sharedCircuit'));
  } else if (h.startsWith('p=')) {
    if (screen === 'race' && !racer.net) racer.pause(true);
    takePack(() => fromCode(h.slice(2)));
  } else if (h.startsWith('room=') && !room) {
    // (#room=CODE, and &pass=… when the room has a password)
    const q = new URLSearchParams(h), code = cleanCode(q.get('room'));
    if (code.length !== 4) return;
    racer.stop();
    $('#modal').hidden = true;
    joinRoom(code, true, cleanPass(q.get('pass')));
  }
}

(async function boot() {
  await setLang(initialLang());
  show('home');
  markMade();
  window.__cmStarted = true;
  // the loading screen goes once the globe has been drawn
  requestAnimationFrame(() => requestAnimationFrame(() => { const b = $('#boot'); if (b) { b.classList.add('gone'); setTimeout(() => b.remove(), 400); } }));
  // (a page that was in a room a moment ago – a reload – goes back into it, unless the address says where to go)
  const linked = /^#(room|c|p)=/.test(location.hash);
  await savesReady;
  await fromAddress();
  fromOutside();
  addEventListener('hashchange', fromAddress);
  warmSoon().catch(() => {});
  if (!linked && !room) { const s = savedRoom(); if (s && !(await inOtherTab(s))) resumeRoom(s); }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
})();

// ---- fullscreen ------------------------------------------------------------------------------------

const inFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const standalone = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
const fsRequest = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
async function toggleFull() {
  if (inFull()) { try { await (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch { /* out already */ } return; }
  try { await fsRequest.call(document.documentElement, { navigationUI: 'hide' }); } catch { toast('⛶ ✕'); return; }
  // a phone racing: on its side, where the browser lets a page ask
  if (matchMedia('(pointer: coarse)').matches && screen === 'race' && window.screen.orientation?.lock) window.screen.orientation.lock('landscape').catch(() => {});
}
// (iPhone Safari has no fullscreen for pages; an installed app is fullscreen already)
for (const b of document.querySelectorAll('.fsb')) { b.hidden = !fsRequest || (standalone && !inFull()); b.addEventListener('click', () => { unlock(); toggleFull(); }); }
for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => { for (const b of document.querySelectorAll('.fsb')) b.classList.toggle('on', inFull()); resize(); });

// ---- new versions ------------------------------------------------------------------------------------

// "New version ready – tap to update", as in the other games; it waits while a race is on
const appInfo = initAppInfo({
  name: 'Circuit Maker', tag: false, notice: 'top',
  busy: () => screen === 'race' && !!racer.race && racer.race.phase !== 'done',
  lang: getLang() === 'tr' ? 'tr' : 'en', strings: appWords[getLang()],
});
appInfo.bind($('#ver-tag'), { label: true });

addEventListener('pointerdown', () => unlock(), { once: true });
// back in the game (after sending an invite, say): a host whose phone dropped the matchmaker rejoins it at once
let hiddenAt = 0;
const backInFront = () => { if (document.hidden) { hiddenAt = Date.now(); return; } if (room) room.wake(hiddenAt ? Date.now() - hiddenAt : 0); hiddenAt = 0; };
document.addEventListener('visibilitychange', backInFront);
addEventListener('pageshow', backInFront);
addEventListener('online', () => { if (room) room.wake(); });
// The page is going (closed, or gone to another address): out of the room now, said properly, so the others
// see it at once and a hosted room leaves the list – not half a minute later, when the connection is given up.
// (A browser may keep the page as it was, connection and all, for the Back button: then nobody would ever see
// that this player has gone. So a guest leaves then too, and if the page does come back it is at the globe.
// A host's room is closed only when the page is truly going: kept, it is the same room when the host is back.)
// It goes to the globe in the same breath, as every way out of a room does: the circuit on the screen was the
// host's, and must not be saved as this player's own when the page is saved a moment later.
let leftWithPage = false;
addEventListener('pagehide', (e) => {
  if (!room || (room.isHost && e.persisted)) return;
  leftWithPage = e.persisted;
  leaveRoom(true); racer.stop(); $('#modal').hidden = true; show('home');
});
// (back from the browser's Back: into the room again, as after a reload)
addEventListener('pageshow', (e) => { if (e.persisted && leftWithPage) { leftWithPage = false; const s = savedRoom(); if (s) resumeRoom(s); else toast(t('hostLeft'), 3000); } });
// (a phone seldom says a page is being closed: the circuit is saved when the page goes out of sight, too)
addEventListener('beforeunload', saveNow);
addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
// (a race of one's own waits, paused, for whoever put the game away; a room's goes on)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden || screen !== 'race' || !racer.race || xr.on) return;
  if (!racer.net && racer.race.phase === 'race' && !racer.me.finished) racer.pause(true);
  silence();
});
export { newCircuit };
// for automated checks: ?debug exposes the parts
if (new URLSearchParams(location.search).has('debug')) window.__cm = { post, editor, racer, world, globe, xr, appInfo, get room() { return room; }, get current() { return current; }, startRace, setTool, showRules, renderer, perf, get tier() { return tier; }, set tier(v) { tier = v; applyTier(); } };
