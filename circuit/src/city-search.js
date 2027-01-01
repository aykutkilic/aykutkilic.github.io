// Typing or exploring the globe opens the same worldwide directory.
// The featured pins stay usable even if that download fails.
import { CITIES, flagOf } from './cities.js?v=3ebeea7.01011127';
import { cityOf, pinId } from './places.js?v=3ebeea7.01011127';
import { cleanRoomName } from './names.js?v=3ebeea7.01011127';
import { foldCity } from './city-index.js?v=3ebeea7.01011127';
import { t, getLang, onLang } from './i18n.js?v=3ebeea7.01011127';

const countries = new Map();
function country(cc) {
  const lang = getLang();
  if (!countries.has(lang)) countries.set(lang, new Intl.DisplayNames(lang, { type: 'region' }));
  return countries.get(lang).of(cc);
}
export function cityArea(c) {
  const region = c.region && c.region !== c.name ? c.region : '';
  return [region, country(c.cc)].filter(Boolean).join(' · ');
}

function manualPin(modal, point, codes, closest, pick) {
  modal(`<h2>📍 <span data-t="pinHere"></span></h2>
    <form class="pin-form">
      <label><span data-t="city"></span><input class="text-in" name="city" maxlength="28" required autocomplete="off"></label>
      <label><span data-t="country"></span><select class="text-in" name="cc"></select></label>
      <label><span data-t="latitude"></span><input class="text-in" type="number" name="lat" min="-90" max="90" step="any" required></label>
      <label><span data-t="longitude"></span><input class="text-in" type="number" name="lon" min="-180" max="180" step="any" required></label>
      <div class="row"><button class="big go" type="submit" data-t="done"></button><button type="button" class="big" data-close data-t="cancel"></button></div>
    </form>`, (body, close) => {
    const form = body.querySelector('form'), fields = form.elements;
    for (const cc of codes.sort((a, b) => country(a).localeCompare(country(b), getLang()))) {
      fields.cc.add(new Option(flagOf(cc) + ' ' + country(cc), cc));
    }
    fields.cc.value = closest.cc;
    fields.lat.value = point.lat.toFixed(4);
    fields.lon.value = point.lon.toFixed(4);
    fields.city.focus();
    fields.city.oninput = () => fields.city.setCustomValidity('');
    form.onsubmit = (e) => {
      e.preventDefault();
      const name = cleanRoomName(fields.city.value);
      if (!name) { fields.city.setCustomValidity(t('city')); fields.city.reportValidity(); return; }
      const cc = fields.cc.value, lat = fields.lat.valueAsNumber, lon = fields.lon.valueAsNumber;
      close();
      pick(cityOf({ city: pinId(cc, lat, lon), place: { name, cc, lat, lon } }));
    };
  });
}

export function attachCitySearch(globe, modal) {
  const input = document.querySelector('#city-search'), box = document.querySelector('#city-results');
  const dismiss = document.querySelector('#city-dismiss'), info = document.querySelector('#city-info');
  const pin = document.querySelector('#city-pin'), hint = info.querySelector('span');
  let at = 0, worker, seq = 0, pending = false, enter = false, point = null;

  function reset() {
    seq++;
    at = 0;
    pending = enter = false;
    box.replaceChildren();
    info.hidden = dismiss.hidden = pin.hidden = true;
    hint.hidden = false;
  }
  function clear() {
    reset();
    point = null;
    input.value = '';
    input.blur();
  }
  function message(key) {
    const p = document.createElement('p');
    p.textContent = t(key);
    box.append(p);
  }
  function highlight(index) {
    at = index;
    box.querySelector('.on')?.classList.remove('on');
    const button = box.querySelectorAll('button')[at];
    button?.classList.add('on');
    if (at) button?.scrollIntoView({ block: 'nearest' });
    else box.scrollTop = 0;
  }
  function show({ hits, offset = 0, more = false }) {
    if (offset) box.querySelector('.more')?.remove();
    else box.replaceChildren();
    pending = false;
    if (!hits.length) message('noCity');
    for (const hit of hits) {
      const city = cityOf({ city: hit.id, place: hit });
      if (!city) continue;
      const b = document.createElement('button');
      b.textContent = flagOf(city.cc) + ' ' + city.name;
      const sub = document.createElement('small');
      sub.textContent = cityArea(hit) + (point ? ' · ' + hit.km + ' km' : '');
      b.append(sub);
      b.onclick = () => globe.onPick(city);
      box.append(b);
    }
    if (more) {
      const next = document.createElement('button');
      next.className = 'more';
      next.textContent = t('moreCities');
      next.onclick = () => { if (!pending) search(offset + hits.length); };
      box.append(next);
    }
    highlight(offset);
    if (enter) box.querySelector('button.on')?.click();
  }
  function stopWorker() {
    worker?.terminate();
    worker = null;
  }
  function failed() {
    stopWorker();
    if (!pending) return;
    reset();
    dismiss.hidden = !point;
    // No network: offer matching pins and keep the retry action available.
    const q = foldCity(input.value);
    const hits = q ? CITIES.filter((c) => foldCity(c.name).includes(q) || c.id.includes(q)) : [];
    if (hits.length) show({ hits });
    message('citiesFailed');
    const retry = document.createElement('button');
    retry.textContent = t('retry');
    retry.onclick = () => search();
    box.append(retry);
    if (!hits.length) highlight(0);
  }
  function search(offset = 0) {
    if (!offset) reset();
    const query = input.value.trim();
    if (!query && !point) return;
    dismiss.hidden = !point;
    info.hidden = false;
    pending = true;
    try {
      if (!worker) {
        worker = new Worker(new URL('./city-worker.js?v=3ebeea7.01011127', import.meta.url), { type: 'module' });
        worker.onerror = failed;
        worker.onmessage = ({ data }) => {
          if (data.seq !== seq) return;
          if (data.failed) return failed();
          if (point && data.hits.length) {
            hint.hidden = true;
            pin.hidden = false;
            pin.onclick = () => manualPin(modal, point, data.codes, data.hits[0], globe.onPick);
          }
          show(data);
        };
      }
      const request = seq;
      if (!offset) setTimeout(() => { if (seq === request && pending && !box.childElementCount) message('citiesLoading'); }, 120);
      worker.postMessage({ seq, query, point, offset });
    } catch { failed(); }
  }

  globe.onExplore = (p) => { point = p; input.value = ''; search(); };
  dismiss.onclick = clear;
  input.oninput = () => { point = null; search(); };
  input.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); clear(); return; }
    if (e.key === 'Enter' && pending) { e.preventDefault(); enter = !box.querySelector('button'); return; }
    const list = [...box.querySelectorAll('button')];
    if (!list.length) return;
    if (e.key === 'Enter') { e.preventDefault(); list[at].click(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const up = getComputedStyle(box).flexDirection === 'column-reverse';
    const step = (e.key === 'ArrowDown') !== up ? 1 : -1;
    highlight((at + step + list.length) % list.length);
  };
  onLang(() => { if (point || input.value) search(); });
  return { clear, suspend() { clear(); stopWorker(); } };
}
