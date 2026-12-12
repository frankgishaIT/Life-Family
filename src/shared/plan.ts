// Release 0.3 rules: budgets, savings goals, debts and loans, income sources, net worth.
// Used by the server (which enforces them) and by the screens (which explain them).
import { Core, Currency, Owner, Entry, acctLine, roleIn, EXPENSE_CATS } from './rules';
import type { Asset } from './records';
import { latestValue, sharePct } from './records';

const VIEW = ['admin', 'coadmin', 'parent', 'adult'];
const MANAGE = ['admin', 'coadmin'];

/** Who may see a plan item (budget, goal, debt): its owner, or a family's adults. Helpers and children never do. */
export function canViewPlan(core: Pick<Core, 'memberships'>, uid: string, owner: Owner) {
  return owner.kind === 'person' ? owner.id === uid : VIEW.includes(roleIn(core, uid, owner.id) || '');
}
/** Who may create or change one: its owner, or the family's administrators. */
export function canManagePlan(core: Pick<Core, 'memberships'>, uid: string, owner: Owner) {
  return owner.kind === 'person' ? owner.id === uid : MANAGE.includes(roleIn(core, uid, owner.id) || '');
}
/** The accounts whose money counts for an owner: their own accounts, or the family's accounts. Shared accounts never count twice. */
export const ownerAccounts = (core: Pick<Core, 'accounts'>, owner: Owner) => core.accounts.filter(a => a.owner.kind === owner.kind && a.owner.id === owner.id);

// ================= spending =================
/** Spending out of a set of accounts between two dates (inclusive), optionally for one category. Same rule as the month summary:
 * an expense counts only when it leaves one of these accounts; money moved to a family is a contribution, not spending. */
export function spent(entries: Entry[], accountIds: string[], from: string, to: string, currency: Currency, category?: string) {
  const mine = new Set(accountIds.map(acctLine)); let total = 0;
  for (const e of entries) {
    if (e.date < from || e.date > to || !e.postings.some(q => mine.has(q.line) && q.amount < 0)) continue;
    for (const p of e.postings) if (p.currency === currency && p.line.startsWith('expense:') && (!category || p.line.slice(8) === category)) total += p.amount;
  }
  return total;
}

// ================= budgets =================
export const BUDGET_ALL = 'All spending';
export const BUDGET_CATS = [BUDGET_ALL, ...EXPENSE_CATS];
export const PRIORITIES = ['high', 'medium', 'low'] as const;
export interface Revision { oldPlanned: number | null; newPlanned: number; reason: string; by: string; at: string }
export interface Budget {
  id: string; owner: Owner; name: string; purpose: string; category: string; period: 'monthly' | 'once'; start: string; end?: string;
  planned: number; currency: Currency; responsibleId: string; source: string; priority: typeof PRIORITIES[number]; status: 'active' | 'closed';
  revisions: Revision[];
}
const monthEnd = (m: string) => { const [y, mo] = m.split('-').map(Number); return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`; };
/** The dates a budget is measured over today: this calendar month for a monthly budget, its own dates for a one-off. */
export function budgetWindow(b: Pick<Budget, 'period' | 'start' | 'end'>, today: string): [string, string] {
  if (b.period === 'monthly') { const m = today.slice(0, 7); return [`${m}-01` < b.start ? b.start : `${m}-01`, monthEnd(m)]; }
  return [b.start, b.end || '9999-12-31'];
}
export function budgetStatus(planned: number, actual: number) {
  const pct = planned > 0 ? Math.round(actual / planned * 100) : 0;
  return { pct, remaining: planned - actual, state: (actual > planned ? 'over' : pct >= 80 ? 'warn' : 'ok') as 'ok' | 'warn' | 'over' };
}
export function budgetActual(core: Pick<Core, 'accounts' | 'entries'>, b: Budget, today: string) {
  const [from, to] = budgetWindow(b, today);
  return spent(core.entries, ownerAccounts(core, b.owner).map(a => a.id), from, to, b.currency, b.category === BUDGET_ALL ? undefined : b.category);
}
/** The last n months of a monthly budget: planned against actual (planned as it stood at the end of that month). */
export function budgetHistory(core: Pick<Core, 'accounts' | 'entries'>, b: Budget, today: string, n = 6) {
  const out: { month: string; planned: number; actual: number }[] = [];
  const [y, m] = today.slice(0, 7).split('-').map(Number);
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1)), mo = d.toISOString().slice(0, 7);
    if (monthEnd(mo) < b.start) continue;
    const end = monthEnd(mo) + 'T23:59:59Z';
    const rev = [...b.revisions].reverse().find(r => r.at <= end);
    out.push({ month: mo, planned: rev ? rev.newPlanned : b.planned, actual: spent(core.entries, ownerAccounts(core, b.owner).map(a => a.id), `${mo}-01`, monthEnd(mo), b.currency, b.category === BUDGET_ALL ? undefined : b.category) });
  }
  return out;
}

// ================= savings goals =================
export const GOAL_KINDS = ['Emergency fund', "Children's education", 'House construction', 'Land purchase', 'Vehicle purchase', 'Retirement', 'Family savings', 'Business investment', 'Other'] as const;
export const FREQUENCIES = ['weekly', 'monthly', 'quarterly', 'yearly', 'irregular'] as const;
export interface GoalMove { id: string; kind: 'deposit' | 'withdraw'; amount: number; date: string; note: string; entryId?: string; by: string; at: string }
export interface Goal {
  id: string; owner: Owner; name: string; kind: string; target: number; currency: Currency; targetDate?: string; accountId?: string;
  frequency: typeof FREQUENCIES[number]; responsibleId: string; status: 'active' | 'reached' | 'closed'; moves: GoalMove[];
}
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)) + (Number(b.slice(8, 10)) >= Number(a.slice(8, 10)) ? 0 : -1);
const addMonths = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };
export function goalStats(g: Goal, today: string) {
  const saved = g.moves.reduce((t, m) => t + (m.kind === 'deposit' ? m.amount : -m.amount), 0);
  const remaining = Math.max(0, g.target - saved);
  const pct = g.target > 0 ? Math.min(100, Math.floor(saved / g.target * 100)) : 0;
  const monthsLeft = g.targetDate ? Math.max(1, monthsBetween(today, g.targetDate) + 1) : null;
  const perMonth = monthsLeft && remaining > 0 ? Math.ceil(remaining / monthsLeft) : 0;
  // pace: what came in over the last three months, or since the first deposit if that is more recent
  const since = addMonths(today, -3), first = g.moves.find(m => m.kind === 'deposit')?.date;
  const window = first && first > since ? Math.max(1, monthsBetween(first, today) + 1) : 3;
  const recent = g.moves.filter(m => m.date > since).reduce((t, m) => t + (m.kind === 'deposit' ? m.amount : -m.amount), 0);
  const pace = recent > 0 ? recent / window : 0;
  const estimate = remaining === 0 ? today : pace > 0 ? addMonths(today, Math.ceil(remaining / pace)) : null;
  const late = !!(g.targetDate && estimate && estimate > g.targetDate && remaining > 0);
  return { saved, remaining, pct, perMonth, pace: Math.round(pace), estimate, late, overdue: !!(g.targetDate && g.targetDate < today && remaining > 0) };
}
/** Contributing is open to the family's adults; taking money out of a family goal needs an administrator. */
export const canDepositGoal = (core: Pick<Core, 'memberships'>, uid: string, g: Pick<Goal, 'owner'>) => canViewPlan(core, uid, g.owner);
export const canWithdrawGoal = (core: Pick<Core, 'memberships'>, uid: string, g: Pick<Goal, 'owner'>) => canManagePlan(core, uid, g.owner);

// ================= debts and loans =================
export interface DebtMove { id: string; kind: 'payment' | 'charge'; amount: number; date: string; note: string; entryId?: string; by: string; at: string }
export interface Debt {
  id: string; owner: Owner; direction: 'borrowed' | 'lent'; counterparty: string; purpose: string; principal: number; currency: Currency;
  rate?: number; start: string; due?: string; installment?: number; collateral: string; docId?: string; moves: DebtMove[];
}
export const loanLine = (id: string) => `loan:${id}`;
export function debtStats(d: Debt, today: string) {
  const charges = d.moves.filter(m => m.kind === 'charge').reduce((t, m) => t + m.amount, 0);
  const paid = d.moves.filter(m => m.kind === 'payment').reduce((t, m) => t + m.amount, 0);
  const outstanding = Math.max(0, d.principal + charges - paid);
  const status: 'active' | 'paid' | 'overdue' = outstanding === 0 ? 'paid' : d.due && d.due < today ? 'overdue' : 'active';
  const paymentsLeft = d.installment && outstanding > 0 ? Math.ceil(outstanding / d.installment) : null;
  const payoff = paymentsLeft ? addMonths(today, paymentsLeft - 1) : null;
  const pct = d.principal + charges > 0 ? Math.floor(paid / (d.principal + charges) * 100) : 0;
  return { outstanding, paid, charges, status, paymentsLeft, payoff, pct, lateForDue: !!(payoff && d.due && payoff > d.due) };
}

// ================= income sources =================
export const INCOME_FREQUENCIES = ['monthly', 'weekly', 'quarterly', 'yearly', 'irregular', 'once'] as const;
export const RELIABILITY = ['high', 'medium', 'low'] as const;
export const VERIFICATION = ['unverified', 'documented', 'verified'] as const;
export interface Receipt { id: string; entryId: string; date: string; amount: number }
export interface IncomeSource {
  id: string; ownerId: string; name: string; type: string; payer: string; amount: number; currency: Currency; frequency: typeof INCOME_FREQUENCIES[number];
  nextDate?: string; variable: boolean; reliability: typeof RELIABILITY[number]; verification: typeof VERIFICATION[number]; docId?: string; active: boolean; receipts: Receipt[];
}
/** Expected amount per month, for planning only. Expected income never changes a balance; only received money does. */
export function monthlyEquivalent(s: Pick<IncomeSource, 'amount' | 'frequency' | 'active'>) {
  if (!s.active) return 0;
  return s.frequency === 'monthly' ? s.amount : s.frequency === 'weekly' ? Math.round(s.amount * 52 / 12) : s.frequency === 'quarterly' ? Math.round(s.amount / 3) : s.frequency === 'yearly' ? Math.round(s.amount / 12) : 0;
}
/** The next expected date after a payment arrives. */
export function advanceDate(d: string, f: IncomeSource['frequency']) {
  const x = new Date(d + 'T12:00:00Z');
  if (f === 'weekly') x.setUTCDate(x.getUTCDate() + 7); else if (f === 'monthly') x.setUTCMonth(x.getUTCMonth() + 1);
  else if (f === 'quarterly') x.setUTCMonth(x.getUTCMonth() + 3); else if (f === 'yearly') x.setUTCFullYear(x.getUTCFullYear() + 1); else return undefined;
  return x.toISOString().slice(0, 10);
}

// ================= net worth =================
export interface Worth { cash: number; assets: number; lent: number; borrowed: number; net: number; estimated: number }
/** What an owner has minus what they owe, per currency. Assets count only the owner's share; jointly held money is never counted twice. */
export function netWorth(owner: Owner, balances: { owner: Owner; currency: Currency; balance: number }[], assets: Asset[], debts: Debt[], today: string) {
  const out: Partial<Record<Currency, Worth>> = {};
  const b = (c: Currency) => (out[c] ||= { cash: 0, assets: 0, lent: 0, borrowed: 0, net: 0, estimated: 0 });
  for (const a of balances) if (a.owner.kind === owner.kind && a.owner.id === owner.id) b(a.currency).cash += a.balance;
  for (const a of assets) {
    const pct = sharePct(a, owner), v = latestValue(a); if (!pct || !v) continue;
    const share = Math.round(v.value * pct / 100); b(a.currency).assets += share; if (v.status === 'estimate') b(a.currency).estimated += share;
  }
  for (const d of debts) if (d.owner.kind === owner.kind && d.owner.id === owner.id) { const o = debtStats(d, today).outstanding; if (d.direction === 'lent') b(d.currency).lent += o; else b(d.currency).borrowed += o; }
  for (const w of Object.values(out)) w!.net = w!.cash + w!.assets + w!.lent - w!.borrowed;
  return out;
}