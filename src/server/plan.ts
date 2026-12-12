// Release 0.3 endpoints: budgets, savings goals, debts and loans, income sources, net worth.
// Every movement of real money becomes a balanced ledger entry; plans themselves never change a balance.
import { randomUUID } from 'node:crypto';
import type { Store } from './db';
import { Ctx, Body, fail, str, optStr, date, oneOf, today } from './app';
import * as R from '../shared/rules';
import * as P from '../shared/plan';
import type { Asset } from '../shared/records';

type On = (method: string, path: string, fn: (c: Ctx) => unknown, raw?: boolean) => void;
interface Deps { on: On; store: Store; need: (u: string | null) => string; view: (u: string) => unknown; assets: () => Asset[] }

export function registerPlan({ on, store, need, view, assets }: Deps) {
  const now = () => new Date().toISOString();
  const money = (b: Body, k: string, required = true) => {
    if (!required && (b[k] === undefined || b[k] === null || b[k] === '')) return undefined;
    const v = Number(b[k]); if (!Number.isSafeInteger(v) || v <= 0) fail(400, 'Enter an amount above zero.'); return v;
  };
  const pastDate = (b: Body, k: string) => { const d = date(b, k); if (d > today()) fail(400, 'The date cannot be in the future.'); return d; };
  const ownerOf = (c: R.Core, u: string, b: Body, what: string): R.Owner => {
    const sel = str(b, 'owner', 64), owner: R.Owner = sel === 'me' ? { kind: 'person', id: u } : { kind: 'family', id: sel };
    if (owner.kind === 'family' && !c.families.some(f => f.id === owner.id)) fail(400, 'Unknown family.');
    if (!P.canManagePlan(c, u, owner)) fail(403, `Only a family administrator can add a family ${what}.`);
    return owner;
  };
  const famOf = (o: R.Owner) => o.kind === 'family' ? o.id : null;
  const responsible = (c: R.Core, u: string, b: Body, owner: R.Owner) => {
    const r = optStr(b, 'responsibleId', 64) || u;
    if (owner.kind === 'person' ? r !== u : !R.roleIn(c, r, owner.id)) fail(400, 'The responsible person must be the owner, or a member of that family.');
    return r;
  };
  /** An account the actor may record on, belonging to the plan's owner (or, for a family goal, the actor's own account to contribute from). */
  const account = (c: R.Core, u: string, id: string, currency: R.Currency) => {
    const a = c.accounts.find(x => x.id === id); if (!a) fail(400, 'Choose an account.');
    const can = R.canPostFrom(c, u, a!); if (!can.ok) fail(403, can.why);
    if (a!.currency !== currency) fail(400, `That account is in ${a!.currency}, but this is in ${currency}.`);
    return a!;
  };
  const sameOwner = (a: R.Account, o: R.Owner) => a.owner.kind === o.kind && a.owner.id === o.id;
  const entry = (u: string, type: R.EntryType, d: string, memo: string, postings: R.Posting[]): R.Entry => {
    const e: R.Entry = { id: randomUUID(), date: d, type, memo: memo.slice(0, 120), createdBy: u, postings, createdAt: now() };
    const bad = R.checkEntry(e); if (bad.length) fail(500, bad.join('; ')); return e;
  };

  // ---------- loading ----------
  function budgets(): P.Budget[] {
    const revs = store.all('SELECT * FROM budget_revisions ORDER BY id');
    return store.all('SELECT * FROM budgets ORDER BY created_at').map(r => ({
      id: String(r.id), owner: { kind: r.owner_kind as 'person' | 'family', id: String(r.owner_id) }, name: String(r.name), purpose: String(r.purpose), category: String(r.category),
      period: r.period as 'monthly' | 'once', start: String(r.start), end: (r.end as string) || undefined, planned: Number(r.planned), currency: r.currency as R.Currency,
      responsibleId: String(r.responsible_id), source: String(r.source), priority: r.priority as P.Budget['priority'], status: r.status as P.Budget['status'],
      revisions: revs.filter(v => v.budget_id === r.id).map(v => ({ oldPlanned: v.old_planned === null ? null : Number(v.old_planned), newPlanned: Number(v.new_planned), reason: String(v.reason), by: String(v.by_id), at: String(v.at) })),
    }));
  }
  function goals(): P.Goal[] {
    const moves = store.all('SELECT * FROM goal_moves ORDER BY date, at');
    return store.all('SELECT * FROM goals ORDER BY created_at').map(r => ({
      id: String(r.id), owner: { kind: r.owner_kind as 'person' | 'family', id: String(r.owner_id) }, name: String(r.name), kind: String(r.kind), target: Number(r.target),
      currency: r.currency as R.Currency, targetDate: (r.target_date as string) || undefined, accountId: (r.account_id as string) || undefined, frequency: r.frequency as P.Goal['frequency'],
      responsibleId: String(r.responsible_id), status: r.status as P.Goal['status'],
      moves: moves.filter(m => m.goal_id === r.id).map(m => ({ id: String(m.id), kind: m.kind as 'deposit' | 'withdraw', amount: Number(m.amount), date: String(m.date), note: String(m.note), entryId: (m.entry_id as string) || undefined, by: String(m.by_id), at: String(m.at) })),
    }));
  }
  function debts(): P.Debt[] {
    const moves = store.all('SELECT * FROM debt_moves ORDER BY date, at');
    return store.all('SELECT * FROM debts ORDER BY created_at').map(r => ({
      id: String(r.id), owner: { kind: r.owner_kind as 'person' | 'family', id: String(r.owner_id) }, direction: r.direction as 'borrowed' | 'lent', counterparty: String(r.counterparty),
      purpose: String(r.purpose), principal: Number(r.principal), currency: r.currency as R.Currency, rate: r.rate === null ? undefined : Number(r.rate), start: String(r.start),
      due: (r.due as string) || undefined, installment: r.installment === null ? undefined : Number(r.installment), collateral: String(r.collateral), docId: (r.doc_id as string) || undefined,
      moves: moves.filter(m => m.debt_id === r.id).map(m => ({ id: String(m.id), kind: m.kind as 'payment' | 'charge', amount: Number(m.amount), date: String(m.date), note: String(m.note), entryId: (m.entry_id as string) || undefined, by: String(m.by_id), at: String(m.at) })),
    }));
  }
  function incomes(uid: string): P.IncomeSource[] {
    return store.all('SELECT * FROM income_sources WHERE owner_id = ? ORDER BY created_at', uid).map(r => ({
      id: String(r.id), ownerId: String(r.owner_id), name: String(r.name), type: String(r.type), payer: String(r.payer), amount: Number(r.amount), currency: r.currency as R.Currency,
      frequency: r.frequency as P.IncomeSource['frequency'], nextDate: (r.next_date as string) || undefined, variable: !!r.variable, reliability: r.reliability as P.IncomeSource['reliability'],
      verification: r.verification as P.IncomeSource['verification'], docId: (r.doc_id as string) || undefined, active: !!r.active,
      receipts: store.all('SELECT * FROM income_receipts WHERE source_id = ? ORDER BY date DESC', String(r.id)).map(x => ({ id: String(x.id), entryId: String(x.entry_id), date: String(x.date), amount: Number(x.amount) })),
    }));
  }

  // ---------- what one person sees ----------
  function planView(c: R.Core, uid: string) {
    const t = today(), as = assets(), ds = debts();
    const bs = budgets().filter(b => P.canViewPlan(c, uid, b.owner)).map(b => {
      const actual = P.budgetActual(c, b, t);
      return { ...b, actual, window: P.budgetWindow(b, t), ...P.budgetStatus(b.planned, actual), canEdit: P.canManagePlan(c, uid, b.owner), history: b.period === 'monthly' ? P.budgetHistory(c, b, t) : [] };
    });
    const gs = goals().filter(g => P.canViewPlan(c, uid, g.owner)).map(g => ({ ...g, stats: P.goalStats(g, t), canDeposit: P.canDepositGoal(c, uid, g), canWithdraw: P.canWithdrawGoal(c, uid, g) }));
    const vds = ds.filter(d => P.canViewPlan(c, uid, d.owner)).map(d => ({ ...d, stats: P.debtStats(d, t), canEdit: P.canManagePlan(c, uid, d.owner) }));
    const inc = incomes(uid).map(s => ({ ...s, perMonth: P.monthlyEquivalent(s), thisMonth: s.receipts.filter(r => r.date.startsWith(t.slice(0, 7))).reduce((x, r) => x + r.amount, 0) }));
    const balances = c.accounts.map(a => ({ owner: a.owner, currency: a.currency, balance: R.balance(c, a.id) }));
    const worth: Record<string, ReturnType<typeof P.netWorth>> = { me: P.netWorth({ kind: 'person', id: uid }, balances, as, ds, t) };
    for (const m of c.memberships.filter(m => m.personId === uid)) if (P.canViewPlan(c, uid, { kind: 'family', id: m.familyId })) worth[m.familyId] = P.netWorth({ kind: 'family', id: m.familyId }, balances, as, ds, t);
    return { budgets: bs, goals: gs, debts: vds, income: inc, worth };
  }

  // ================= budgets =================
  on('POST', '/api/budgets', ({ uid, body }) => {
    const u = need(uid), c = store.core(), owner = ownerOf(c, u, body, 'budget');
    const period = oneOf(body, 'period', ['monthly', 'once'] as const), start = date(body, 'start'), end = period === 'once' ? date(body, 'end') : undefined;
    if (end && end < start) fail(400, 'The end date is before the start date.');
    const planned = money(body, 'planned')!, name = str(body, 'name', 80), id = randomUUID(), at = now();
    store.tx(() => {
      store.run('INSERT INTO budgets (id, owner_kind, owner_id, name, purpose, category, period, start, end, planned, currency, responsible_id, source, priority, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, owner.kind, owner.id, name, optStr(body, 'purpose', 200) || '', oneOf(body, 'category', P.BUDGET_CATS), period, start, end || null, planned, oneOf(body, 'currency', R.CURRENCIES),
        responsible(c, u, body, owner), optStr(body, 'source', 80) || '', oneOf(body, 'priority', P.PRIORITIES), u, at);
      store.run('INSERT INTO budget_revisions (budget_id, old_planned, new_planned, reason, by_id, at) VALUES (?, NULL, ?, ?, ?, ?)', id, planned, 'Created', u, at);
      store.audit(u, famOf(owner), 'Created budget', `${name}: ${R.fmt(planned, body.currency as R.Currency)}`);
    });
    return view(u);
  });
  const budgetFor = (u: string, id: string) => { const c = store.core(), b = budgets().find(x => x.id === id); if (!b || !P.canViewPlan(c, u, b.owner)) fail(404, 'Budget not found.'); if (!P.canManagePlan(c, u, b!.owner)) fail(403, 'Only the owner, or a family administrator, can change this budget.'); return b!; };
  on('POST', '/api/budgets/:id/revise', ({ uid, body, params: [id] }) => {
    const u = need(uid), b = budgetFor(u, id), planned = money(body, 'planned')!, reason = str(body, 'reason', 200, 3);
    if (planned === b.planned) fail(400, 'That is already the planned amount.');
    store.tx(() => {
      store.run('INSERT INTO budget_revisions (budget_id, old_planned, new_planned, reason, by_id, at) VALUES (?, ?, ?, ?, ?, ?)', id, b.planned, planned, reason, u, now());
      store.run('UPDATE budgets SET planned = ? WHERE id = ?', planned, id);
      store.audit(u, famOf(b.owner), 'Revised budget', `${b.name}: ${R.fmt(b.planned, b.currency)} → ${R.fmt(planned, b.currency)} (${reason})`);
    });
    return view(u);
  });
  on('POST', '/api/budgets/:id/status', ({ uid, body, params: [id] }) => {
    const u = need(uid), b = budgetFor(u, id), status = oneOf(body, 'status', ['active', 'closed'] as const);
    store.tx(() => { store.run('UPDATE budgets SET status = ? WHERE id = ?', status, id); store.audit(u, famOf(b.owner), status === 'closed' ? 'Closed budget' : 'Reopened budget', b.name); });
    return view(u);
  });

  // ================= savings goals =================
  on('POST', '/api/goals', ({ uid, body }) => {
    const u = need(uid), c = store.core(), owner = ownerOf(c, u, body, 'savings goal');
    const currency = oneOf(body, 'currency', R.CURRENCIES), accountId = optStr(body, 'accountId', 64);
    if (accountId) { const a = account(c, u, accountId, currency); if (!sameOwner(a, owner)) fail(400, owner.kind === 'family' ? 'Keep a family goal in a family account.' : 'Keep a personal goal in one of your own accounts.'); }
    const targetDate = optStr(body, 'targetDate', 10) ? date(body, 'targetDate') : undefined;
    if (targetDate && targetDate <= today()) fail(400, 'The target date must be in the future.');
    const name = str(body, 'name', 80), target = money(body, 'target')!;
    store.tx(() => {
      store.run('INSERT INTO goals (id, owner_kind, owner_id, name, kind, target, currency, target_date, account_id, frequency, responsible_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        randomUUID(), owner.kind, owner.id, name, oneOf(body, 'kind', P.GOAL_KINDS), target, currency, targetDate || null, accountId || null, oneOf(body, 'frequency', P.FREQUENCIES), responsible(c, u, body, owner), u, now());
      store.audit(u, famOf(owner), 'Created savings goal', `${name}: ${R.fmt(target, currency)}`);
    });
    return view(u);
  });
  const goalFor = (u: string, id: string) => { const c = store.core(), g = goals().find(x => x.id === id); if (!g || !P.canViewPlan(c, u, g.owner)) fail(404, 'Savings goal not found.'); return { c, g: g! }; };
  on('POST', '/api/goals/:id/deposit', ({ uid, body, params: [id] }) => {
    const u = need(uid), { c, g } = goalFor(u, id);
    if (!P.canDepositGoal(c, u, g)) fail(403, 'Your role cannot add to this goal.');
    if (g.status !== 'active') fail(400, 'This goal is closed.');
    const amount = money(body, 'amount')!, d = pastDate(body, 'date'), fromId = optStr(body, 'fromId', 64), memo = `Saving: ${g.name}`;
    let e: R.Entry | undefined;
    if (fromId && fromId !== g.accountId) {
      const from = account(c, u, fromId, g.currency);
      if (g.accountId) {
        const to = c.accounts.find(a => a.id === g.accountId)!;
        const type = from.owner.kind === 'person' && to.owner.kind === 'family' ? 'contribution' : 'transfer';
        try { e = R.buildEntry(c, { type, amount, category: 'Savings', fromId, toId: to.id, memo, date: d }, u, randomUUID(), now()); } catch (x) { fail(400, (x as Error).message); }
      } else {
        // the goal's money is kept outside the app's accounts (an ikimina, a cash box): it leaves the account into the goal
        if (!sameOwner(from, g.owner) && !(g.owner.kind === 'family' && from.owner.kind === 'person')) fail(400, 'Use an account that belongs to the goal\'s owner, or your own account.');
        e = entry(u, from.owner.kind === 'person' && g.owner.kind === 'family' ? 'contribution' : 'transfer', d, memo, [{ line: R.acctLine(from.id), amount: -amount, currency: g.currency }, { line: `goal:${g.id}`, amount, currency: g.currency }]);
      }
    }
    store.tx(() => {
      if (e) store.insertEntry(e);
      store.run('INSERT INTO goal_moves (id, goal_id, kind, amount, date, note, entry_id, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), id, 'deposit', amount, d, optStr(body, 'note', 120) || '', e?.id || null, u, now());
      if (P.goalStats(g, today()).saved + amount >= g.target) store.run("UPDATE goals SET status = 'reached' WHERE id = ?", id);
      store.audit(u, famOf(g.owner), 'Added to savings goal', `${g.name}: ${R.fmt(amount, g.currency)}`);
    });
    return view(u);
  });
  on('POST', '/api/goals/:id/withdraw', ({ uid, body, params: [id] }) => {
    const u = need(uid), { c, g } = goalFor(u, id);
    if (!P.canWithdrawGoal(c, u, g)) fail(403, g.owner.kind === 'family' ? 'Only a family administrator can take money out of a family goal.' : 'Only the owner can take money out.');
    const amount = money(body, 'amount')!, d = pastDate(body, 'date'), toId = optStr(body, 'toId', 64), note = str(body, 'note', 120, 3);
    if (amount > P.goalStats(g, today()).saved) fail(400, 'That is more than is saved.');
    let e: R.Entry | undefined;
    if (toId && toId !== g.accountId) {
      const to = account(c, u, toId, g.currency); if (!sameOwner(to, g.owner)) fail(400, 'Money taken out of a goal goes to an account of the same owner.');
      if (g.accountId) { try { e = R.buildEntry(c, { type: 'transfer', amount, category: 'Savings', fromId: g.accountId, toId, memo: `From savings: ${g.name}`, date: d }, u, randomUUID(), now()); } catch (x) { fail(400, (x as Error).message); } }
      else e = entry(u, 'transfer', d, `From savings: ${g.name}`, [{ line: `goal:${g.id}`, amount: -amount, currency: g.currency }, { line: R.acctLine(to.id), amount, currency: g.currency }]);
    }
    store.tx(() => {
      if (e) store.insertEntry(e);
      store.run('INSERT INTO goal_moves (id, goal_id, kind, amount, date, note, entry_id, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), id, 'withdraw', amount, d, note, e?.id || null, u, now());
      if (g.status === 'reached') store.run("UPDATE goals SET status = 'active' WHERE id = ?", id);
      store.audit(u, famOf(g.owner), 'Took money out of savings goal', `${g.name}: ${R.fmt(amount, g.currency)} (${note})`);
    });
    return view(u);
  });
  on('POST', '/api/goals/:id/status', ({ uid, body, params: [id] }) => {
    const u = need(uid), { c, g } = goalFor(u, id); if (!P.canManagePlan(c, u, g.owner)) fail(403, 'Only the owner, or a family administrator, can close this goal.');
    const status = oneOf(body, 'status', ['active', 'closed'] as const);
    store.tx(() => { store.run('UPDATE goals SET status = ? WHERE id = ?', status, id); store.audit(u, famOf(g.owner), status === 'closed' ? 'Closed savings goal' : 'Reopened savings goal', g.name); });
    return view(u);
  });

  // ================= debts and loans =================
  on('POST', '/api/debts', ({ uid, body }) => {
    const u = need(uid), c = store.core(), owner = ownerOf(c, u, body, 'loan');
    const direction = oneOf(body, 'direction', ['borrowed', 'lent'] as const), currency = oneOf(body, 'currency', R.CURRENCIES), principal = money(body, 'principal')!;
    const start = pastDate(body, 'start'), due = optStr(body, 'due', 10) ? date(body, 'due') : undefined; if (due && due < start) fail(400, 'The due date is before the start date.');
    const rate = body.rate === undefined || body.rate === '' ? undefined : Number(body.rate); if (rate !== undefined && !(rate >= 0 && rate <= 200)) fail(400, 'The interest rate must be between 0 and 200% a year.');
    const installment = money(body, 'installment', false), docId = optStr(body, 'docId', 64), accountId = optStr(body, 'accountId', 64);
    const counterparty = str(body, 'counterparty', 80), id = randomUUID();
    let e: R.Entry | undefined;
    if (accountId) {
      const a = account(c, u, accountId, currency); if (!sameOwner(a, owner)) fail(400, 'The money must go into or out of an account of the same owner.');
      const sign = direction === 'borrowed' ? 1 : -1;
      e = entry(u, 'loan', start, `${direction === 'borrowed' ? 'Borrowed from' : 'Lent to'} ${counterparty}`, [{ line: R.acctLine(a.id), amount: sign * principal, currency }, { line: P.loanLine(id), amount: -sign * principal, currency }]);
    }
    store.tx(() => {
      store.run('INSERT INTO debts (id, owner_kind, owner_id, direction, counterparty, purpose, principal, currency, rate, start, due, installment, collateral, doc_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, owner.kind, owner.id, direction, counterparty, optStr(body, 'purpose', 120) || '', principal, currency, rate ?? null, start, due || null, installment ?? null, optStr(body, 'collateral', 120) || '', docId || null, u, now());
      if (e) store.insertEntry(e);
      store.audit(u, famOf(owner), direction === 'borrowed' ? 'Recorded money borrowed' : 'Recorded money lent', `${counterparty}: ${R.fmt(principal, currency)}`);
    });
    return view(u);
  });
  const debtFor = (u: string, id: string) => { const c = store.core(), d = debts().find(x => x.id === id); if (!d || !P.canViewPlan(c, u, d.owner)) fail(404, 'Loan not found.'); if (!P.canManagePlan(c, u, d!.owner)) fail(403, 'Only the owner, or a family administrator, can record on this loan.'); return { c, d: d! }; };
  on('POST', '/api/debts/:id/payments', ({ uid, body, params: [id] }) => {
    const u = need(uid), { c, d } = debtFor(u, id), amount = money(body, 'amount')!, day = pastDate(body, 'date'), accountId = optStr(body, 'accountId', 64);
    if (amount > P.debtStats(d, today()).outstanding) fail(400, `That is more than the ${R.fmt(P.debtStats(d, today()).outstanding, d.currency)} still owed.`);
    let e: R.Entry | undefined;
    if (accountId) {
      const a = account(c, u, accountId, d.currency); if (!sameOwner(a, d.owner)) fail(400, 'Use an account of the same owner as the loan.');
      const sign = d.direction === 'borrowed' ? -1 : 1;
      e = entry(u, 'loan', day, `${d.direction === 'borrowed' ? 'Repayment to' : 'Repayment from'} ${d.counterparty}`, [{ line: R.acctLine(a.id), amount: sign * amount, currency: d.currency }, { line: P.loanLine(d.id), amount: -sign * amount, currency: d.currency }]);
    }
    store.tx(() => {
      if (e) store.insertEntry(e);
      store.run('INSERT INTO debt_moves (id, debt_id, kind, amount, date, note, entry_id, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), id, 'payment', amount, day, optStr(body, 'note', 120) || '', e?.id || null, u, now());
      store.audit(u, famOf(d.owner), 'Recorded loan repayment', `${d.counterparty}: ${R.fmt(amount, d.currency)}`);
    });
    return view(u);
  });
  on('POST', '/api/debts/:id/charges', ({ uid, body, params: [id] }) => {
    const u = need(uid), { d } = debtFor(u, id), amount = money(body, 'amount')!, day = pastDate(body, 'date'), note = str(body, 'note', 120, 3);
    store.tx(() => {
      store.run('INSERT INTO debt_moves (id, debt_id, kind, amount, date, note, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), id, 'charge', amount, day, note, u, now());
      store.audit(u, famOf(d.owner), 'Added interest or fee to loan', `${d.counterparty}: ${R.fmt(amount, d.currency)} (${note})`);
    });
    return view(u);
  });

  // ================= income sources (always personal: income belongs to a person) =================
  on('POST', '/api/income', ({ uid, body }) => {
    const u = need(uid), name = str(body, 'name', 80), frequency = oneOf(body, 'frequency', P.INCOME_FREQUENCIES);
    const nextDate = optStr(body, 'nextDate', 10) ? date(body, 'nextDate') : undefined;
    store.tx(() => {
      store.run('INSERT INTO income_sources (id, owner_id, name, type, payer, amount, currency, frequency, next_date, variable, reliability, verification, doc_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        randomUUID(), u, name, oneOf(body, 'type', R.INCOME_CATS), optStr(body, 'payer', 80) || '', money(body, 'amount')!, oneOf(body, 'currency', R.CURRENCIES), frequency, nextDate || null,
        body.variable ? 1 : 0, oneOf(body, 'reliability', P.RELIABILITY), oneOf(body, 'verification', P.VERIFICATION), optStr(body, 'docId', 64) || null, now());
      store.audit(u, null, 'Added income source', name);
    });
    return view(u);
  });
  const sourceFor = (u: string, id: string) => { const s = incomes(u).find(x => x.id === id); if (!s) fail(404, 'Income source not found.'); return s!; };
  on('PATCH', '/api/income/:id', ({ uid, body, params: [id] }) => {
    const u = need(uid), s = sourceFor(u, id);
    const active = body.active === undefined ? s.active : !!body.active, amount = money(body, 'amount', false) ?? s.amount;
    const reliability = body.reliability === undefined ? s.reliability : oneOf(body, 'reliability', P.RELIABILITY), verification = body.verification === undefined ? s.verification : oneOf(body, 'verification', P.VERIFICATION);
    const nextDate = body.nextDate === undefined ? s.nextDate : optStr(body, 'nextDate', 10) ? date(body, 'nextDate') : undefined;
    store.tx(() => {
      store.run('UPDATE income_sources SET active = ?, amount = ?, reliability = ?, verification = ?, next_date = ? WHERE id = ?', active ? 1 : 0, amount, reliability, verification, nextDate || null, id);
      store.audit(u, null, 'Updated income source', s.name);
    });
    return view(u);
  });
  on('POST', '/api/income/:id/receive', ({ uid, body, params: [id] }) => {
    const u = need(uid), c = store.core(), s = sourceFor(u, id), amount = money(body, 'amount')!, d = pastDate(body, 'date'), accountId = str(body, 'accountId', 64);
    const a = account(c, u, accountId, s.currency);
    let e: R.Entry;
    try { e = R.buildEntry(c, { type: 'income', amount, category: s.type, fromId: a.id, memo: s.name, date: d }, u, randomUUID(), now()); } catch (x) { return fail(400, (x as Error).message); }
    store.tx(() => {
      store.insertEntry(e);
      store.run('INSERT INTO income_receipts (id, source_id, entry_id, date, amount, at) VALUES (?, ?, ?, ?, ?, ?)', randomUUID(), id, e.id, d, amount, now());
      const next = s.nextDate && s.nextDate <= d ? P.advanceDate(s.nextDate, s.frequency) : s.nextDate;
      if (s.frequency === 'once') store.run('UPDATE income_sources SET active = 0 WHERE id = ?', id); else if (next !== s.nextDate) store.run('UPDATE income_sources SET next_date = ? WHERE id = ?', next || null, id);
      store.audit(u, null, 'Recorded income received', `${s.name}, ${R.fmt(amount, s.currency)}`);
    });
    return view(u);
  });

  return { view: planView };
}