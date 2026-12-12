// Business rules shared by the server and the web app. Pure functions, no I/O.
// The server is the one that enforces them; the web app uses them only to show what is possible.

export type Currency = 'RWF' | 'KES' | 'UGX' | 'TZS' | 'BIF' | 'USD';
export const CURRENCIES: Currency[] = ['RWF', 'KES', 'UGX', 'TZS', 'BIF', 'USD'];
export const MINOR: Record<Currency, number> = { RWF: 0, KES: 2, UGX: 0, TZS: 2, BIF: 0, USD: 2 };

export type Role = 'admin' | 'coadmin' | 'parent' | 'adult' | 'child' | 'extended' | 'helper';
export const ROLES: Role[] = ['admin', 'coadmin', 'parent', 'adult', 'child', 'extended', 'helper'];
export const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrator', coadmin: 'Co-admin', parent: 'Parent / guardian', adult: 'Adult member',
  child: 'Child', extended: 'Extended family', helper: 'Household helper',
};

export interface Person { id: string; name: string }
export interface Family { id: string; name: string; kind: string }
export interface Membership { personId: string; familyId: string; role: Role }
export type Owner = { kind: 'person' | 'family'; id: string };
export type Trust = 'verified' | 'reconciled' | 'recorded';
export interface Account { id: string; name: string; provider: string; type: string; owner: Owner; currency: Currency; trust: Trust; trustNote?: string; custodianId?: string }
export interface Posting { line: string; amount: number; currency: Currency }
export type EntryType = 'expense' | 'income' | 'transfer' | 'contribution' | 'opening' | 'loan';
export interface Entry { id: string; date: string; type: EntryType; memo: string; createdBy: string; postings: Posting[]; createdAt: string }
export interface Grant { resource: string; granteeId: string; level: 'view'; grantedBy: string }
export interface Task { id: string; familyId: string; title: string; assigneeId: string; due: string; done: boolean; createdBy: string }
export interface CalEvent { id: string; title: string; date: string; time?: string; owner: Owner }

/** Everything the rules need to decide. The server builds it from the database. */
export interface Core {
  people: Person[]; families: Family[]; memberships: Membership[]; accounts: Account[];
  entries: Entry[]; grants: Grant[]; tasks: Task[]; events: CalEvent[];
}

// ---------- money ----------
export function toMinor(major: number, c: Currency) { return Math.round(major * 10 ** MINOR[c]); }
export function fmt(minor: number, c: Currency, opts: { sign?: boolean } = {}) {
  const d = MINOR[c];
  const s = new Intl.NumberFormat('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }).format(Math.abs(minor) / 10 ** d);
  return `${minor < 0 ? '−' : opts.sign && minor > 0 ? '+' : ''}${c} ${s}`;
}
export const acctLine = (id: string) => `acct:${id}`;
export const EXPENSE_CATS = ['Food', 'Transport', 'Housing', 'Utilities', 'Communication', 'Health', 'Education', 'Household', 'Clothing', 'Family support', 'Insurance', 'Entertainment', 'Property maintenance', 'Construction', 'Business', 'Other'];
export const INCOME_CATS = ['Salary', 'Business', 'Freelancing', 'Agriculture', 'Rental', 'Investments', 'Dividends', 'Pension', 'Gift', 'Family support', 'Other'];

/** Every entry must sum to zero in each currency (double entry). */
export function checkEntry(e: Pick<Entry, 'id' | 'postings'>): string[] {
  const sums: Record<string, number> = {};
  for (const p of e.postings) { if (!Number.isSafeInteger(p.amount)) return [`${e.id}: amounts must be whole minor units`]; sums[p.currency] = (sums[p.currency] || 0) + p.amount; }
  return Object.entries(sums).filter(([, v]) => v !== 0).map(([c, v]) => `${e.id}: ${c} off by ${v}`);
}
export function balance(core: Pick<Core, 'entries'>, accountId: string) {
  const line = acctLine(accountId); let b = 0;
  for (const e of core.entries) for (const p of e.postings) if (p.line === line) b += p.amount;
  return b;
}

export interface QuickForm { type: Exclude<EntryType, 'opening' | 'loan'>; amount: number; category: string; fromId: string; toId?: string; memo?: string; date: string }
/** Builds a balanced entry and applies every rule. Throws a plain-language Error on any violation. */
export function buildEntry(core: Core, f: QuickForm, actorId: string, id: string, now: string): Entry {
  if (!['expense', 'income', 'transfer', 'contribution'].includes(f.type)) throw new Error('Unknown entry type.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date || '')) throw new Error('Pick a date.');
  const from = core.accounts.find(a => a.id === f.fromId);
  if (!from) throw new Error('Choose an account.');
  const can = canPostFrom(core, actorId, from); if (!can.ok) throw new Error(can.why);
  if (!Number.isSafeInteger(f.amount) || f.amount <= 0) throw new Error('Enter an amount above zero.');
  const c = from.currency;
  const cat = String(f.category || 'Other').slice(0, 40);
  let postings: Posting[];
  if (f.type === 'expense') postings = [{ line: acctLine(from.id), amount: -f.amount, currency: c }, { line: `expense:${cat}`, amount: f.amount, currency: c }];
  else if (f.type === 'income') {
    if (from.owner.kind !== 'person') throw new Error('Record income into a personal account; move it to the family as a contribution.');
    postings = [{ line: acctLine(from.id), amount: f.amount, currency: c }, { line: `income:${cat}`, amount: -f.amount, currency: c }];
  } else {
    const to = core.accounts.find(a => a.id === f.toId);
    if (!to) throw new Error('Choose where the money goes.');
    if (to.id === from.id) throw new Error('Pick two different accounts.');
    if (to.currency !== from.currency) throw new Error('Transfers between currencies need an exchange rate, which is not supported yet.');
    if (f.type === 'contribution') {
      if (from.owner.kind !== 'person' || to.owner.kind !== 'family') throw new Error('A contribution goes from your own account to a family account.');
      if (!['admin', 'coadmin', 'parent', 'adult'].includes(roleIn(core, actorId, to.owner.id) || '')) throw new Error('Your role in that family cannot receive contributions.');
    } else {
      if (to.owner.kind !== from.owner.kind || to.owner.id !== from.owner.id) throw new Error('A transfer moves money between accounts with the same owner. Use "To family" for contributions.');
      if (!canPostFrom(core, actorId, to).ok) throw new Error('You cannot record on the receiving account.');
    }
    postings = [{ line: acctLine(from.id), amount: -f.amount, currency: c }, { line: acctLine(to.id), amount: f.amount, currency: c }];
  }
  const fallback = f.type === 'contribution' ? 'Contribution to family' : f.type === 'transfer' ? 'Transfer' : cat;
  const e: Entry = { id, date: f.date, type: f.type, memo: (f.memo || '').trim().slice(0, 120) || fallback, createdBy: actorId, postings, createdAt: now };
  const bad = checkEntry(e); if (bad.length) throw new Error(bad.join('; '));
  return e;
}

/** Month totals for a set of accounts. Money moving inside the set cancels out; money crossing its edge is a contribution, never income or spending. */
export function monthSummary(core: Pick<Core, 'entries'>, accountIds: string[], month: string) {
  const mine = new Set(accountIds.map(acctLine));
  const out: Record<string, { income: number; spending: number; contribOut: number; contribIn: number; byCat: Record<string, number> }> = {};
  const bucket = (c: string) => (out[c] ||= { income: 0, spending: 0, contribOut: 0, contribIn: 0, byCat: {} });
  for (const e of core.entries) {
    if (e.type === 'opening' || !e.date.startsWith(month) || !e.postings.some(p => mine.has(p.line))) continue;
    for (const p of e.postings) {
      const b = bucket(p.currency);
      if (p.line.startsWith('expense:')) { if (e.postings.some(q => mine.has(q.line) && q.amount < 0)) { b.spending += p.amount; const k = p.line.slice(8); b.byCat[k] = (b.byCat[k] || 0) + p.amount; } }
      else if (p.line.startsWith('income:')) { if (e.postings.some(q => mine.has(q.line) && q.amount > 0)) b.income += -p.amount; }
      else if (!mine.has(p.line) && (p.line.startsWith('acct:') || p.line.startsWith('private:'))) { if (p.amount > 0) b.contribOut += p.amount; else b.contribIn += -p.amount; }
    }
  }
  return out;
}

// ---------- access (see the Permissions matrix) ----------
export function roleIn(core: Pick<Core, 'memberships'>, personId: string, familyId: string): Role | undefined {
  return core.memberships.find(m => m.personId === personId && m.familyId === familyId)?.role;
}
const MONEY_VIEW: Role[] = ['admin', 'coadmin', 'parent', 'adult'];
const TASK_MANAGE: Role[] = ['admin', 'coadmin', 'parent'];
export type Why = { ok: boolean; why: string };
const yes = (why: string): Why => ({ ok: true, why }), no = (why: string): Why => ({ ok: false, why });

export function canViewAccount(core: Core, viewerId: string, a: Account): Why {
  if (a.owner.kind === 'person') {
    if (a.owner.id === viewerId) return yes('You own it');
    const g = core.grants.find(g => g.resource === `account:${a.id}` && g.granteeId === viewerId);
    if (g) return yes(`Shared with you by ${core.people.find(p => p.id === g.grantedBy)?.name ?? 'its owner'}`);
    return no('Personal accounts are private to their owner. Family roles do not open them.');
  }
  const r = roleIn(core, viewerId, a.owner.id);
  if (!r) return no('Not a member of this family');
  if (MONEY_VIEW.includes(r)) return yes(`${ROLE_LABEL[r]} can view family money`);
  if (r === 'helper' && a.custodianId === viewerId) return yes('Cash issued to you');
  return no(`${ROLE_LABEL[r]} cannot view family balances`);
}
export function canPostFrom(core: Core, viewerId: string, a: Account): Why {
  if (a.owner.kind === 'person') return a.owner.id === viewerId ? yes('Your account') : no('Only the owner records on a personal account.');
  const r = roleIn(core, viewerId, a.owner.id);
  if (r && MONEY_VIEW.includes(r)) return yes('Members can record shared expenses');
  if (r === 'helper' && a.custodianId === viewerId) return yes('Receipts for cash issued to you');
  return no('Your role cannot record on this account.');
}
export function canViewEntry(core: Core, viewerId: string, e: Entry) {
  return e.postings.some(p => { const a = p.line.startsWith('acct:') ? core.accounts.find(x => acctLine(x.id) === p.line) : undefined; return !!a && canViewAccount(core, viewerId, a).ok; });
}
export const canManageFamily = (core: Core, v: string, f: string) => ['admin', 'coadmin'].includes(roleIn(core, v, f) || '');
export const canCreateFamilyAccount = (core: Core, v: string, f: string) => canManageFamily(core, v, f);
export const canAddTask = (core: Core, v: string, f: string) => [...TASK_MANAGE, 'adult'].includes(roleIn(core, v, f) || '');
export function canSeeTask(core: Core, v: string, t: Task) {
  const r = roleIn(core, v, t.familyId); if (!r) return false;
  if (r === 'child' || r === 'helper') return t.assigneeId === v;
  return r !== 'extended';
}
export const canCompleteTask = (core: Core, v: string, t: Task) => t.assigneeId === v || TASK_MANAGE.includes(roleIn(core, v, t.familyId) as Role);
export const canSeeEvent = (core: Core, v: string, ev: CalEvent) => ev.owner.kind === 'person' ? ev.owner.id === v : !!roleIn(core, v, ev.owner.id);
export const canShareFamilyEvent = (core: Core, v: string, f: string) => !!roleIn(core, v, f) && roleIn(core, v, f) !== 'helper';
/** Who may change whose role: an administrator can change anyone; a co-admin cannot touch an administrator; a family always keeps an administrator. */
export function canChangeRole(core: Core, actor: string, familyId: string, target: string, to: Role | null): Why {
  const ra = roleIn(core, actor, familyId), rt = roleIn(core, target, familyId);
  if (!ra || !['admin', 'coadmin'].includes(ra)) return no('Only administrators manage members.');
  if (!rt) return no('That person is not in this family.');
  if (ra === 'coadmin' && (rt === 'admin' || to === 'admin')) return no('A co-admin cannot change an administrator.');
  const admins = core.memberships.filter(m => m.familyId === familyId && m.role === 'admin');
  if (rt === 'admin' && to !== 'admin' && admins.length === 1) return no('A family must keep at least one administrator.');
  return yes('Allowed');
}