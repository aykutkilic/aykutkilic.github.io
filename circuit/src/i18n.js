// Words on screen, in twelve languages. English is built in; the others are
// loaded when picked. t('key', { n: 1 }) fills {n}.
import en from './locales/en.js?v=3ebeea7.01011127';

export const LANGS = [
  ['en', 'English', '🇬🇧'], ['tr', 'Türkçe', '🇹🇷'], ['fr', 'Français', '🇫🇷'], ['es', 'Español', '🇪🇸'],
  ['nl', 'Nederlands', '🇳🇱'], ['de', 'Deutsch', '🇩🇪'], ['it', 'Italiano', '🇮🇹'], ['ru', 'Русский', '🇷🇺'], ['zh', '中文', '🇨🇳'],
  ['ar', 'العربية', '🇸🇦'], ['ja', '日本語', '🇯🇵'], ['ko', '한국어', '🇰🇷'],
];
const KEY = 'circuit.lang';
let table = en, lang = 'en';
const listeners = new Set();

export const getLang = () => lang;
export function t(key, vars) {
  let s = table[key] ?? en[key] ?? key;
  if (vars) for (const k in vars) s = s.split(`{${k}}`).join(String(vars[k]));
  return s;
}
export const onLang = (f) => listeners.add(f);

export async function setLang(code) {
  if (!LANGS.some((l) => l[0] === code)) code = 'en';
  try { table = code === 'en' ? en : (await import(`./locales/${code}.js?v=3ebeea7.01011127`)).default; lang = code; }
  catch { table = en; lang = 'en'; }
  try { localStorage.setItem(KEY, lang); } catch { /* storage unavailable */ }
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  applyDom();
  for (const f of listeners) f(lang);
}

export function initialLang() {
  let saved = '';
  try { saved = localStorage.getItem(KEY) || ''; } catch { /* storage unavailable */ }
  if (saved) return saved;
  const nav = (navigator.languages || [navigator.language || 'en']).map((l) => l.slice(0, 2).toLowerCase());
  return nav.find((l) => LANGS.some((x) => x[0] === l)) || 'en';
}

// elements with data-t="key" get their text, data-tt="key" their title / aria-label, data-tp their placeholder
// (data-key="Z": the key that does the same, shown in the title; mod+ is ⌘ on a Mac and Ctrl elsewhere)
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
const keyName = (k) => k.replace('mod+', MAC ? '⌘' : 'Ctrl+').replace('shift+', MAC ? '⇧' : 'Shift+');
export function applyDom(root = document) {
  root.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });
  root.querySelectorAll('[data-tt]').forEach((el) => { el.title = t(el.dataset.tt) + (el.dataset.key ? ` (${keyName(el.dataset.key)})` : ''); el.setAttribute('aria-label', t(el.dataset.tt)); });
  root.querySelectorAll('[data-tp]').forEach((el) => { el.placeholder = t(el.dataset.tp); });
}
