// Languages: English (the source text), Kinyarwanda and French.
// Screen text is written in English and looked up by that text; a missing translation shows the English.
import rw from './locales/rw.json';
import fr from './locales/fr.json';

export type Lang = 'en' | 'rw' | 'fr';
export const LANGS: [Lang, string][] = [['en', 'English'], ['rw', 'Ikinyarwanda'], ['fr', 'Français']];
const DICT: Record<Lang, Record<string, string>> = { en: {}, rw, fr };
const LOCALE: Record<Lang, string> = { en: 'en-GB', rw: 'rw-RW', fr: 'fr-FR' };

let current: Lang = 'en';
export const getLang = () => current;
export function setLang(l: string | undefined | null) {
  current = l === 'rw' || l === 'fr' ? l : 'en';
  document.documentElement.lang = current;
  try { localStorage.setItem('lfe-lang', current); } catch { /* private mode */ }
}
export function savedLang(): Lang {
  try { const v = localStorage.getItem('lfe-lang'); if (v === 'rw' || v === 'fr' || v === 'en') return v; } catch { /* ignore */ }
  const nav = (navigator.language || '').slice(0, 2);
  return nav === 'rw' ? 'rw' : nav === 'fr' ? 'fr' : 'en';
}

/** Translate a piece of screen text. {0}, {1}… are filled from vars, after translation, so each language can order them. */
export function t(text: string, vars?: unknown[]): string {
  const s = DICT[current][text] || text;
  return vars ? s.replace(/\{(\d+)\}/g, (_, i) => String(vars[Number(i)] ?? '')) : s;
}

// Messages from the server are in English. Fixed ones are looked up like screen text; these patterns cover the ones with names or numbers in them.
const PATTERNS: [RegExp, string][] = [
  [/^You own (\d+)%$/, 'You own {0}%'],
  [/^Shared with you by (.+)$/, 'Shared with you by {0}'],
  [/^(.+) can view family money$/, '{0} can view family money'],
  [/^(.+) cannot view family balances$/, '{0} cannot view family balances'],
  [/^That account is in (\w+), but this is in (\w+)\.$/, 'That account is in {0}, but this is in {1}.'],
  [/^That is more than the (.+) still owed\.$/, 'That is more than the {0} still owed.'],
  [/^Only a family administrator can add a family (.+)\.$/, 'Only a family administrator can add a family {0}.'],
  [/^Please fill in (\w+)\.$/, 'Please fill in {0}.'],
  [/^(\w+) is too long\.$/, '{0} is too long.'],
  [/^(\w+) is not valid\.$/, '{0} is not valid.'],
  [/^(\w+) must be a date\.$/, '{0} must be a date.'],
  [/^About (.+), which you co-own$/, 'About {0}, which you co-own'],
  [/^(\w+) must be a whole number of at least (\d+)\.$/, '{0} must be a whole number of at least {1}.'],
  [/^This family still has records, so it cannot be deleted: (.+)\.$/, 'This family still has records, so it cannot be deleted: {0}.'],
];
/** Translate text that came from the server (reasons, errors, audit actions). */
export function tx(text: string): string {
  if (!text || current === 'en') return text;
  if (DICT[current][text]) return DICT[current][text];
  for (const [re, key] of PATTERNS) { const m = text.match(re); if (m) return t(key, m.slice(1).map(v => v.split(', ').map(w => DICT[current][w] || w).join(', '))); }
  return text;
}

// Kinyarwanda dates are written out here: not every browser carries Kinyarwanda month names.
const RW_MONTHS = ['Mutarama', 'Gashyantare', 'Werurwe', 'Mata', 'Gicurasi', 'Kamena', 'Nyakanga', 'Kanama', 'Nzeri', 'Ukwakira', 'Ugushyingo', 'Ukuboza'];
const RW_DAYS = ['Ku cyumweru', 'Kuwa mbere', 'Kuwa kabiri', 'Kuwa gatatu', 'Kuwa kane', 'Kuwa gatanu', 'Kuwa gatandatu'];
const two = (n: number) => String(n).padStart(2, '0');
function rwDate(d: Date, o: Intl.DateTimeFormatOptions) {
  const parts: string[] = [];
  if (o.day) parts.push(String(d.getDate()));
  if (o.month) parts.push(RW_MONTHS[d.getMonth()]);
  if (o.year) parts.push(o.year === '2-digit' ? `'${String(d.getFullYear()).slice(2)}` : String(d.getFullYear()));
  const date = parts.join(' ');
  return o.weekday ? `${RW_DAYS[d.getDay()]}, ${date}` : date;
}
/** Dates in the chosen language. */
export function fmtDate(d: Date, opts: Intl.DateTimeFormatOptions) {
  if (current === 'rw') return rwDate(d, opts);
  return d.toLocaleDateString(LOCALE[current], opts);
}
export function fmtTime(d: Date, opts: Intl.DateTimeFormatOptions) {
  if (current === 'rw') return `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toLocaleTimeString(LOCALE[current], opts);
}
export function fmtDateTime(d: Date, opts: Intl.DateTimeFormatOptions) {
  if (current === 'rw') return `${rwDate(d, { day: 'numeric', month: 'long' })}, ${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toLocaleString(LOCALE[current], opts);
}