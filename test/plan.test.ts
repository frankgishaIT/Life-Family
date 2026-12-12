// Release 0.3: budgets, savings goals, debts and loans, income sources, net worth. Real server, fresh database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app';

const ORIGIN = 'http://localhost:18083';
let app: ReturnType<typeof createApp>;
before(() => new Promise<void>(r => { app = createApp({ dbFile: join(mkdtempSync(join(tmpdir(), 'lfe3-')), 'app.db'), publicOrigin: ORIGIN, staticDir: '/nonexistent', port: 18083, secureCookies: false, trustProxy: false }); app.server.listen(18083, r); }));
after(() => new Promise<void>(r => app.server.close(() => r())));

const jar: Record<string, string> = {};
async function call(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(ORIGIN + path, { method, headers: { origin: ORIGIN, 'x-lfe': '1', 'content-type': 'application/json', ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const c = r.headers.get('set-cookie'); if (c) jar[who] = c.split(';')[0];
  return { status: r.status, body: await r.json() as any };
}
const ids: Record<string, string> = {}, acct: Record<string, string> = {};
let fam = '';
const today = new Date().toISOString().slice(0, 10), month = today.slice(0, 7);
const st = async (who: string) => (await call(who, 'GET', '/api/state')).body;
const bal = async (who: string, id: string) => (await st(who)).accounts.find((a: any) => a.id === id).balance;

test('set up', async () => {
  for (const n of ['Aline', 'Eric', 'Grace']) ids[n] = (await call(n, 'POST', '/api/auth/signup', { name: n, email: `${n}@x.com`, password: 'long enough password' })).body.me.id;
  fam = (await call('Aline', 'POST', '/api/families', { name: 'Uwase family' })).body.families[0].id;
  for (const [n, role] of [['Eric', 'adult'], ['Grace', 'helper']]) { const inv = (await call('Aline', 'POST', `/api/families/${fam}/invites`, { role })).body; await call(n, 'POST', '/api/invites/accept', { code: inv.code }); }
  const mk = async (who: string, name: string, owner: string, opening: number, custodianId?: string) => (await call(who, 'POST', '/api/accounts', { name, type: 'Bank', provider: '', owner, currency: 'RWF', opening, custodianId })).body.accounts.find((a: any) => a.name === name).id;
  acct.bk = await mk('Aline', 'BK', 'me', 1000000); acct.save = await mk('Aline', 'Savings', 'me', 0); acct.eric = await mk('Eric', 'Eric MoMo', 'me', 300000);
  acct.pool = await mk('Aline', 'Family pool', fam, 200000); acct.cash = await mk('Aline', 'House cash', fam, 50000, ids.Grace);
  assert.ok(acct.bk && acct.pool && acct.cash);
});

test('budgets: actual comes from the ledger, alerts at 80% and over, revisions keep who, when and why', async () => {
  assert.equal((await call('Eric', 'POST', '/api/budgets', { owner: fam, name: 'x', category: 'Food', period: 'monthly', start: `${month}-01`, planned: 1, currency: 'RWF', priority: 'medium' })).status, 403);
  let s = (await call('Aline', 'POST', '/api/budgets', { owner: fam, name: 'Family food', category: 'Food', period: 'monthly', start: `${month}-01`, planned: 100000, currency: 'RWF', priority: 'high', responsibleId: ids.Grace })).body;
  const b = s.budgets[0]; assert.equal(b.actual, 0); assert.equal(b.state, 'ok');
  // Grace (helper) spends from the cash she holds: it counts in the family budget, though she cannot see the budget
  await call('Grace', 'POST', '/api/entries', { type: 'expense', amount: 45000, category: 'Food', fromId: acct.cash, date: today });
  await call('Aline', 'POST', '/api/entries', { type: 'expense', amount: 40000, category: 'Food', fromId: acct.pool, date: today });
  await call('Aline', 'POST', '/api/entries', { type: 'expense', amount: 9999, category: 'Transport', fromId: acct.pool, date: today });
  await call('Aline', 'POST', '/api/entries', { type: 'expense', amount: 30000, category: 'Food', fromId: acct.bk, date: today }); // personal: not family spending
  s = await st('Aline'); assert.equal(s.budgets[0].actual, 85000); assert.equal(s.budgets[0].state, 'warn'); assert.equal(s.budgets[0].pct, 85);
  assert.equal((await st('Eric')).budgets.length, 1);
  assert.equal((await st('Grace')).budgets.length, 0);
  // a contribution is not spending
  await call('Eric', 'POST', '/api/entries', { type: 'contribution', amount: 50000, category: 'Other', fromId: acct.eric, toId: acct.pool, date: today });
  assert.equal((await st('Aline')).budgets[0].actual, 85000);
  await call('Aline', 'POST', '/api/entries', { type: 'expense', amount: 20000, category: 'Food', fromId: acct.pool, date: today });
  s = await st('Aline'); assert.equal(s.budgets[0].state, 'over'); assert.equal(s.budgets[0].remaining, -5000);
  // revision needs a reason, is recorded, and is append-only
  assert.equal((await call('Aline', 'POST', `/api/budgets/${b.id}/revise`, { planned: 120000 })).status, 400);
  assert.equal((await call('Eric', 'POST', `/api/budgets/${b.id}/revise`, { planned: 120000, reason: 'School term' })).status, 403);
  s = (await call('Aline', 'POST', `/api/budgets/${b.id}/revise`, { planned: 120000, reason: 'Prices went up' })).body;
  assert.deepEqual(s.budgets[0].revisions.map((r: any) => [r.oldPlanned, r.newPlanned, r.reason]), [[null, 100000, 'Created'], [100000, 120000, 'Prices went up']]);
  assert.equal(s.budgets[0].state, 'warn');
  assert.ok(s.audit.some((a: any) => a.action === 'Revised budget'));
  assert.throws(() => app.store.run('UPDATE budget_revisions SET reason = ?', 'x'), /append-only/);
  // a personal budget across all spending
  s = (await call('Aline', 'POST', '/api/budgets', { owner: 'me', name: 'My month', category: 'All spending', period: 'monthly', start: `${month}-01`, planned: 50000, currency: 'RWF', priority: 'medium' })).body;
  assert.equal(s.budgets.find((x: any) => x.name === 'My month').actual, 30000);
  assert.ok(!(await st('Eric')).budgets.some((x: any) => x.name === 'My month'));
});

test('savings goals: money moves through the ledger, family goals take contributions, only admins withdraw', async () => {
  let s = (await call('Aline', 'POST', '/api/goals', { owner: 'me', name: 'Emergency fund', kind: 'Emergency fund', target: 600000, currency: 'RWF', accountId: acct.save, frequency: 'monthly' })).body;
  const g = s.goals[0];
  s = (await call('Aline', 'POST', `/api/goals/${g.id}/deposit`, { amount: 100000, date: today, fromId: acct.bk })).body;
  assert.equal(s.goals[0].stats.saved, 100000); assert.equal(s.goals[0].stats.pct, 16);
  assert.equal(await bal('Aline', acct.save), 100000);
  // a transfer between own accounts is not spending
  assert.equal((await st('Aline')).budgets.find((x: any) => x.name === 'My month').actual, 30000);
  assert.equal((await call('Eric', 'POST', `/api/goals/${g.id}/deposit`, { amount: 1, date: today })).status, 404);
  // family goal held outside any account (an ikimina): Eric contributes from his own account
  s = (await call('Aline', 'POST', '/api/goals', { owner: fam, name: 'Land in Bugesera', kind: 'Land purchase', target: 5000000, currency: 'RWF', frequency: 'monthly', targetDate: `${Number(today.slice(0, 4)) + 1}-12-31` })).body;
  const fg = s.goals.find((x: any) => x.name === 'Land in Bugesera');
  assert.ok(fg.stats.perMonth > 0);
  assert.equal((await call('Eric', 'POST', `/api/goals/${fg.id}/deposit`, { amount: 100000, date: today, fromId: acct.eric })).status, 200);
  assert.equal(await bal('Eric', acct.eric), 150000);
  assert.equal((await call('Eric', 'POST', `/api/goals/${fg.id}/deposit`, { amount: 1, date: today, fromId: acct.bk })).status, 403); // not his account
  assert.equal((await call('Grace', 'POST', `/api/goals/${fg.id}/deposit`, { amount: 1, date: today })).status, 404);
  assert.equal((await call('Eric', 'POST', `/api/goals/${fg.id}/withdraw`, { amount: 10, date: today, note: 'need it' })).status, 403);
  assert.equal((await call('Aline', 'POST', `/api/goals/${fg.id}/withdraw`, { amount: 200000, date: today, note: 'too much' })).status, 400);
  assert.equal((await call('Aline', 'POST', `/api/goals/${fg.id}/withdraw`, { amount: 30000, date: today, toId: acct.pool, note: 'School fees' })).status, 200);
  assert.equal(await bal('Aline', acct.pool), 200000 - 40000 - 9999 + 50000 - 20000 + 30000);
  s = await st('Eric'); assert.equal(s.goals.find((x: any) => x.id === fg.id).stats.saved, 70000);
  assert.ok(s.entries.some((e: any) => e.postings.some((p: any) => p.line === `goal:${fg.id}`)));
  assert.throws(() => app.store.run('DELETE FROM goal_moves'), /append-only/);
});

test('debts and loans: outstanding balance, repayments through the ledger, forecasts, privacy', async () => {
  let s = (await call('Aline', 'POST', '/api/debts', { owner: 'me', direction: 'borrowed', counterparty: 'Umwalimu SACCO', principal: 600000, currency: 'RWF', rate: 14, start: today, installment: 100000, accountId: acct.bk })).body;
  const d = s.debts[0];
  assert.equal(d.stats.outstanding, 600000); assert.equal(d.stats.paymentsLeft, 6);
  assert.equal(await bal('Aline', acct.bk), 1000000 - 30000 - 100000 + 600000);
  // borrowing is not income
  assert.equal(s.budgets.find((x: any) => x.name === 'My month').actual, 30000);
  await call('Aline', 'POST', `/api/debts/${d.id}/charges`, { amount: 7000, date: today, note: 'Interest for the month' });
  s = (await call('Aline', 'POST', `/api/debts/${d.id}/payments`, { amount: 107000, date: today, accountId: acct.bk })).body;
  assert.equal(s.debts[0].stats.outstanding, 500000); assert.equal(s.debts[0].stats.paymentsLeft, 5);
  assert.equal(await bal('Aline', acct.bk), 1470000 - 107000);
  assert.equal((await call('Aline', 'POST', `/api/debts/${d.id}/payments`, { amount: 900000, date: today })).status, 400);
  assert.equal((await call('Aline', 'POST', `/api/debts/${d.id}/payments`, { amount: 1, date: '2099-01-01' })).status, 400);
  assert.equal((await st('Eric')).debts.length, 0);
  assert.equal((await call('Eric', 'POST', `/api/debts/${d.id}/payments`, { amount: 1, date: today })).status, 404);
  // money lent, paid back in full
  s = (await call('Eric', 'POST', '/api/debts', { owner: 'me', direction: 'lent', counterparty: 'Cousin Jean', principal: 50000, currency: 'RWF', start: today, accountId: acct.eric })).body;
  const l = s.debts[0]; assert.equal(await bal('Eric', acct.eric), 100000);
  s = (await call('Eric', 'POST', `/api/debts/${l.id}/payments`, { amount: 50000, date: today, accountId: acct.eric })).body;
  assert.equal(s.debts[0].stats.status, 'paid'); assert.equal(await bal('Eric', acct.eric), 150000);
  assert.throws(() => app.store.run('UPDATE debt_moves SET amount = 1'), /append-only/);
});

test('income sources: expected never changes a balance, receiving does', async () => {
  let s = (await call('Aline', 'POST', '/api/income', { name: 'Salary, Ministry', type: 'Salary', payer: 'MINECOFIN', amount: 450000, currency: 'RWF', frequency: 'monthly', nextDate: today, reliability: 'high', verification: 'documented' })).body;
  const src = s.income[0]; assert.equal(src.perMonth, 450000); assert.equal(src.thisMonth, 0);
  const before = await bal('Aline', acct.bk);
  await call('Aline', 'POST', '/api/income', { name: 'Rent, Kicukiro', type: 'Rental', amount: 600000, currency: 'RWF', frequency: 'quarterly', reliability: 'medium', verification: 'unverified' });
  assert.equal(await bal('Aline', acct.bk), before);
  s = (await call('Aline', 'POST', `/api/income/${src.id}/receive`, { amount: 450000, date: today, accountId: acct.bk })).body;
  const got = s.income.find((x: any) => x.id === src.id);
  assert.equal(got.thisMonth, 450000); assert.ok(got.nextDate > today);
  assert.equal(s.income.find((x: any) => x.name === 'Rent, Kicukiro').perMonth, 200000);
  assert.equal(await bal('Aline', acct.bk), before + 450000);
  assert.equal((await call('Aline', 'POST', `/api/income/${src.id}/receive`, { amount: 1, date: today, accountId: acct.pool })).status, 400); // income goes to a personal account
  assert.equal((await st('Eric')).income.length, 0);
  assert.equal((await call('Eric', 'POST', `/api/income/${src.id}/receive`, { amount: 1, date: today, accountId: acct.eric })).status, 404);
  s = (await call('Aline', 'PATCH', `/api/income/${src.id}`, { active: false })).body;
  assert.equal(s.income.find((x: any) => x.id === src.id).perMonth, 0);
});

test('net worth: money plus share of assets plus money lent, minus debts; each sees only their own', async () => {
  await call('Aline', 'POST', '/api/assets', { name: 'Plot', category: 'Land', currency: 'RWF', value: 10000000, owners: [{ kind: 'person', id: ids.Aline, pct: 60 }, { kind: 'person', id: ids.Eric, pct: 40 }] });
  const a = (await st('Aline')).worth.me.RWF;
  const cash = (await st('Aline')).accounts.filter((x: any) => x.owner.kind === 'person' && x.owner.id === ids.Aline).reduce((t: number, x: any) => t + x.balance, 0);
  assert.equal(a.cash, cash); assert.equal(a.assets, 6000000); assert.equal(a.borrowed, 500000); assert.equal(a.net, cash + 6000000 - 500000); assert.equal(a.estimated, 6000000);
  const e = (await st('Eric')).worth;
  assert.equal(e.me.RWF.assets, 4000000);
  assert.ok(e[fam]); assert.ok(!(await st('Grace')).worth[fam]);
});