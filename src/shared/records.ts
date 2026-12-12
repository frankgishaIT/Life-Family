// Rules for assets, the document library and messages (release 0.2). Pure functions, shared by server and web app.
import { Core, Owner, Role, Currency, Why, roleIn } from './rules';

const VIEWERS: Role[] = ['admin', 'coadmin', 'parent', 'adult'];
const MANAGERS: Role[] = ['admin', 'coadmin'];
const yes = (why: string): Why => ({ ok: true, why }), no = (why: string): Why => ({ ok: false, why });

// ================= assets =================
export const ASSET_CATEGORIES = ['Land', 'House', 'Vehicle', 'Livestock', 'Business', 'Equipment', 'Electronics', 'Furniture', 'Investment', 'Other'] as const;
export type AssetCategory = typeof ASSET_CATEGORIES[number];
/** Fields asked for each kind of asset. Stored as details; new kinds need no database change. */
export const ASSET_FIELDS: Record<AssetCategory, string[]> = {
  Land: ['Province', 'District', 'Sector', 'Cell', 'Village', 'Parcel number (UPI)', 'Size (m²)', 'Use'],
  House: ['Province', 'District', 'Sector', 'Parcel number (UPI)', 'Rooms', 'Use'],
  Vehicle: ['Registration', 'Make and model', 'Year', 'Mileage (km)', 'Insurance renews'],
  Livestock: ['Animal', 'How many', 'Breed', 'Tag numbers', 'Kept at'],
  Business: ['Registration number', 'Sector of activity', 'Location'],
  Equipment: ['Make and model', 'Serial number', 'Location'], Electronics: ['Make and model', 'Serial number', 'Warranty until'],
  Furniture: ['Description', 'Location'], Investment: ['Institution', 'Reference', 'Maturity date'], Other: ['Description'],
};
export interface Share { owner: Owner; pct: number }
export interface Valuation { id: string; date: string; value: number; method: string; source: string; status: 'estimate' | 'actual'; by: string; at: string }
export interface AssetEvent { id: string; date: string; title: string; detail: string; corrects?: string; by: string; at: string }
export interface Asset {
  id: string; name: string; category: AssetCategory; currency: Currency; details: Record<string, string>;
  acquired?: { date: string; price: number; method: string }; status: 'active' | 'sold' | 'disposed';
  shares: Share[]; valuations: Valuation[]; events: AssetEvent[]; createdBy: string;
}

export function validShares(shares: Share[]): string | null {
  if (!shares.length) return 'An asset needs at least one owner.';
  if (shares.some(s => !Number.isInteger(s.pct) || s.pct <= 0 || s.pct > 100)) return 'Each share must be a whole percentage from 1 to 100.';
  if (shares.reduce((t, s) => t + s.pct, 0) !== 100) return 'Ownership shares must add up to 100%.';
  if (new Set(shares.map(s => `${s.owner.kind}:${s.owner.id}`)).size !== shares.length) return 'Each owner can appear only once.';
  return null;
}
export const sharePct = (a: Asset, o: Owner) => a.shares.filter(s => s.owner.kind === o.kind && s.owner.id === o.id).reduce((t, s) => t + s.pct, 0);
export function canViewAsset(core: Core, v: string, a: Asset): Why {
  for (const s of a.shares) {
    if (s.owner.kind === 'person' && s.owner.id === v) return yes(s.pct === 100 ? 'You own it' : `You own ${s.pct}%`);
    if (s.owner.kind === 'family' && VIEWERS.includes(roleIn(core, v, s.owner.id) as Role)) return yes('Owned by your family');
  }
  return no('Not yours to see');
}
/** Owners add events and valuations; for a family asset, its administrators do. */
export function canEditAsset(core: Core, v: string, a: Asset) {
  return a.shares.some(s => s.owner.kind === 'person' ? s.owner.id === v : MANAGERS.includes(roleIn(core, v, s.owner.id) as Role));
}
export function latestValue(a: Asset, asOf = '9999-12-31') {
  const v = [...a.valuations].filter(x => x.date <= asOf).sort((x, y) => x.date.localeCompare(y.date) || x.at.localeCompare(y.at)).pop();
  if (v) return { value: v.value, status: v.status, date: v.date, source: v.source };
  return a.acquired && a.acquired.date <= asOf ? { value: a.acquired.price, status: 'actual' as const, date: a.acquired.date, source: 'Purchase price' } : null;
}
/** One person's share of everything they own, by currency. A joint asset counts only that person's percentage. */
export function assetWorth(assets: Asset[], o: Owner) {
  const by: Partial<Record<Currency, { total: number; estimated: number }>> = {};
  for (const a of assets) {
    const pct = sharePct(a, o), v = latestValue(a); if (!pct || !v || a.status !== 'active') continue;
    const part = Math.round(v.value * pct / 100), b = (by[a.currency] ||= { total: 0, estimated: 0 });
    b.total += part; if (v.status === 'estimate') b.estimated += part;
  }
  return by;
}

// ================= document library =================
export const DOC_CATEGORIES = ['Identity', 'Birth and marriage', 'Education', 'Land and property', 'Vehicle', 'Insurance', 'Financial', 'Medical', 'Business', 'Will and legacy', 'Photos', 'Other'] as const;
export const ALLOWED_TYPES: Record<string, string> = {
  'application/pdf': 'PDF', 'image/jpeg': 'JPEG image', 'image/png': 'PNG image', 'image/webp': 'WebP image',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel spreadsheet', 'text/plain': 'Text file',
};
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export interface DocGrant { personId: string; download: boolean }
export interface Doc {
  id: string; title: string; category: string; owner: Owner; personId?: string; assetId?: string; issued?: string; expires?: string; notes: string;
  grants: DocGrant[]; createdBy: string; archived: boolean;
}
export type DocAccess = { view: boolean; upload: boolean; manage: boolean; download: boolean; why: string };
/**
 * Who can open a document. Personal documents are private to their owner unless shared.
 * The family library: administrators manage it; parents and adults read it and add to it.
 * Children, extended family and household helpers do not see it (Permissions matrix).
 */
export function docAccess(core: Core, v: string, d: Doc, assets: Asset[]): DocAccess {
  const none: DocAccess = { view: false, upload: false, manage: false, download: false, why: 'Private document' };
  if (d.owner.kind === 'person') {
    if (d.owner.id === v) return { view: true, upload: true, manage: true, download: true, why: 'Your document' };
    const g = d.grants.find(x => x.personId === v);
    if (g) return { view: true, upload: false, manage: false, download: g.download, why: `Shared with you${g.download ? '' : ', view only'}` };
  } else {
    const r = roleIn(core, v, d.owner.id);
    if (r && MANAGERS.includes(r)) return { view: true, upload: true, manage: true, download: true, why: 'Family library (you manage it)' };
    if (r && VIEWERS.includes(r)) return { view: true, upload: d.createdBy === v, manage: false, download: true, why: 'Family library' };
  }
  if (d.assetId) {
    const a = assets.find(x => x.id === d.assetId);
    if (a && canViewAsset(core, v, a).ok && a.shares.some(s => s.owner.kind === 'person' && s.owner.id === v)) return { view: true, upload: false, manage: false, download: true, why: `About ${a.name}, which you co-own` };
  }
  return none;
}
export const canAddToLibrary = (core: Core, v: string, familyId: string) => VIEWERS.includes(roleIn(core, v, familyId) as Role);
export function expiryState(d: Pick<Doc, 'expires'>, today: string, remindDays = 60) {
  if (!d.expires) return null;
  const days = Math.round((Date.parse(d.expires) - Date.parse(today)) / 864e5);
  return { days, state: days < 0 ? 'expired' as const : days <= remindDays ? 'soon' as const : 'ok' as const };
}
/** Checks the first bytes match the declared type, so a renamed program cannot pose as a PDF or photo. */
export function sniffOk(mime: string, head: Uint8Array) {
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  switch (mime) {
    case 'application/pdf': return starts(0x25, 0x50, 0x44, 0x46);
    case 'image/jpeg': return starts(0xff, 0xd8, 0xff);
    case 'image/png': return starts(0x89, 0x50, 0x4e, 0x47);
    case 'image/webp': return starts(0x52, 0x49, 0x46, 0x46) && head[8] === 0x57 && head[9] === 0x45;
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': return starts(0x50, 0x4b, 0x03, 0x04);
    case 'text/plain': return !head.slice(0, 512).includes(0);
    default: return false;
  }
}

// ================= messages =================
export interface Conversation { id: string; kind: 'family' | 'direct'; familyId?: string; a?: string; b?: string }
/** A family chat is for everyone in that family. A private conversation is for its two people only; no role opens it. */
export function canUseConversation(core: Core, v: string, c: Conversation) {
  if (c.kind === 'family') return !!c.familyId && !!roleIn(core, v, c.familyId);
  return c.a === v || c.b === v;
}
export const shareAFamily = (core: Core, x: string, y: string) => core.memberships.some(m => m.personId === x && core.memberships.some(n => n.personId === y && n.familyId === m.familyId));
export const directKey = (x: string, y: string) => (x < y ? [x, y] : [y, x]) as [string, string];
