// Release 0.3 screen: Plan — net worth, budgets, savings goals, loans, income sources.
import React, { useState } from 'react';
import * as R from '../shared/rules';
import * as PL from '../shared/plan';
import type { State } from './api';
import { t, tx, fmtDate, fmtTime, fmtDateTime } from './i18n';
import { nameOf, roleIn, Bar, Banner, Err, P } from './ui';

type Tab = 'overview' | 'budgets' | 'savings' | 'loans' | 'income';
type B = State['budgets'][number]; type G = State['goals'][number]; type D = State['debts'][number]; type I = State['income'][number];
const dayY = (d: string) => fmtDate(new Date(d.slice(0, 10) + 'T12:00:00'), { day: 'numeric', month: 'short', year: 'numeric' });
const monthName = (m: string) => fmtDate(new Date(m + '-15T12:00:00'), { month: 'short', year: '2-digit' });
const tone = (st: 'ok' | 'warn' | 'over') => st === 'over' ? 'over' : st === 'warn' ? 'warn' : 'green';
const ownerIs = (o: R.Owner, ctx: string, me: string) => ctx === 'me' ? o.kind === 'person' && o.id === me : o.kind === 'family' && o.id === ctx;
const major = (v: string, c: R.Currency) => R.toMinor(Number(v), c);
const pretty = (k: string) => t(k.charAt(0).toUpperCase() + k.slice(1));
/** Accounts I can record on, in a currency, optionally limited to an owner. */
const postable = (s: State, c: R.Currency, owner?: R.Owner) => s.accounts.filter(a => a.canPost && a.currency === c && (!owner || (a.owner.kind === owner.kind && a.owner.id === owner.id)));
const acctName = (s: State, a: State['accounts'][number]) => a.name + (a.owner.kind === 'family' ? ` · ${s.families.find(f => f.id === a.owner.id)?.name}` : '');

export function Plan(p: P) {
  const { s, ctx } = p;
  const fam = s.families.find(f => f.id === ctx);
  const role = fam ? roleIn(s, ctx) : undefined;
  if (fam && !['admin', 'coadmin', 'parent', 'adult'].includes(role || '')) return <><h1>{t('{0} plan', [fam.name])}</h1><Banner text={t("Budgets, savings and loans of the family are open to its administrators, parents and adults.")} /></>;
  const tabs: [Tab, string][] = [['overview', t('Overview')], ['budgets', t('Budgets')], ['savings', t('Savings')], ['loans', t('Loans')], ...(ctx === 'me' ? [['income', t('Income')] as [Tab, string]] : [])];
  // the tab is part of the address: /plan/savings
  const tab = (tabs.some(([k]) => k === p.sub) ? p.sub : 'overview') as Tab;
  const setTab = (k: Tab) => p.setSub(k === 'overview' ? '' : k);
  return <>
    <h1>{fam ? t("{0} plan", [fam.name]) : t("My plan")}</h1>
    {ctx === 'me' ? <Banner text={t("Your budgets, savings, loans and income are private. Family administrators do not see them.")} /> : role && !['admin', 'coadmin'].includes(role) && <Banner text={t("You can see the family's plan and add to its savings. Only administrators create budgets, goals and loans, or take money out of savings.")} />}
    <div className="seg tabs3" role="tablist">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === 'overview' && <Overview {...p} go={setTab} />}
    {tab === 'budgets' && <Budgets {...p} />}
    {tab === 'savings' && <Savings {...p} />}
    {tab === 'loans' && <Loans {...p} />}
    {tab === 'income' && <Income {...p} />}
  </>;
}

// ================= overview =================
function Overview(p: P & { go: (tab: Tab) => void }) {
  const { s, ctx } = p;
  const worth = Object.entries(s.worth[ctx] || {}) as [R.Currency, PL.Worth][];
  const bs = s.budgets.filter(b => ownerIs(b.owner, ctx, s.me.id) && b.status === 'active');
  const gs = s.goals.filter(g => ownerIs(g.owner, ctx, s.me.id) && g.status !== 'closed');
  const ds = s.debts.filter(d => ownerIs(d.owner, ctx, s.me.id) && d.stats.status !== 'paid');
  const soon = new Date(Date.parse(s.today) + 30 * 864e5).toISOString().slice(0, 10);
  const upcoming = ctx === 'me' ? s.income.filter(i => i.active && i.nextDate && i.nextDate <= soon).sort((a, b) => a.nextDate!.localeCompare(b.nextDate!)) : [];
  return <div className="grid">
    <section className="card hero"><span className="label">{t("Net worth")}</span>
      {worth.length === 0 && <p className="muted">{ctx === 'me' ? t('Add accounts, assets or loans to see what you have, minus what is owed.') : t('Add accounts, assets or loans to see what the family has, minus what is owed.')}</p>}
      {worth.map(([c, w]) => <div key={c}><div className="big">{R.fmt(w.net, c)}</div>
        <div className="worth-rows">
          <div className="between"><span>{t("Money in accounts")}</span><span>{R.fmt(w.cash, c)}</span></div>
          <div className="between"><span>{ctx === 'me' ? t("Your share of assets") : t("Family assets")}</span><span>{R.fmt(w.assets, c)}</span></div>
          {w.lent > 0 && <div className="between"><span>{ctx === 'me' ? t('Money lent, still owed to you') : t('Money lent, still owed to the family')}</span><span>{R.fmt(w.lent, c)}</span></div>}
          {w.borrowed > 0 && <div className="between"><span>{t("Debts")}</span><span className="neg">−{R.fmt(w.borrowed, c)}</span></div>}
        </div>
        {w.estimated > 0 && <p className="muted small-t">{t('{0} of the asset value is an estimate.', [R.fmt(w.estimated, c)])}</p>}</div>)}
      <p className="muted small-t">{t("Each currency is shown separately; nothing is converted.")}</p>
    </section>
    <section className="card"><div className="between"><h2>{t("Budgets")}</h2><button className="link" onClick={() => p.go('budgets')}>{t("All budgets")}</button></div>
      {bs.length === 0 && <p className="muted">{t("No budgets yet.")}</p>}
      {bs.slice(0, 5).map(b => <div key={b.id}><div className="between"><span>{b.name}</span><span className="small-t">{t('{0} of {1}', [R.fmt(b.actual, b.currency), R.fmt(b.planned, b.currency)])}</span></div><Bar pct={b.pct} tone={tone(b.state)} /></div>)}
    </section>
    <section className="card"><div className="between"><h2>{t("Savings")}</h2><button className="link" onClick={() => p.go('savings')}>{t("All goals")}</button></div>
      {gs.length === 0 && <p className="muted">{t("No savings goals yet.")}</p>}
      {gs.slice(0, 5).map(g => <div key={g.id}><div className="between"><span>{g.name}</span><span className="small-t">{g.stats.pct}%</span></div><Bar pct={g.stats.pct} tone="green" /></div>)}
    </section>
    {(ds.length > 0 || upcoming.length > 0) && <section className="card"><h2>{t("Coming up")}</h2>
      {upcoming.map(i => <div key={i.id} className="between row"><span>{i.name}<span className="s">{t('Expected {0}', [dayY(i.nextDate!)])}</span></span><b className="pos">{R.fmt(i.amount, i.currency)}</b></div>)}
      {ds.map(d => <div key={d.id} className="between row"><span>{d.direction === 'borrowed' ? t("Owed to {0}", [d.counterparty]) : t("{0} owes", [d.counterparty])}<span className="s">{d.due ? t("Due {0}", [dayY(d.due)]) : t("No due date")}{d.stats.status === 'overdue' ? t(" · overdue") : ''}</span></span><b>{R.fmt(d.stats.outstanding, d.currency)}</b></div>)}
    </section>}
  </div>;
}

// ================= budgets =================
function Budgets(p: P) {
  const { s, ctx } = p;
  const list = s.budgets.filter(b => ownerIs(b.owner, ctx, s.me.id));
  const canAdd = ctx === 'me' || ['admin', 'coadmin'].includes(roleIn(s, ctx) || '');
  const [adding, setAdding] = useState(false), [open, setOpen] = useState<string | null>(null);
  return <div className="grid">
    <section className="card wide">
      <div className="between"><h2>{t('Active budgets: {0}', [list.filter(b => b.status === 'active').length])}</h2>{canAdd && !adding && <button className="small" onClick={() => setAdding(true)}>{t("New budget")}</button>}</div>
      {adding && <NewBudget {...p} close={() => setAdding(false)} />}
      {list.length === 0 && !adding && <p className="muted">{t("Set a limit for food, school fees, transport or a building project, and see how much is left as you record spending.")}</p>}
      {list.map(b => <div key={b.id} className="plan-item">
        <button className="head" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? null : b.id)}>
          <span><span className="t">{b.name}</span>{b.status === 'closed' && <span className="chip grey">{t("Closed")}</span>}{b.priority === 'high' && <span className="chip blue">{t("High priority")}</span>}
            <span className="s">{t(b.category)} · {b.period === 'monthly' ? t("every month") : t("{0} to {1}", [dayY(b.start), dayY(b.end!)])} · {t('{0} responsible', [nameOf(s, b.responsibleId)])}</span></span>
          <span className="r"><b>{R.fmt(b.remaining, b.currency)}</b><span className="s">{b.remaining < 0 ? t("over") : t("left")}</span></span>
        </button>
        <Bar pct={b.pct} tone={tone(b.state)} />
        <div className="nums"><span>{t("Spent")} <b>{R.fmt(b.actual, b.currency)}</b></span><span>{t("Planned")} <b>{R.fmt(b.planned, b.currency)}</b></span><span><b>{b.pct}%</b></span>
          {b.state === 'over' && <span className="chip red">{t("Over budget")}</span>}{b.state === 'warn' && <span className="chip amber">{t("80% used")}</span>}</div>
        {open === b.id && <BudgetDetail {...p} b={b} />}
      </div>)}
      <p className="muted small-t">{ctx === 'me' ? t('Spending counts when it leaves your own accounts. Money given to a family is a contribution, not spending.') : t('Spending counts when it leaves the family\'s accounts, including cash held by a helper. Money given to a family is a contribution, not spending.')}</p>
    </section>
  </div>;
}
function NewBudget(p: P & { close: () => void }) {
  const { s, ctx, act } = p;
  const month = s.today.slice(0, 7);
  const [f, setF] = useState({ name: '', category: 'Food', period: 'monthly', start: `${month}-01`, end: '', planned: '', currency: 'RWF', priority: 'medium', responsibleId: s.me.id, source: '', purpose: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const members = ctx === 'me' ? [s.me] : s.people.filter(x => s.memberships.some(m => m.personId === x.id && m.familyId === ctx));
  return <form className="stackform consent" onSubmit={async e => { e.preventDefault();
    if (await act('POST', '/api/budgets', { ...f, owner: ctx, planned: major(f.planned, f.currency as R.Currency), end: f.period === 'once' ? f.end : undefined }, t("Budget created"))) p.close(); }}>
    <b>{t("New budget")}</b>
    <label className="lbl" htmlFor="bn">{t("Name")}</label><input id="bn" value={f.name} onChange={set('name')} placeholder={t("For example: Food for the house")} required maxLength={80} />
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="bc">{t("Spending it covers")}</label><select id="bc" value={f.category} onChange={set('category')}>{PL.BUDGET_CATS.map(c => <option key={c} value={c}>{t(c)}</option>)}</select></span>
      <span><label className="lbl" htmlFor="bp">{t("Amount")}</label><input id="bp" type="number" min="1" step="any" value={f.planned} onChange={set('planned')} required /></span>
      <span><label className="lbl" htmlFor="bcur">{t("Currency")}</label><select id="bcur" value={f.currency} onChange={set('currency')}>{R.CURRENCIES.map(c => <option key={c} value={c}>{t(c)}</option>)}</select></span>
    </div>
    <fieldset className="radios"><legend className="lbl">{t("Period")}</legend>
      <label><input type="radio" name="bper" checked={f.period === 'monthly'} onChange={() => setF({ ...f, period: 'monthly' })} /> {t("Every month")}</label>
      <label><input type="radio" name="bper" checked={f.period === 'once'} onChange={() => setF({ ...f, period: 'once' })} /> {t("Between two dates (a project, a school term)")}</label></fieldset>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="bs">{t("Starts")}</label><input id="bs" type="date" value={f.start} onChange={set('start')} required /></span>
      {f.period === 'once' && <span><label className="lbl" htmlFor="be">{t("Ends")}</label><input id="be" type="date" value={f.end} min={f.start} onChange={set('end')} required /></span>}
      <span><label className="lbl" htmlFor="bpr">{t("Priority")}</label><select id="bpr" value={f.priority} onChange={set('priority')}>{PL.PRIORITIES.map(x => <option key={x} value={x}>{pretty(x)}</option>)}</select></span>
      {ctx !== 'me' && <span><label className="lbl" htmlFor="bres">{t("Responsible")}</label><select id="bres" value={f.responsibleId} onChange={set('responsibleId')}>{members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></span>}
    </div>
    <label className="lbl" htmlFor="bsrc">{t("Source of funds (optional)")}</label><input id="bsrc" value={f.source} onChange={set('source')} placeholder={t("Salary, family contributions…")} maxLength={80} />
    <div className="inline nomargin"><button className="small">{t("Create budget")}</button><button type="button" className="small ghost" onClick={p.close}>{t("Cancel")}</button></div>
  </form>;
}
function BudgetDetail(p: P & { b: B }) {
  const { s, b, act } = p;
  const [amt, setAmt] = useState(''), [why, setWhy] = useState('');
  return <div className="detail">
    {b.history.length > 1 && <><h3>{t("Month by month")}</h3><table className="hist"><thead><tr><th>{t("Month")}</th><th>{t("Planned")}</th><th>{t("Spent")}</th><th>{t("Left")}</th></tr></thead><tbody>
      {b.history.map(h => <tr key={h.month}><td>{monthName(h.month)}</td><td>{R.fmt(h.planned, b.currency)}</td><td>{R.fmt(h.actual, b.currency)}</td><td className={h.actual > h.planned ? 'over' : ''}>{R.fmt(h.planned - h.actual, b.currency)}</td></tr>)}</tbody></table></>}
    <h3>{t("Changes")}</h3>
    {[...b.revisions].reverse().map((r, i) => <div key={i} className="row"><div className="grow"><div className="t">{r.oldPlanned === null ? t("Created at {0}", [R.fmt(r.newPlanned, b.currency)]) : `${R.fmt(r.oldPlanned, b.currency)} → ${R.fmt(r.newPlanned, b.currency)}`}</div><div className="s">{tx(r.reason)} · {nameOf(s, r.by)} · {dayY(r.at)}</div></div></div>)}
    {b.canEdit && <div className="grid2">
      <form className="stackform consent" onSubmit={async e => { e.preventDefault(); if (await act('POST', `/api/budgets/${b.id}/revise`, { planned: major(amt, b.currency), reason: why }, t("Budget changed"))) { setAmt(''); setWhy(''); } }}>
        <b>{t("Change the amount")}</b>
        <label className="lbl" htmlFor={`ra-${b.id}`}>{t("New amount ({0})", [b.currency])}</label><input id={`ra-${b.id}`} type="number" min="1" step="any" value={amt} onChange={e => setAmt(e.target.value)} required />
        <label className="lbl" htmlFor={`rw-${b.id}`}>{t("Why")}</label><input id={`rw-${b.id}`} value={why} onChange={e => setWhy(e.target.value)} required minLength={3} maxLength={200} placeholder={t("Prices went up, school term started…")} />
        <button className="small">{t("Save change")}</button><p className="muted small-t">{t("The old amount and your reason are kept.")}</p></form>
      <div className="consent"><b>{b.status === 'active' ? t("Finished with it?") : t("Closed")}</b>
        <p className="muted small-t">{b.status === 'active' ? t("Closing keeps the budget and its history, and stops the alerts.") : t("Reopen it to track it again.")}</p>
        <button className="small ghost" onClick={() => act('POST', `/api/budgets/${b.id}/status`, { status: b.status === 'active' ? 'closed' : 'active' }, b.status === 'active' ? t("Budget closed") : t("Budget reopened"))}>{b.status === 'active' ? t("Close budget") : t("Reopen budget")}</button></div>
    </div>}
  </div>;
}

// ================= savings =================
function Savings(p: P) {
  const { s, ctx } = p;
  const list = s.goals.filter(g => ownerIs(g.owner, ctx, s.me.id));
  const canAdd = ctx === 'me' || ['admin', 'coadmin'].includes(roleIn(s, ctx) || '');
  const [adding, setAdding] = useState(false), [open, setOpen] = useState<string | null>(null);
  return <div className="grid"><section className="card wide">
    <div className="between"><h2>{t("Savings goals")}</h2>{canAdd && !adding && <button className="small" onClick={() => setAdding(true)}>{t("New goal")}</button>}</div>
    {adding && <NewGoal {...p} close={() => setAdding(false)} />}
    {list.length === 0 && !adding && <p className="muted">{t("Save towards an emergency fund, school fees, land or a house, and see how much to put aside each month.")}</p>}
    {list.map(g => { const st = g.stats; const acc = g.accountId ? s.accounts.find(a => a.id === g.accountId) : undefined;
      return <div key={g.id} className="plan-item">
        <button className="head" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? null : g.id)}>
          <span><span className="t">{g.name}</span>{g.status === 'reached' && <span className="chip green">{t("Reached")}</span>}{g.status === 'closed' && <span className="chip grey">{t("Closed")}</span>}{st.overdue && <span className="chip red">{t("Past target date")}</span>}
            <span className="s">{t(g.kind)} · {acc ? t("kept in {0}", [acc.name]) : t("kept outside the app (ikimina, cash box…)")}{g.targetDate ? t(" · by {0}", [dayY(g.targetDate)]) : ''}</span></span>
          <span className="r"><b>{R.fmt(st.saved, g.currency)}</b><span className="s">{t('of {0}', [R.fmt(g.target, g.currency)])}</span></span>
        </button>
        <Bar pct={st.pct} tone="green" />
        <div className="nums"><span><b>{st.pct}%</b></span><span>{t("Still needed")} <b>{R.fmt(st.remaining, g.currency)}</b></span>
          {st.perMonth > 0 && <span>{t('Put aside {0} a month to make it', [R.fmt(st.perMonth, g.currency)])}</span>}
          {st.estimate && st.remaining > 0 && <span>{t('At your pace: {0}', [dayY(st.estimate)])}</span>}</div>
        {st.late && <p className="warnline">{t("At the pace of the last three months, this goal will be reached after its target date.")}</p>}
        {open === g.id && <GoalDetail {...p} g={g} />}
      </div>; })}
  </section></div>;
}
function NewGoal(p: P & { close: () => void }) {
  const { s, ctx, act } = p;
  const owner: R.Owner = ctx === 'me' ? { kind: 'person', id: s.me.id } : { kind: 'family', id: ctx };
  const [f, setF] = useState({ name: '', kind: 'Emergency fund', target: '', currency: 'RWF', targetDate: '', accountId: '', frequency: 'monthly' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const accts = postable(s, f.currency as R.Currency, owner);
  return <form className="stackform consent" onSubmit={async e => { e.preventDefault();
    if (await act('POST', '/api/goals', { ...f, owner: ctx, target: major(f.target, f.currency as R.Currency), accountId: f.accountId || undefined, targetDate: f.targetDate || undefined }, t("Savings goal created"))) p.close(); }}>
    <b>{t("New savings goal")}</b>
    <label className="lbl" htmlFor="gn">{t("Name")}</label><input id="gn" value={f.name} onChange={set('name')} required maxLength={80} placeholder={t("For example: School fees 2027")} />
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="gk">{t("Kind")}</label><select id="gk" value={f.kind} onChange={set('kind')}>{PL.GOAL_KINDS.map(k => <option key={k} value={k}>{t(k)}</option>)}</select></span>
      <span><label className="lbl" htmlFor="gt">{t("Target amount")}</label><input id="gt" type="number" min="1" step="any" value={f.target} onChange={set('target')} required /></span>
      <span><label className="lbl" htmlFor="gc">{t("Currency")}</label><select id="gc" value={f.currency} onChange={e => setF({ ...f, currency: e.target.value, accountId: '' })}>{R.CURRENCIES.map(c => <option key={c} value={c}>{t(c)}</option>)}</select></span>
    </div>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="gd">{t("Target date (optional)")}</label><input id="gd" type="date" min={s.today} value={f.targetDate} onChange={set('targetDate')} /></span>
      <span><label className="lbl" htmlFor="gf">{t("Saving")}</label><select id="gf" value={f.frequency} onChange={set('frequency')}>{PL.FREQUENCIES.map(x => <option key={x} value={x}>{pretty(x)}</option>)}</select></span>
    </div>
    <label className="lbl" htmlFor="ga">{t("Where the money is kept")}</label>
    <select id="ga" value={f.accountId} onChange={set('accountId')}><option value="">{t("Outside the app's accounts (ikimina, SACCO share, cash box)")}</option>{accts.map(a => <option key={a.id} value={a.id}>{acctName(s, a)}</option>)}</select>
    <p className="muted small-t">{f.accountId ? t("Adding to the goal moves money into this account.") : t("Adding to the goal takes money out of the account you choose and puts it aside.")}</p>
    <div className="inline nomargin"><button className="small">{t("Create goal")}</button><button type="button" className="small ghost" onClick={p.close}>{t("Cancel")}</button></div>
  </form>;
}
function GoalDetail(p: P & { g: G }) {
  const { s, g, act } = p;
  const [amt, setAmt] = useState(''), [from, setFrom] = useState(''), [date, setDate] = useState(s.today);
  const [wamt, setWamt] = useState(''), [to, setTo] = useState(''), [why, setWhy] = useState('');
  const fromOpts = postable(s, g.currency).filter(a => a.id !== g.accountId && ((a.owner.kind === g.owner.kind && a.owner.id === g.owner.id) || (g.owner.kind === 'family' && a.owner.kind === 'person')));
  const toOpts = postable(s, g.currency, g.owner).filter(a => a.id !== g.accountId);
  const acc = g.accountId ? s.accounts.find(a => a.id === g.accountId) : undefined;
  return <div className="detail">
    <h3>{t("History")}</h3>
    {g.moves.length === 0 && <p className="muted">{t("Nothing added yet.")}</p>}
    {[...g.moves].reverse().map(m => <div key={m.id} className="row"><div className="grow"><div className="t">{m.kind === 'deposit' ? t("Added") : t("Taken out")}{m.note ? `: ${m.note}` : ''}</div><div className="s">{dayY(m.date)} · {nameOf(s, m.by)}{m.entryId ? t(" · in the ledger") : ''}</div></div><b className={m.kind === 'deposit' ? 'pos' : ''}>{m.kind === 'deposit' ? '+' : '−'}{R.fmt(m.amount, g.currency)}</b></div>)}
    <div className="grid2">
      {g.canDeposit && g.status !== 'closed' && <form className="stackform consent" onSubmit={async e => { e.preventDefault(); if (await act('POST', `/api/goals/${g.id}/deposit`, { amount: major(amt, g.currency), date, fromId: from || undefined }, t("Added to savings"))) setAmt(''); }}>
        <b>{t("Add money")}</b>
        <label className="lbl" htmlFor={`da-${g.id}`}>{t("Amount ({0})", [g.currency])}</label><input id={`da-${g.id}`} type="number" min="1" step="any" value={amt} onChange={e => setAmt(e.target.value)} required />
        <label className="lbl" htmlFor={`df-${g.id}`}>{t("From")}</label>
        <select id={`df-${g.id}`} value={from} onChange={e => setFrom(e.target.value)}><option value="">{acc ? t("It is already in {0}", [acc.name]) : t("Money not in any account here")}</option>{fromOpts.map(a => <option key={a.id} value={a.id}>{acctName(s, a)}</option>)}</select>
        <label className="lbl" htmlFor={`dd-${g.id}`}>{t("Date")}</label><input id={`dd-${g.id}`} type="date" max={s.today} value={date} onChange={e => setDate(e.target.value)} />
        <button className="small">{t("Add")}</button>
        {g.owner.kind === 'family' && from && s.accounts.find(a => a.id === from)?.owner.kind === 'person' && <p className="muted small-t">{t("This is a contribution from your own money to the family.")}</p>}
      </form>}
      {g.canWithdraw && <form className="stackform consent" onSubmit={async e => { e.preventDefault(); if (await act('POST', `/api/goals/${g.id}/withdraw`, { amount: major(wamt, g.currency), date: s.today, toId: to || undefined, note: why }, t("Taken out of savings"))) { setWamt(''); setWhy(''); } }}>
        <b>{t("Take money out")}</b>
        <label className="lbl" htmlFor={`wa-${g.id}`}>{t("Amount ({0})", [g.currency])}</label><input id={`wa-${g.id}`} type="number" min="1" step="any" max={g.stats.saved / 10 ** R.MINOR[g.currency]} value={wamt} onChange={e => setWamt(e.target.value)} required />
        <label className="lbl" htmlFor={`wt-${g.id}`}>{t("To")}</label>
        <select id={`wt-${g.id}`} value={to} onChange={e => setTo(e.target.value)}><option value="">{acc ? t("Leave it in {0}", [acc.name]) : t("Not into an account here")}</option>{toOpts.map(a => <option key={a.id} value={a.id}>{acctName(s, a)}</option>)}</select>
        <label className="lbl" htmlFor={`ww-${g.id}`}>{t("What for")}</label><input id={`ww-${g.id}`} value={why} onChange={e => setWhy(e.target.value)} required minLength={3} maxLength={120} />
        <button className="small ghost">{t("Take out")}</button></form>}
    </div>
    {g.canWithdraw && <button className="link" onClick={() => act('POST', `/api/goals/${g.id}/status`, { status: g.status === 'closed' ? 'active' : 'closed' }, g.status === 'closed' ? t("Goal reopened") : t("Goal closed"))}>{g.status === 'closed' ? t("Reopen goal") : t("Close goal")}</button>}
  </div>;
}

// ================= loans =================
function Loans(p: P) {
  const { s, ctx } = p;
  const list = s.debts.filter(d => ownerIs(d.owner, ctx, s.me.id));
  const canAdd = ctx === 'me' || ['admin', 'coadmin'].includes(roleIn(s, ctx) || '');
  const [adding, setAdding] = useState(false), [open, setOpen] = useState<string | null>(null);
  const totals = (dir: 'borrowed' | 'lent') => { const sum: Partial<Record<R.Currency, number>> = {}; for (const d of list) if (d.direction === dir) sum[d.currency] = (sum[d.currency] || 0) + d.stats.outstanding; return Object.entries(sum) as [R.Currency, number][]; };
  const group = (dir: 'borrowed' | 'lent') => list.filter(d => d.direction === dir).map(d => { const st = d.stats;
    return <div key={d.id} className="plan-item">
      <button className="head" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? null : d.id)}>
        <span><span className="t">{d.counterparty}</span>{st.status === 'paid' && <span className="chip green">{t("Paid")}</span>}{st.status === 'overdue' && <span className="chip red">{t("Overdue")}</span>}
          <span className="s">{d.purpose ? `${d.purpose} · ` : ''}{t('{0} from {1}', [R.fmt(d.principal, d.currency), dayY(d.start)])}{d.rate !== undefined ? t(" · {0}% a year", [d.rate]) : ''}{d.due ? t(" · due {0}", [dayY(d.due)]) : ''}</span></span>
        <span className="r"><b>{R.fmt(st.outstanding, d.currency)}</b><span className="s">{dir === 'borrowed' ? t("still to pay") : t("still owed")}</span></span>
      </button>
      <Bar pct={st.pct} tone="green" />
      <div className="nums"><span>{t("Paid")} <b>{R.fmt(st.paid, d.currency)}</b></span>{st.charges > 0 && <span>{t("Interest and fees")} <b>{R.fmt(st.charges, d.currency)}</b></span>}
        {st.paymentsLeft && <span>{st.paymentsLeft > 1 ? t('{0} payments of {1} left, last in {2}', [st.paymentsLeft, R.fmt(d.installment!, d.currency), monthName(st.payoff!.slice(0, 7))]) : t('1 payment of {0} left, in {1}', [R.fmt(d.installment!, d.currency), monthName(st.payoff!.slice(0, 7))])}</span>}</div>
      {st.lateForDue && <p className="warnline over">{t('At {0} a month, this will be finished after the due date.', [R.fmt(d.installment!, d.currency)])}</p>}
      {open === d.id && <DebtDetail {...p} d={d} />}
    </div>; });
  return <div className="grid"><section className="card wide">
    <div className="between"><h2>{t("Loans")}</h2>{canAdd && !adding && <button className="small" onClick={() => setAdding(true)}>{t("Record a loan")}</button>}</div>
    {adding && <NewDebt {...p} close={() => setAdding(false)} />}
    {list.length === 0 && !adding && <p className="muted">{t("Keep track of money borrowed from a bank, SACCO or person, and money lent to others, with what is still owed.")}</p>}
    {list.some(d => d.direction === 'borrowed') && <><h3>{ctx === 'me' ? t("I owe") : t("The family owes")} {totals('borrowed').map(([c, v]) => R.fmt(v, c)).join(' · ')}</h3>{group('borrowed')}</>}
    {list.some(d => d.direction === 'lent') && <><h3>{ctx === 'me' ? t('Owed to me') : t('Owed to the family')} {totals('lent').map(([c, v]) => R.fmt(v, c)).join(' · ')}</h3>{group('lent')}</>}
    <p className="muted small-t">{t('Borrowed money is not income and repayments are not spending: they move money between an account and the loan.')} {ctx === 'me' ? t('Only you see these records; the other side of the loan does not.') : t('Only the family\'s adults see these records; the other side of the loan does not.')}</p>
  </section></div>;
}
function NewDebt(p: P & { close: () => void }) {
  const { s, ctx, act } = p;
  const owner: R.Owner = ctx === 'me' ? { kind: 'person', id: s.me.id } : { kind: 'family', id: ctx };
  const [f, setF] = useState({ direction: 'borrowed', counterparty: '', purpose: '', principal: '', currency: 'RWF', rate: '', start: s.today, due: '', installment: '', collateral: '', accountId: '', docId: '' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const c = f.currency as R.Currency, accts = postable(s, c, owner);
  const docs = s.docs.filter(d => ctx === 'me' ? d.owner.kind === 'person' && d.owner.id === s.me.id : d.owner.id === ctx);
  return <form className="stackform consent" onSubmit={async e => { e.preventDefault();
    if (await act('POST', '/api/debts', { ...f, owner: ctx, principal: major(f.principal, c), installment: f.installment ? major(f.installment, c) : undefined, rate: f.rate === '' ? undefined : Number(f.rate), due: f.due || undefined, accountId: f.accountId || undefined, docId: f.docId || undefined }, t("Loan recorded"))) p.close(); }}>
    <b>{t("Record a loan")}</b>
    <fieldset className="radios"><legend className="sr">{t("Direction")}</legend>
      <label><input type="radio" name="ddir" checked={f.direction === 'borrowed'} onChange={() => setF({ ...f, direction: 'borrowed' })} /> {ctx === 'me' ? t('I borrowed money') : t('The family borrowed money')}</label>
      <label><input type="radio" name="ddir" checked={f.direction === 'lent'} onChange={() => setF({ ...f, direction: 'lent' })} /> {ctx === 'me' ? t('I lent money') : t('The family lent money')}</label></fieldset>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="dcp">{f.direction === 'borrowed' ? t("Lender") : t("Borrower")}</label><input id="dcp" value={f.counterparty} onChange={set('counterparty')} required maxLength={80} placeholder={f.direction === 'borrowed' ? t("Bank, SACCO, person") : t("Name")} /></span>
      <span><label className="lbl" htmlFor="dpu">{t("Purpose (optional)")}</label><input id="dpu" value={f.purpose} onChange={set('purpose')} maxLength={120} /></span>
    </div>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="dpr">{t("Amount")}</label><input id="dpr" type="number" min="1" step="any" value={f.principal} onChange={set('principal')} required /></span>
      <span><label className="lbl" htmlFor="dcu">{t("Currency")}</label><select id="dcu" value={f.currency} onChange={e => setF({ ...f, currency: e.target.value, accountId: '' })}>{R.CURRENCIES.map(x => <option key={x} value={x}>{t(x)}</option>)}</select></span>
      <span><label className="lbl" htmlFor="drt">{t("Interest, % a year (optional)")}</label><input id="drt" type="number" min="0" max="200" step="any" value={f.rate} onChange={set('rate')} /></span>
    </div>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="dst">{t("Date")}</label><input id="dst" type="date" max={s.today} value={f.start} onChange={set('start')} required /></span>
      <span><label className="lbl" htmlFor="ddu">{t("Due date (optional)")}</label><input id="ddu" type="date" min={f.start} value={f.due} onChange={set('due')} /></span>
      <span><label className="lbl" htmlFor="din">{t("Monthly repayment (optional)")}</label><input id="din" type="number" min="1" step="any" value={f.installment} onChange={set('installment')} /></span>
    </div>
    <label className="lbl" htmlFor="dac">{f.direction === 'borrowed' ? t("The money came into") : t("The money went out of")}</label>
    <select id="dac" value={f.accountId} onChange={set('accountId')}><option value="">{t("Not an account here, or recorded already")}</option>{accts.map(a => <option key={a.id} value={a.id}>{acctName(s, a)}</option>)}</select>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="dco">{t("Collateral (optional)")}</label><input id="dco" value={f.collateral} onChange={set('collateral')} maxLength={120} placeholder={t("Land title, car logbook…")} /></span>
      {docs.length > 0 && <span><label className="lbl" htmlFor="ddoc">{t("Agreement document (optional)")}</label><select id="ddoc" value={f.docId} onChange={set('docId')}><option value="">{t("None")}</option>{docs.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}</select></span>}
    </div>
    <div className="inline nomargin"><button className="small">{t("Save loan")}</button><button type="button" className="small ghost" onClick={p.close}>{t("Cancel")}</button></div>
  </form>;
}
function DebtDetail(p: P & { d: D }) {
  const { s, d, act } = p;
  const [amt, setAmt] = useState(d.installment ? String(Math.min(d.installment, d.stats.outstanding) / 10 ** R.MINOR[d.currency]) : ''), [acc, setAcc] = useState(''), [date, setDate] = useState(s.today);
  const [camt, setCamt] = useState(''), [cnote, setCnote] = useState('');
  const accts = postable(s, d.currency, d.owner);
  const doc = d.docId ? s.docs.find(x => x.id === d.docId) : undefined;
  return <div className="detail">
    {(d.collateral || doc) && <dl className="dl">{d.collateral && <><dt>{t("Collateral")}</dt><dd>{d.collateral}</dd></>}{doc && <><dt>{t("Agreement")}</dt><dd>{doc.versions[0] ? <a href={`/api/files/${doc.versions[0].id}?inline=1`} target="_blank" rel="noopener">{doc.title}</a> : doc.title}</dd></>}</dl>}
    <h3>{t("History")}</h3>
    <div className="row"><div className="grow"><div className="t">{d.direction === 'borrowed' ? t("Borrowed") : t("Lent")}</div><div className="s">{dayY(d.start)}</div></div><b>{R.fmt(d.principal, d.currency)}</b></div>
    {d.moves.map(m => <div key={m.id} className="row"><div className="grow"><div className="t">{m.kind === 'payment' ? t("Repayment") : (m.note ? t('Interest or fee: {0}', [m.note]) : t('Interest or fee'))}</div><div className="s">{dayY(m.date)} · {nameOf(s, m.by)}{m.entryId ? t(" · in the ledger") : ''}</div></div><b className={m.kind === 'payment' ? 'pos' : ''}>{m.kind === 'payment' ? '−' : '+'}{R.fmt(m.amount, d.currency)}</b></div>)}
    {d.canEdit && d.stats.outstanding > 0 && <div className="grid2">
      <form className="stackform consent" onSubmit={async e => { e.preventDefault(); if (await act('POST', `/api/debts/${d.id}/payments`, { amount: major(amt, d.currency), date, accountId: acc || undefined }, t("Repayment recorded"))) setAmt(''); }}>
        <b>{d.direction === 'borrowed' ? t("Record a repayment") : t("Record money paid back")}</b>
        <label className="lbl" htmlFor={`pa-${d.id}`}>{t("Amount ({0})", [d.currency])}</label><input id={`pa-${d.id}`} type="number" min="1" step="any" value={amt} onChange={e => setAmt(e.target.value)} required />
        <label className="lbl" htmlFor={`pc-${d.id}`}>{d.direction === 'borrowed' ? t("Paid from") : t("Received into")}</label>
        <select id={`pc-${d.id}`} value={acc} onChange={e => setAcc(e.target.value)}><option value="">{t("Not an account here")}</option>{accts.map(a => <option key={a.id} value={a.id}>{acctName(s, a)}</option>)}</select>
        <label className="lbl" htmlFor={`pd-${d.id}`}>{t("Date")}</label><input id={`pd-${d.id}`} type="date" max={s.today} value={date} onChange={e => setDate(e.target.value)} />
        <button className="small">{t("Save")}</button></form>
      <form className="stackform consent" onSubmit={async e => { e.preventDefault(); if (await act('POST', `/api/debts/${d.id}/charges`, { amount: major(camt, d.currency), date: s.today, note: cnote }, t("Added to the loan"))) { setCamt(''); setCnote(''); } }}>
        <b>{t("Add interest or a fee")}</b>
        <label className="lbl" htmlFor={`ca-${d.id}`}>{t("Amount ({0})", [d.currency])}</label><input id={`ca-${d.id}`} type="number" min="1" step="any" value={camt} onChange={e => setCamt(e.target.value)} required />
        <label className="lbl" htmlFor={`cn-${d.id}`}>{t("What it is")}</label><input id={`cn-${d.id}`} value={cnote} onChange={e => setCnote(e.target.value)} required minLength={3} maxLength={120} placeholder={t("Interest for March, late fee…")} />
        <button className="small ghost">{t("Add")}</button><p className="muted small-t">{t("This raises what is owed. It does not move money.")}</p></form>
    </div>}
  </div>;
}

// ================= income sources (personal) =================
function Income(p: P) {
  const { s } = p;
  const [adding, setAdding] = useState(false), [open, setOpen] = useState<string | null>(null);
  const per: Partial<Record<R.Currency, { expected: number; got: number }>> = {};
  for (const i of s.income) { const x = (per[i.currency] ||= { expected: 0, got: 0 }); x.expected += i.perMonth; x.got += i.thisMonth; }
  return <div className="grid">
    <section className="card hero"><span className="label">{t("Expected each month")}</span>
      {Object.keys(per).length === 0 && <p className="muted">{t("No income sources yet.")}</p>}
      {(Object.entries(per) as [R.Currency, { expected: number; got: number }][]).map(([c, v]) => <div key={c}><div className="big">{R.fmt(v.expected, c)}</div><p className="muted small-t">{t('Received this month: {0}', [R.fmt(v.got, c)])}</p></div>)}
      <p className="muted small-t">{t("Expected income is for planning. Only money you mark as received changes a balance.")}</p>
      {!adding && <button className="small" onClick={() => setAdding(true)}>{t("Add income source")}</button>}</section>
    {adding && <section className="card wide"><NewIncome {...p} close={() => setAdding(false)} /></section>}
    <section className="card wide"><h2>{t("Income sources")}</h2>
      {s.income.length === 0 && <p className="muted">{t("List your salary, business, farm, rent and other income, and mark each payment when it arrives.")}</p>}
      {s.income.map(i => <div key={i.id} className="plan-item">
        <button className="head" aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? null : i.id)}>
          <span><span className="t">{i.name}</span>{!i.active && <span className="chip grey">{t("Stopped")}</span>}{i.verification === 'verified' && <span className="chip green">{t("Verified")}</span>}{i.verification === 'documented' && <span className="chip blue">{t("Has proof")}</span>}
            <span className="s">{t(i.type)}{i.payer ? t(" · from {0}", [i.payer]) : ''} · {pretty(i.frequency)}{i.variable ? t(", amount varies") : ''} · {t('{0} reliability', [pretty(i.reliability)])}{i.nextDate && i.active ? t(" · next {0}", [dayY(i.nextDate)]) : ''}</span></span>
          <span className="r"><b>{R.fmt(i.amount, i.currency)}</b><span className="s">{i.thisMonth ? t("{0} this month", [R.fmt(i.thisMonth, i.currency)]) : t("not yet this month")}</span></span>
        </button>
        {open === i.id && <IncomeDetail {...p} i={i} />}
      </div>)}
    </section>
  </div>;
}
function NewIncome(p: P & { close: () => void }) {
  const { s, act } = p;
  const [f, setF] = useState({ name: '', type: 'Salary', payer: '', amount: '', currency: 'RWF', frequency: 'monthly', nextDate: '', variable: false, reliability: 'high', verification: 'unverified' });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return <form className="stackform" onSubmit={async e => { e.preventDefault();
    if (await act('POST', '/api/income', { ...f, amount: major(f.amount, f.currency as R.Currency), nextDate: f.nextDate || undefined }, t("Income source added"))) p.close(); }}>
    <b>{t("Add an income source")}</b>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="in">{t("Name")}</label><input id="in" value={f.name} onChange={set('name')} required maxLength={80} placeholder={t("Salary, shop, farm, rent from…")} /></span>
      <span><label className="lbl" htmlFor="it">{t("Kind")}</label><select id="it" value={f.type} onChange={set('type')}>{R.INCOME_CATS.map(c => <option key={c} value={c}>{t(c)}</option>)}</select></span>
      <span><label className="lbl" htmlFor="ip">{t("Paid by (optional)")}</label><input id="ip" value={f.payer} onChange={set('payer')} maxLength={80} /></span>
    </div>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="ia">{t("Usual amount")}</label><input id="ia" type="number" min="1" step="any" value={f.amount} onChange={set('amount')} required /></span>
      <span><label className="lbl" htmlFor="ic">{t("Currency")}</label><select id="ic" value={f.currency} onChange={set('currency')}>{R.CURRENCIES.map(c => <option key={c} value={c}>{t(c)}</option>)}</select></span>
      <span><label className="lbl" htmlFor="if">{t("How often")}</label><select id="if" value={f.frequency} onChange={set('frequency')}>{PL.INCOME_FREQUENCIES.map(x => <option key={x} value={x}>{x === 'once' ? t("Once") : pretty(x)}</option>)}</select></span>
      <span><label className="lbl" htmlFor="id">{t("Next expected (optional)")}</label><input id="id" type="date" value={f.nextDate} onChange={set('nextDate')} /></span>
    </div>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="ir">{t("Reliability")}</label><select id="ir" value={f.reliability} onChange={set('reliability')}>{PL.RELIABILITY.map(x => <option key={x} value={x}>{pretty(x)}</option>)}</select></span>
      <span><label className="lbl" htmlFor="iv">{t("Proof")}</label><select id="iv" value={f.verification} onChange={set('verification')}><option value="unverified">{t("None yet")}</option><option value="documented">{t("I have a document (contract, payslip)")}</option><option value="verified">{t("Checked against bank statements")}</option></select></span>
    </div>
    <label className="check-l"><input type="checkbox" checked={f.variable} onChange={e => setF({ ...f, variable: e.target.checked })} /> {t("The amount changes from payment to payment")}</label>
    <div className="inline nomargin"><button className="small">{t("Add source")}</button><button type="button" className="small ghost" onClick={p.close}>{t("Cancel")}</button></div>
  </form>;
}
function IncomeDetail(p: P & { i: I }) {
  const { s, i, act } = p;
  const accts = postable(s, i.currency, { kind: 'person', id: s.me.id });
  const [amt, setAmt] = useState(String(i.amount / 10 ** R.MINOR[i.currency])), [acc, setAcc] = useState(accts[0]?.id || ''), [date, setDate] = useState(s.today);
  return <div className="detail">
    {i.active && (accts.length ? <form className="inline nomargin consent" onSubmit={async e => { e.preventDefault(); await act('POST', `/api/income/${i.id}/receive`, { amount: major(amt, i.currency), date, accountId: acc }, t("Received: {0}", [i.name])); }}>
      <span><label className="lbl" htmlFor={`ra-${i.id}`}>{t("Amount received")}</label><input id={`ra-${i.id}`} type="number" min="1" step="any" value={amt} onChange={e => setAmt(e.target.value)} required /></span>
      <span><label className="lbl" htmlFor={`rc-${i.id}`}>{t("Into")}</label><select id={`rc-${i.id}`} value={acc} onChange={e => setAcc(e.target.value)}>{accts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></span>
      <span><label className="lbl" htmlFor={`rd-${i.id}`}>{t("Date")}</label><input id={`rd-${i.id}`} type="date" max={s.today} value={date} onChange={e => setDate(e.target.value)} /></span>
      <button className="small">{t("Mark received")}</button></form> : <p className="muted">{t('Add a personal account in {0} under Money to record payments.', [i.currency])}</p>)}
    <h3>{t("Payments received")}</h3>
    {i.receipts.length === 0 && <p className="muted">{t("None recorded yet.")}</p>}
    {i.receipts.slice(0, 12).map(r => <div key={r.id} className="row"><div className="grow"><div className="t">{dayY(r.date)}</div></div><b className="pos">{R.fmt(r.amount, i.currency)}</b></div>)}
    <div className="inline nomargin">
      <label className="sr" htmlFor={`iv-${i.id}`}>{t("Proof")}</label><select id={`iv-${i.id}`} value={i.verification} onChange={e => act('PATCH', `/api/income/${i.id}`, { verification: e.target.value }, t("Saved"))}><option value="unverified">{t("No proof yet")}</option><option value="documented">{t("Has a document")}</option><option value="verified">{t("Checked against statements")}</option></select>
      <button className="small ghost" onClick={() => act('PATCH', `/api/income/${i.id}`, { active: !i.active }, i.active ? t("Marked as stopped") : t("Marked as active"))}>{i.active ? t("It has stopped") : t("It has started again")}</button>
    </div>
  </div>;
}