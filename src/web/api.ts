// Talks to the server. Every change goes through the API, which checks permissions again.
import type * as R from '../shared/rules';
import type * as X from '../shared/records';
import type * as PL from '../shared/plan';
import type { Lang } from './i18n';

export interface State {
  me: { id: string; name: string; email: string; lang: Lang };
  people: R.Person[]; families: R.Family[]; memberships: R.Membership[];
  accounts: (R.Account & { balance: number; why: string; canPost: boolean })[];
  entries: R.Entry[]; grants: R.Grant[]; tasks: R.Task[]; events: R.CalEvent[];
  invites: { familyId: string; role: R.Role; createdAt: string; expiresAt: string }[];
  audit: { at: string; actor: string; action: string; detail: string }[];
  today: string;
  assets: (X.Asset & { why: string; canEdit: boolean })[];
  docs: (X.Doc & { access: X.DocAccess; versions: { id: string; v: number; fileName: string; size: number; mime: string; by: string; at: string }[] })[];
  unread: number;
  budgets: (PL.Budget & { actual: number; window: [string, string]; pct: number; remaining: number; state: 'ok' | 'warn' | 'over'; canEdit: boolean; history: { month: string; planned: number; actual: number }[] })[];
  goals: (PL.Goal & { stats: ReturnType<typeof PL.goalStats>; canDeposit: boolean; canWithdraw: boolean })[];
  debts: (PL.Debt & { stats: ReturnType<typeof PL.debtStats>; canEdit: boolean })[];
  income: (PL.IncomeSource & { perMonth: number; thisMonth: number })[];
  worth: Record<string, Partial<Record<R.Currency, PL.Worth>>>;
}
export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function api<T = State>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-LFE': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(0, 'No connection. Check your internet and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error || 'Something went wrong.');
  return data as T;
}

/** Sends one file as the request body (no form encoding), with its name in a header. */
export async function upload(path: string, file: File): Promise<State> {
  let r: Response;
  try { r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-LFE': '1', 'X-File-Name': encodeURIComponent(file.name) }, body: file }); }
  catch { throw new ApiError(0, 'No connection. Check your internet and try again.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error || 'Upload failed.');
  return data as State;
}