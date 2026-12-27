// The fast search and the optional world directory share the same input,
// keyboard navigation and route into the editor.
import { CITIES, flagOf } from './cities.js?v=9d8f270.12271950';
import { cityOf, pinId } from './places.js?v=9d8f270.12271950';
import { cleanRoomName } from './names.js?v=9d8f270.12271950';
import { foldCity } from './city-index.js?v=9d8f270.12271950';
import { t, getLang, onLang } from './i18n.js?v=9d8f270.12271950';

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
  const toggle = document.querySelector('#city-detail'), info = document.querySelector('#city-info');
  const pin = document.querySelector('#city-pin'), hint = info.querySelector('span');
  let detailed = false, at = 0, worker, seq = 0, pending = false, enter = false, point = null;

  function reset() {
    seq++;
    at = 0;
    pending = enter = false;
    box.replaceChildren();
    pin.hidden = true;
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
    box.replaceChildren(p);
  }
  function show(hits) {
    box.replaceChildren();
    pending = false;
    if (!hits.length && input.value.trim()) message('noCity');
    for (const hit of hits) {
      const city = cityOf({ city: hit.id, place: hit });
      if (!city) continue;
      const b = document.createElement('button');
      b.textContent = flagOf(city.cc) + ' ' + city.name;
      if (detailed) {
        const sub = document.createElement('small');
        sub.textContent = cityArea(hit) + (point ? ' · ' + hit.km + ' km' : '');
        b.append(sub);
      }
      b.onclick = () => globe.onPick(city);
      box.append(b);
    }
    box.scrollTop = 0;
    const first = box.querySelector('button');
    first?.classList.add('on');
    if (enter) first?.click();
  }
  function stopWorker() {
    worker?.terminate();
    worker = null;
  }
  function failed() {
    stopWorker();
    if (!detailed) return;
    reset();
    message('citiesFailed');
    const retry = document.createElement('button');
    retry.textContent = t('retry');
    retry.onclick = search;
    box.append(retry);
  }
  function search() {
    reset();
    const query = input.value.trim();
    if (!detailed) {
      const q = foldCity(query);
      if (q) show(CITIES.filter((c) => foldCity(c.name).includes(q) || c.id.includes(q)).slice(0, 8));
      return;
    }
    pending = true;
    try {
      if (!worker) {
        worker = new Worker(new URL('./city-worker.js?v=9d8f270.12271950', import.meta.url), { type: 'module' });
        worker.onerror = failed;
        worker.onmessage = ({ data }) => {
          if (data.seq !== seq) return;
          if (data.failed) return failed();
          if (point && data.hits.length) {
            hint.hidden = true;
            pin.hidden = false;
            pin.onclick = () => manualPin(modal, point, data.codes, data.hits[0], globe.onPick);
          }
          show(data.hits);
        };
      }
      const request = seq;
      setTimeout(() => { if (seq === request && pending) message('citiesLoading'); }, 120);
      worker.postMessage({ seq, query, point });
    } catch { failed(); }
  }

  toggle.onclick = () => {
    detailed = !detailed;
    toggle.setAttribute('aria-pressed', String(detailed));
    info.hidden = !detailed;
    if (!detailed) stopWorker();
    input.dataset.tp = detailed ? 'worldSearch' : 'searchCity';
    input.placeholder = t(input.dataset.tp);
    point = null;
    globe.onExplore = detailed ? (p) => { point = p; input.value = ''; search(); } : null;
    search();
    input.focus();
  };
  input.oninput = () => { point = null; search(); };
  input.onkeydown = (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); clear(); return; }
    if (e.key === 'Enter' && pending) { e.preventDefault(); enter = true; return; }
    const list = [...box.querySelectorAll('button')];
    if (!list.length) return;
    if (e.key === 'Enter') { e.preventDefault(); list[at].click(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const up = getComputedStyle(box).flexDirection === 'column-reverse';
    const step = (e.key === 'ArrowDown') !== up ? 1 : -1;
    at = (at + step + list.length) % list.length;
    list.forEach((b, i) => b.classList.toggle('on', i === at));
    list[at].scrollIntoView({ block: 'nearest' });
  };
  onLang(() => { if (point || input.value) search(); });
  return { clear, suspend() { clear(); stopWorker(); } };
}
