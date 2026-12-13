import React, { useEffect, useState } from 'react';
import * as R from '../shared/rules';
import * as X from '../shared/records';
import { api, ApiError, State } from './api';
import { t, tx, fmtDate, fmtTime, fmtDateTime, Lang, LANGS, getLang, setLang, savedLang } from './i18n';
import { day, nameOf, roleIn, Icon, I, Row, Banner, Bar, Err, View, Ctx, Act, P, Logo } from './ui';
import { Assets, Library, Chat, More } from './Records';
import { Plan } from './Plan';
import { readRoute, routeUrl } from './route';
import * as PL from '../shared/plan';


export function App() {
  const [s, setS] = useState<State | null>(null);
  const [phase, setPhase] = useState<'loading' | 'signed-out' | 'in'>('loading');
  // the screen, its tab and the family come from the address, and the address follows them
  const [start] = useState(readRoute);
  const [view, setView] = useState<View>(start.view);
  const [sub, setSub] = useState(start.sub);
  const [ctx, setCtx] = useState<Ctx>(start.family || 'me');
  const go = (v: View, tab = '') => { setView(v); setSub(tab); };
  useEffect(() => {
    if (phase !== 'in') return;
    const url = routeUrl({ view, sub, family: ctx === 'me' ? '' : ctx });
    if (url !== location.pathname + location.search) history.pushState(null, '', url);
    const label: Record<View, string> = { home: t('Home'), money: t('Money'), plan: t('Plan'), chat: t('Messages'), assets: t('Assets'), library: t('Documents'), family: t('Family'), ledger: t('Ledger & audit'), profile: t('My profile'), more: t('More') };
    document.title = view === 'home' ? 'Life & Family' : `${label[view]} · Life & Family`;
  }, [view, sub, ctx, phase]);
  useEffect(() => { const back = () => { const r = readRoute(); setView(r.view); setSub(r.sub); setCtx(r.family || 'me'); }; addEventListener('popstate', back); return () => removeEventListener('popstate', back); }, []);
  const [quick, setQuick] = useState(false);
  const [toast, setToast] = useState('');
  const [offline, setOffline] = useState(false);
  const [unread, setUnread] = useState(0);
  // language: the person's saved choice once signed in, else this device's last choice or the browser's language
  const [, setLangTick] = useState(() => { setLang(savedLang()); return 0; });
  const changeLang = (l: Lang) => { setLang(l); setLangTick(n => n + 1); };
  if (s && s.me.lang && s.me.lang !== getLang()) setLang(s.me.lang);
  // a reset link (#reset=…) opens the "choose a new password" form, even on a device where someone is signed in
  const [resetToken] = useState(() => { const m = /^#reset=([A-Za-z0-9_-]+)$/.exec(location.hash); if (m) history.replaceState(null, '', location.pathname); return m ? m[1] : ''; });
  useEffect(() => { const h = () => { if (/^#reset=/.test(location.hash)) location.reload(); }; addEventListener('hashchange', h); return () => removeEventListener('hashchange', h); }, []);
  useEffect(() => { if (resetToken) { setPhase('signed-out'); return; } api('GET', '/api/state').then(x => { setS(x); setPhase('in'); }, e => { if ((e as ApiError).status === 0) setOffline(true); setPhase('signed-out'); }); }, []);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 4000); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => { const on = () => setOffline(false), off = () => setOffline(true); addEventListener('online', on); addEventListener('offline', off); return () => { removeEventListener('online', on); removeEventListener('offline', off); }; }, []);
  useEffect(() => { if (s) setUnread(s.unread); }, [s]);
  // fresh data each time a screen opens, so changes made by others on their phones show up
  useEffect(() => { if (phase === 'in') api('GET', '/api/state').then(setS, () => undefined); }, [view, phase]);
  // new-message count for the Chat button, checked every 30 seconds while the page is open
  useEffect(() => { if (phase !== 'in') return; const timer = setInterval(() => { if (document.visibilityState === 'visible') api<{ unread: number }[]>('GET', '/api/conversations').then(c => setUnread(c.reduce((n, x) => n + x.unread, 0)), () => undefined); }, 30000); return () => clearInterval(timer); }, [phase]);
  useEffect(() => { if (s && ctx !== 'me' && !s.families.some(f => f.id === ctx)) setCtx('me'); }, [s, ctx]);

  const act: Act = async (method, path, body, ok) => {
    try { const r = await api(method, path, body); if (r && (r as State).me) setS(r as State); if (ok) setToast(ok); return true; }
    catch (e) { const err = e as ApiError; if (err.status === 401) { setS(null); setPhase('signed-out'); } setToast(tx(err.message)); return false; }
  };
  if (phase === 'loading') return <p className="empty">{t("Loading…")}</p>;
  if (phase === 'signed-out' || !s) return <Auth onIn={x => { const r = readRoute(); setS(x); setPhase('in'); setView(r.view); setSub(r.sub); setCtx(r.family || 'me'); }} offline={offline} changeLang={changeLang} resetToken={resetToken} />;
  if (s.families.length === 0 && view !== 'profile') return <Shell s={s} view={view} setView={v => go(v)} act={act} setPhase={setPhase} openQuick={() => setQuick(true)} toast={toast} offline={offline} unread={unread}><Onboarding s={s} act={act} put={setS} say={setToast} /></Shell>;
  const p: P = { s, ctx, setCtx, act, go, sub, setSub, openQuick: () => setQuick(true), put: setS, say: setToast };
  return <Shell s={s} view={view} setView={v => go(v)} act={act} setPhase={setPhase} openQuick={() => setQuick(true)} toast={toast} offline={offline} unread={unread}>
    {['home', 'money', 'plan', 'family', 'assets', 'library'].includes(view) && <ContextBar {...p} />}
    {view === 'home' && <Home {...p} />}
    {view === 'money' && <Money {...p} />}
    {view === 'family' && <FamilyView {...p} />}
    {view === 'ledger' && <Ledger {...p} />}
    {view === 'plan' && <Plan {...p} />}
    {view === 'assets' && <Assets {...p} />}
    {view === 'library' && <Library {...p} />}
    {view === 'chat' && <Chat {...p} setUnread={setUnread} />}
    {view === 'more' && <More {...p} />}
    {view === 'profile' && <Profile s={s} act={act} signOut={async () => { await act('POST', '/api/auth/logout'); setS(null); setPhase('signed-out'); }} />}
    {quick && <QuickAdd {...p} close={() => setQuick(false)} />}
  </Shell>;
}

function Shell({ s, view, setView, children, openQuick, toast, offline, unread }: { s: State; view: View; setView: (v: View) => void; act: Act; setPhase: (p: 'signed-out') => void; openQuick: () => void; toast: string; offline: boolean; unread: number; children: React.ReactNode }) {
  const nav: [View, string, string][] = [['home', t('Home'), I.home], ['money', t('Money'), I.money], ['plan', t('Plan'), I.plan], ['chat', t('Messages'), I.chat], ['assets', t('Assets'), I.asset], ['library', t('Documents'), I.doc], ['family', t('Family'), I.family], ['ledger', t('Ledger & audit'), I.ledger]];
  const badge = (k: View) => k === 'chat' && unread > 0 ? <span className="badge" aria-label={t("{0} unread", [unread])}>{unread > 99 ? '99+' : unread}</span> : null;
  const inMore = ['more', 'plan', 'family', 'assets', 'library', 'ledger', 'profile'].includes(view);
  return <div className="shell">
    {offline && <div className="offline" role="status">{t("You are offline. Changes will not save until you reconnect.")}</div>}
    <header className="top">
      <div className="brand"><Logo /><span>{t("Life & Family")}</span></div>
      <button className="userbox link" onClick={() => setView('profile')}><span className="av sm">{s.me.name[0]}</span>{s.me.name}</button>
    </header>
    <div className="body">
      <nav className="side" aria-label={t("Main")}>
        {nav.map(([k, l, d]) => <button key={k} className={view === k ? 'on' : ''} aria-current={view === k ? 'page' : undefined} onClick={() => setView(k)}><Icon d={d} />{l}{badge(k)}</button>)}
        {s.accounts.some(a => a.canPost) && <button className="record" onClick={openQuick}><Icon d={I.plus} />{t("Record")}</button>}
      </nav>
      <main>{children}</main>
    </div>
    <nav className="tabs" aria-label={t("Main")}>
      {nav.slice(0, 2).map(([k, l, d]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}><Icon d={d} />{l}</button>)}
      {s.accounts.some(a => a.canPost) && <button className="fab" aria-label={t("Record")} onClick={openQuick}><Icon d={I.plus} size={26} /></button>}
      <button className={view === 'chat' ? 'on' : ''} onClick={() => setView('chat')}><span className="ib"><Icon d={I.chat} />{badge('chat')}</span>{t("Chat")}</button>
      <button className={inMore ? 'on' : ''} onClick={() => setView('more')}><Icon d={I.more} />{t("More")}</button>
    </nav>
    {toast && <div className="toast" role="status">{toast}</div>}
  </div>;
}

// ---------- sign in and create account ----------
function LangPick({ value, onPick }: { value: Lang; onPick: (l: Lang) => void }) {
  return <div className="seg langs" role="radiogroup" aria-label="Language / Ururimi / Langue">{LANGS.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={value === k} className={value === k ? 'on' : ''} lang={k} onClick={() => onPick(k)}>{l}</button>)}</div>;
}
function Auth({ onIn, offline, changeLang, resetToken }: { onIn: (s: State) => void; offline: boolean; changeLang: (l: Lang) => void; resetToken: string }) {
  type Mode = 'in' | 'up' | 'forgot' | 'sent' | 'reset';
  const [mode, setMode] = useState<Mode>(resetToken ? 'reset' : 'in');
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(''), [pw2, setPw2] = useState('');
  const go = (m: Mode) => { setMode(m); setErr(''); setPw(''); setPw2(''); };
  const run = async (fn: () => Promise<void>) => { setBusy(true); setErr(''); try { await fn(); } catch (x) { setErr(tx((x as Error).message)); } finally { setBusy(false); } };
  const submit = (e: React.FormEvent) => { e.preventDefault(); run(async () => onIn(await api('POST', mode === 'in' ? '/api/auth/login' : '/api/auth/signup', mode === 'in' ? { email, password: pw } : { name, email, password: pw, lang: getLang() }))); };
  const ask = (e: React.FormEvent) => { e.preventDefault(); run(async () => { await api('POST', '/api/auth/forgot', { email }); setMode('sent'); }); };
  const reset = (e: React.FormEvent) => { e.preventDefault(); if (pw !== pw2) return setErr(t('The two passwords are not the same.')); run(async () => onIn(await api('POST', '/api/auth/reset', { token: resetToken || code, password: pw }))); };
  const head = mode === 'in' ? t("Sign in") : mode === 'up' ? t("Create your account") : mode === 'reset' ? t('Choose a new password') : t('Forgot your password?');
  return <div className="auth"><section className="card">
    <LangPick value={getLang()} onPick={changeLang} />
    <Logo size={56} />
    <h1>{head}</h1>
    {offline && <p className="err">{t("You are offline.")}</p>}
    {(mode === 'in' || mode === 'up') && <>
      <p className="muted">{t("Your own records stay private. You choose what to share with each family.")}</p>
      <div className="tabs2" role="tablist"><button role="tab" aria-selected={mode === 'in'} className={mode === 'in' ? 'on' : ''} onClick={() => go('in')}>{t("Sign in")}</button><button role="tab" aria-selected={mode === 'up'} className={mode === 'up' ? 'on' : ''} onClick={() => go('up')}>{t("Create account")}</button></div>
      <form className="stackform" onSubmit={submit}>
        {mode === 'up' && <><label className="lbl" htmlFor="nm">{t("Your name")}</label><input id="nm" autoComplete="name" value={name} onChange={e => setName(e.target.value)} required /></>}
        <label className="lbl" htmlFor="em">{t("Email")}</label><input id="em" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required />
        <label className="lbl" htmlFor="pw">{t("Password")}</label><input id="pw" type="password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} minLength={mode === 'up' ? 10 : undefined} value={pw} onChange={e => setPw(e.target.value)} required />
        {mode === 'up' && <p className="muted small-t">{t("At least 10 characters. A short sentence is easy to remember and hard to guess.")}</p>}
        <Err e={err} />
        <button className="primary" disabled={busy}>{busy ? t("Please wait…") : mode === 'in' ? t("Sign in") : t("Create account")}</button>
      </form>
      {mode === 'in' && <button className="link" onClick={() => go('forgot')}>{t('Forgot your password?')}</button>}
    </>}
    {mode === 'forgot' && <form className="stackform" onSubmit={ask}>
      <p className="muted">{t('Enter the email you use for Life & Family. We will send you a link to choose a new password.')}</p>
      <label className="lbl" htmlFor="fem">{t("Email")}</label><input id="fem" type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} required />
      <Err e={err} />
      <button className="primary" disabled={busy}>{busy ? t("Please wait…") : t('Send me a link')}</button>
      <button type="button" className="link" onClick={() => go('reset')}>{t('I have a reset code')}</button>
      <button type="button" className="link" onClick={() => go('in')}>{t('Back to sign in')}</button>
    </form>}
    {mode === 'sent' && <div className="stackform">
      <p>{t('If an account uses {0}, we have sent it a link. It works once, for 30 minutes. Check your spam folder too.', [email])}</p>
      <p className="muted small-t">{t('No email? Ask whoever runs this Life & Family server for a reset code.')}</p>
      <button className="link" onClick={() => go('reset')}>{t('I have a reset code')}</button>
      <button className="link" onClick={() => go('in')}>{t('Back to sign in')}</button>
    </div>}
    {mode === 'reset' && <form className="stackform" onSubmit={reset}>
      {resetToken ? <p className="muted">{t('Choose a new password for your account. You will be signed out on every other device.')}</p>
        : <><p className="muted">{t('Type the code you were given, then choose a new password. You will be signed out on every other device.')}</p>
          <label className="lbl" htmlFor="rc">{t('Reset code')}</label><input id="rc" value={code} onChange={e => setCode(e.target.value)} autoComplete="one-time-code" autoCapitalize="characters" placeholder="ABCDE-FGHJK" required /></>}
      <label className="lbl" htmlFor="np">{t("New password")}</label><input id="np" type="password" autoComplete="new-password" minLength={10} value={pw} onChange={e => setPw(e.target.value)} required />
      <label className="lbl" htmlFor="np2">{t('New password, again')}</label><input id="np2" type="password" autoComplete="new-password" minLength={10} value={pw2} onChange={e => setPw2(e.target.value)} required />
      <p className="muted small-t">{t("At least 10 characters. A short sentence is easy to remember and hard to guess.")}</p>
      <Err e={err} />
      <button className="primary" disabled={busy}>{busy ? t("Please wait…") : t('Save new password')}</button>
      <button type="button" className="link" onClick={() => go('in')}>{t('Back to sign in')}</button>
    </form>}
  </section></div>;
}

// ---------- first steps ----------
function Onboarding({ s, act, put, say }: { s: State; act: Act; put: (s: State) => void; say: (m: string) => void }) {
  return <>
    <h1>{t('Welcome, {0}', [s.me.name.split(' ')[0]])}</h1>
    <p className="muted">{t("Start a family space, or join one with an invite code from a family member. You can belong to several families later.")}</p>
    <div className="grid"><JoinOrCreate s={s} act={act} put={put} say={say} /></div>
  </>;
}
function JoinOrCreate({ s, act, put, say }: { s: State; act: Act; put: (s: State) => void; say: (m: string) => void }) {
  const [name, setName] = useState(t('{0} family', [s.me.name.split(' ').pop()])); const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  // the button waits while saving, and a second family with the same name needs a yes: both stop accidental duplicates
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy) return; setBusy(true); setErr('');
    const send = (confirm: boolean) => api<State>('POST', '/api/families', { name, confirm });
    try { put(await send(false)); say(t("Family created. You are its administrator.")); }
    catch (x) {
      const er = x as ApiError;
      if (er.status === 409 && window.confirm(tx(er.message))) { try { put(await send(true)); say(t("Family created. You are its administrator.")); } catch (y) { setErr(tx((y as Error).message)); } }
      else if (er.status !== 409) setErr(tx(er.message));
    } finally { setBusy(false); }
  };
  return <>
      <section className="card"><h2>{t("Start a family")}</h2><form className="stackform" onSubmit={create}>
        <label className="lbl" htmlFor="fn">{t("Family name")}</label><input id="fn" value={name} onChange={e => setName(e.target.value)} required />
        <Err e={err} /><button className="small" disabled={busy}>{busy ? t("Please wait…") : t("Create family")}</button></form></section>
      <section className="card"><h2>{t("Join with a code")}</h2><form className="stackform" onSubmit={e => { e.preventDefault(); act('POST', '/api/invites/accept', { code }, t("You joined the family.")); }}>
        <label className="lbl" htmlFor="jc">{t("Invite code")}</label><input id="jc" value={code} autoCapitalize="characters" onChange={e => setCode(e.target.value.toUpperCase())} placeholder={t("8 letters and numbers")} required />
        <button className="small">{t("Join family")}</button></form></section>
  </>;
}

function ContextBar({ s, ctx, setCtx }: P) {
  return <div className="ctx" role="group" aria-label={t("Show records for")}>
    <button className={ctx === 'me' ? 'on' : ''} aria-pressed={ctx === 'me'} onClick={() => setCtx('me')}>{t("Me")}</button>
    {s.families.map(f => <button key={f.id} className={ctx === f.id ? 'on' : ''} aria-pressed={ctx === f.id} onClick={() => setCtx(f.id)}>{f.name}<small>{t(R.ROLE_LABEL[roleIn(s, f.id)!])}</small></button>)}
  </div>;
}
const scope = (s: State, ctx: Ctx) => s.accounts.filter(a => ctx === 'me' ? a.owner.kind === 'person' && a.owner.id === s.me.id : a.owner.kind === 'family' && a.owner.id === ctx);
const totals = (accts: State['accounts']) => { const sum: Partial<Record<R.Currency, number>> = {}; for (const a of accts) sum[a.currency] = (sum[a.currency] || 0) + a.balance; return Object.entries(sum) as [R.Currency, number][]; };
const Trust = ({ a }: { a: R.Account }) => a.trust === 'recorded' ? <span className="chip grey">{t("Recorded, not verified")}</span> : <span className="chip green"><Icon d={I.check} size={12} />{a.trustNote || t("Verified")}</span>;

// ---------- home ----------
function Home(p: P) {
  const { s, ctx } = p; const accts = scope(s, ctx), tot = totals(accts);
  const tasks = s.tasks.filter(x => !x.done && (ctx === 'me' ? x.assigneeId === s.me.id : x.familyId === ctx)).sort((a, b) => a.due.localeCompare(b.due));
  const events = s.events.filter(e => e.date >= s.today && (ctx === 'me' || e.owner.id === ctx)).slice(0, 6);
  const fam = s.families.find(f => f.id === ctx);
  const alerts = s.budgets.filter(b => b.status === 'active' && b.state !== 'ok' && (ctx === 'me' ? b.owner.kind === 'person' : b.owner.id === ctx));
  const renew = s.docs.filter(d => (ctx === 'me' ? d.owner.kind === 'person' : d.owner.id === ctx) && X.expiryState(d, s.today)?.state !== 'ok' && !!d.expires);
  return <>
    <h1>{fam ? fam.name : t("Hello, {0}", [s.me.name.split(' ')[0]])}</h1>
    <div className="grid">
      <section className="card hero"><span className="label">{ctx === 'me' ? t("Your money") : t("Family money you can see")}</span>
        {tot.length ? tot.map(([c, v]) => <div key={c} className="big">{R.fmt(v, c)}</div>) : <p className="muted">{ctx === 'me' ? t("No accounts yet.") : t("Your role does not include family money, or no family accounts exist yet.")}</p>}
        <button className="link" onClick={() => p.go('money')}>{tot.length ? t("See accounts") : t("Add an account")}</button></section>
      <section className="card"><h2>{t("Tasks")}</h2>{tasks.length === 0 && <p className="muted">{t("Nothing waiting.")}</p>}
        {tasks.map(x => <Row key={x.id} title={x.title} sub={`${nameOf(s, x.assigneeId)} · ${day(x.due)}`} right={x.due < s.today ? <span className="chip amber">{t("Overdue")}</span> : null} />)}</section>
      <section className="card"><h2>{t("Coming up")}</h2>{events.length === 0 && <p className="muted">{t("Nothing scheduled.")}</p>}
        {events.map(e => <Row key={e.id} title={e.title} sub={`${day(e.date)}${e.time ? ` · ${e.time}` : ''} · ${e.owner.kind === 'person' ? t("Only you") : s.families.find(f => f.id === e.owner.id)?.name}`} />)}</section>
      {alerts.length > 0 && <section className="card"><h2>{t("Budgets to watch")}</h2>
        {alerts.map(b => <div key={b.id}><div className="between"><span>{b.name}</span><span className={`chip ${b.state === 'over' ? 'red' : 'amber'}`}>{b.state === 'over' ? t("Over by {0}", [R.fmt(-b.remaining, b.currency)]) : t("{0}% used", [b.pct])}</span></div><Bar pct={b.pct} tone={b.state === 'over' ? 'over' : 'warn'} /></div>)}
        <button className="link" onClick={() => p.go('plan')}>{t("Open plan")}</button></section>}
      {renew.length > 0 && <section className="card"><h2>{t("Documents to renew")}</h2>
        {renew.map(d => { const x = X.expiryState(d, s.today)!; return <Row key={d.id} title={d.title} sub={`${d.expires ? day(d.expires) : ''}${d.personId ? ` · ${nameOf(s, d.personId)}` : ''}`} right={<span className="chip amber">{x.state === 'expired' ? t("Expired") : t("{0} days left", [x.days])}</span>} />; })}
        <button className="link" onClick={() => p.go('library')}>{t("Open documents")}</button></section>}
      {s.unread > 0 && <section className="card"><h2>{t("Messages")}</h2><p>{s.unread > 1 ? t('{0} new messages.', [s.unread]) : t('1 new message.')}</p><button className="link" onClick={() => p.go('chat')}>{t("Read them")}</button></section>}
    </div>
  </>;
}

// ---------- money ----------
function Money(p: P) {
  const { s, ctx } = p; const own = scope(s, ctx), shared = ctx === 'me' ? s.accounts.filter(a => a.owner.kind === 'person' && a.owner.id !== s.me.id) : [];
  const month = s.today.slice(0, 7), sum = R.monthSummary(s, own.map(a => a.id), month);
  const fam = s.families.find(f => f.id === ctx);
  const canAdd = ctx === 'me' || ['admin', 'coadmin'].includes(roleIn(s, ctx) || '');
  return <>
    <h1>{fam ? t("{0} money", [fam.name]) : t("My money")}</h1>
    {ctx === 'me' && <Banner text={t("Only you can see these accounts. A family administrator cannot open them unless you share them.")} />}
    <div className="grid">
      <section className="card wide"><h2>{t("Accounts")}</h2>
        {own.length === 0 && <p className="muted">{t("No accounts here yet.")}</p>}
        {own.map(a => <AccountRow key={a.id} {...p} a={a} />)}
        {own.length > 0 && <div className="total">{totals(own).map(([c, v]) => <div key={c} className="between"><span>{t('Total, {0}', [c])}</span><b>{R.fmt(v, c)}</b></div>)}</div>}
        {shared.length > 0 && <><h3>{t("Shared with you")}</h3>{shared.map(a => <Row key={a.id} title={a.name} sub={tx(a.why)} right={<b>{R.fmt(a.balance, a.currency)}</b>} />)}<p className="muted small-t">{t("Shared accounts are not added to your totals.")}</p></>}
      </section>
      {own.length > 0 && <section className="card"><h2>{t('{0} so far', [fmtDate(new Date(s.today), { month: 'long' })])}</h2>
        {Object.keys(sum).length === 0 && <p className="muted">{t("Nothing recorded this month.")}</p>}
        {Object.entries(sum).map(([c, v]) => <div key={c} className="stats">
          <div className="stat"><span>{t("Money in")}</span><b className="pos">{R.fmt(v.income, c as R.Currency)}</b></div>
          <div className="stat"><span>{t("Spent")}</span><b>{R.fmt(v.spending, c as R.Currency)}</b></div>
          <div className="stat"><span>{ctx === 'me' ? t("Given to family") : t("Contributions in")}</span><b>{R.fmt(ctx === 'me' ? v.contribOut : v.contribIn, c as R.Currency)}</b></div>
          {Object.entries(v.byCat).sort((a, b) => b[1] - a[1]).map(([k, x]) => <div key={k} className="cat"><div className="between"><span>{t(k)}</span><span>{R.fmt(x, c as R.Currency)}</span></div><Bar pct={v.spending ? x / v.spending * 100 : 0} /></div>)}
        </div>)}
        <p className="muted small-t">{t("Money given to a family is a contribution, not spending. The family counts what it spends once.")}</p></section>}
      {canAdd && <NewAccount {...p} />}
    </div>
  </>;
}
function AccountRow(p: P & { a: State['accounts'][number] }) {
  const { s, a, act } = p; const [open, setOpen] = useState(false); const [to, setTo] = useState('');
  const mine = a.owner.kind === 'person' && a.owner.id === s.me.id;
  const grants = s.grants.filter(g => g.resource === `account:${a.id}`);
  const others = s.people.filter(x => x.id !== s.me.id && !grants.some(g => g.granteeId === x.id));
  return <div className="row acct" style={{ flexWrap: 'wrap' }}>
    <div className="grow"><div className="t">{a.name}</div><div className="s">{t(a.type)}{a.provider ? ` · ${a.provider}` : ''}{a.custodianId ? t(" · held by {0}", [nameOf(s, a.custodianId)]) : ''}</div><Trust a={a} /></div>
    <div className="r"><b>{R.fmt(a.balance, a.currency)}</b>{mine && <div><button className="link sm" onClick={() => setOpen(!open)}>{grants.length ? t("Shared with {0}", [grants.length]) : t("Share")}</button></div>}</div>
    {open && <div className="consent" style={{ width: '100%' }}>
      {grants.map(g => <div key={g.granteeId} className="between"><span>{t('{0} can view', [nameOf(s, g.granteeId)])}</span><button className="small ghost" onClick={() => act('DELETE', `/api/accounts/${a.id}/share/${g.granteeId}`, undefined, t("Stopped sharing"))}>{t("Stop")}</button></div>)}
      {others.length > 0 ? <form className="inline nomargin" onSubmit={e => { e.preventDefault(); if (to) act('POST', `/api/accounts/${a.id}/share`, { personId: to }, t("Shared, view only")); setTo(''); }}>
        <label className="sr" htmlFor={`sh-${a.id}`}>{t("Share with")}</label><select id={`sh-${a.id}`} value={to} onChange={e => setTo(e.target.value)}><option value="">{t("Share with…")}</option>{others.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select><button className="small">{t("Share")}</button></form>
        : <p className="muted small-t">{t("Everyone in your families can already see it.")}</p>}
      <p className="muted small-t">{t("Sharing is view only. They cannot record on it, and it is not added to their totals.")}</p></div>}
  </div>;
}
function NewAccount(p: P) {
  const { s, ctx, act } = p;
  const [name, setName] = useState(''); const [type, setType] = useState('Mobile money'); const [prov, setProv] = useState(''); const [cur, setCur] = useState<R.Currency>('RWF'); const [open, setOpen] = useState(''); const [cust, setCust] = useState('');
  const members = ctx === 'me' ? [] : s.memberships.filter(m => m.familyId === ctx);
  return <section className="card"><h2>{ctx === 'me' ? t('Add an account') : t('Add a family account')}</h2>
    <form className="stackform" onSubmit={async e => { e.preventDefault();
      if (await act('POST', '/api/accounts', { name, type, provider: prov, currency: cur, owner: ctx, opening: open ? R.toMinor(Number(open), cur) : 0, custodianId: cust || undefined }, t("Account added"))) { setName(''); setOpen(''); } }}>
      <label className="lbl" htmlFor="an">{t("Name")}</label><input id="an" value={name} placeholder={t("MTN MoMo, Bank of Kigali, Cash…")} onChange={e => setName(e.target.value)} required />
      <label className="lbl" htmlFor="at">{t("Type")}</label><select id="at" value={type} onChange={e => setType(e.target.value)}>{['Mobile money', 'Current account', 'Savings', 'Cash', 'SACCO', 'Other'].map(x => <option key={x} value={x}>{t(x)}</option>)}</select>
      <label className="lbl" htmlFor="ap">{t("Bank or provider (optional)")}</label><input id="ap" value={prov} onChange={e => setProv(e.target.value)} />
      <label className="lbl" htmlFor="ac">{t("Currency")}</label><select id="ac" value={cur} onChange={e => setCur(e.target.value as R.Currency)}>{R.CURRENCIES.map(c => <option key={c} value={c}>{t(c)}</option>)}</select>
      <label className="lbl" htmlFor="ao">{t("Balance today (optional)")}</label><input id="ao" inputMode="decimal" value={open} onChange={e => setOpen(e.target.value.replace(/[^\d.]/g, ''))} />
      {ctx !== 'me' && <><label className="lbl" htmlFor="au">{t("Cash held by (optional)")}</label><select id="au" value={cust} onChange={e => setCust(e.target.value)}><option value="">{t("Nobody in particular")}</option>{members.map(m => <option key={m.personId} value={m.personId}>{nameOf(s, m.personId)} ({t(R.ROLE_LABEL[m.role])})</option>)}</select>
        <p className="muted small-t">{t("A household helper sees only an account they hold, and records receipts on it.")}</p></>}
      <button className="small">{t("Add account")}</button></form></section>;
}

// ---------- quick add ----------
function QuickAdd(p: P & { close: () => void }) {
  const { s, act } = p;
  const postable = s.accounts.filter(a => a.canPost);
  const helperOnly = postable.every(a => a.owner.kind === 'family' && a.custodianId === s.me.id);
  const types: [R.QuickForm['type'], string][] = helperOnly ? [['expense', t('Expense')]] : [['expense', t('Expense')], ['income', t('Income')], ['transfer', t('Transfer')], ['contribution', t('To family')]];
  const [type, setType] = useState<R.QuickForm['type']>('expense');
  const fromOpts = postable.filter(a => type === 'income' || type === 'contribution' ? a.owner.kind === 'person' : true);
  const [fromId, setFrom] = useState(fromOpts[0]?.id || ''); const from = fromOpts.find(a => a.id === fromId) || fromOpts[0];
  const toOpts = s.accounts.filter(a => from && a.id !== from.id && a.currency === from.currency && (type === 'contribution'
    ? a.owner.kind === 'family' && ['admin', 'coadmin', 'parent', 'adult'].includes(roleIn(s, a.owner.id) || '')
    : a.canPost && a.owner.kind === from.owner.kind && a.owner.id === from.owner.id));
  const [toId, setTo] = useState(''); const to = toOpts.find(a => a.id === toId) || toOpts[0];
  const [amount, setAmount] = useState(''); const [cat, setCat] = useState('Food'); const [date, setDate] = useState(s.today); const [memo, setMemo] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { setCat(type === 'income' ? 'Salary' : 'Food'); }, [type]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') p.close(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  const cur = from?.currency || 'RWF';
  // budget check before saving: does this expense push a budget of the account's owner past 80% or over?
  const warn = (() => {
    if (type !== 'expense' || !from || !(Number(amount) > 0)) return null;
    const add = R.toMinor(Number(amount), cur);
    const b = s.budgets.find(b => b.status === 'active' && b.currency === cur && b.owner.kind === from.owner.kind && b.owner.id === from.owner.id && (b.category === cat || b.category === PL.BUDGET_ALL) && date >= b.window[0] && date <= b.window[1]);
    if (!b) return null;
    const after = b.actual + add;
    if (after > b.planned) return { over: true, text: t('This puts "{0}" over its budget by {1}.', [b.name, R.fmt(after - b.planned, cur)]) };
    if (after >= b.planned * 0.8) return { over: false, text: t('"{0}" will have {1} left after this.', [b.name, R.fmt(b.planned - after, cur)]) };
    return null;
  })();
  const yesterday = new Date(Date.parse(s.today) - 864e5).toISOString().slice(0, 10);
  const save = async () => { setBusy(true);
    const ok = await act('POST', '/api/entries', { type, amount: R.toMinor(Number(amount), cur), category: cat, fromId: from?.id, toId: to?.id, memo, date }, t('Saved: {0}', [R.fmt(R.toMinor(Number(amount), cur), cur)]));
    setBusy(false); if (ok) p.close(); };
  return <div className="modal-bg" onClick={p.close}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="qa" onClick={e => e.stopPropagation()}>
    <div className="between"><h2 id="qa">{t("Record")}</h2><button className="icon" aria-label={t("Close")} onClick={p.close}><Icon d={I.close} /></button></div>
    <div className="seg" role="radiogroup" aria-label={t("Type")}>{types.map(([k, l]) => <button key={k} role="radio" aria-checked={type === k} className={type === k ? 'on' : ''} onClick={() => setType(k)}>{l}</button>)}</div>
    <label className="lbl" htmlFor="amt">{t("Amount ({0})", [cur])}</label>
    <input id="amt" className="amount" inputMode="decimal" autoFocus value={amount} placeholder="0" onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />
    <div className="chips">{(cur === 'KES' || cur === 'USD' || cur === 'TZS' ? [100, 500, 1000, 2000] : [1000, 2000, 5000, 10000, 20000]).map(v => <button key={v} className={Number(amount) === v ? 'on' : ''} onClick={() => setAmount(String(v))}>{v.toLocaleString('en-US')}</button>)}</div>
    {(type === 'expense' || type === 'income') && <><div className="lbl">{t("Category")}</div><div className="tiles">{(type === 'expense' ? R.EXPENSE_CATS : R.INCOME_CATS).map(c => <button key={c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{t(c)}</button>)}</div></>}
    {warn && <p className={`warnline ${warn.over ? 'over' : ''}`} role="status">{warn.text}</p>}
    <div className="lbl">{type === 'income' ? t("Paid into") : t("From")}</div>
    {fromOpts.length ? <div className="chips">{fromOpts.map(a => <button key={a.id} className={from?.id === a.id ? 'on' : ''} onClick={() => setFrom(a.id)}>{a.name}{a.owner.kind === 'family' ? ` · ${s.families.find(f => f.id === a.owner.id)?.name}` : ''}</button>)}</div> : <p className="muted small-t">{t("Add a personal account first, under Money.")}</p>}
    {(type === 'transfer' || type === 'contribution') && <><div className="lbl">{t("To")}</div>
      {toOpts.length ? <div className="chips">{toOpts.map(a => <button key={a.id} className={to?.id === a.id ? 'on' : ''} onClick={() => setTo(a.id)}>{a.name}{a.owner.kind === 'family' ? ` · ${s.families.find(f => f.id === a.owner.id)?.name}` : ''}</button>)}</div>
        : <p className="muted small-t">{t('No matching account in {0}.', [cur])}{type === 'contribution' ? ' ' + t('A family administrator can add a family account.') : ''}</p>}</>}
    <div className="lbl">{t("Date")}</div>
    <div className="chips">{[[s.today, t('Today')], [yesterday, t('Yesterday')]].map(([v, l]) => <button key={v} className={date === v ? 'on' : ''} onClick={() => setDate(v)}>{l}</button>)}
      <label className="sr" htmlFor="qd">{t("Other date")}</label><input id="qd" type="date" max={s.today} value={date} onChange={e => setDate(e.target.value)} /></div>
    <label className="lbl" htmlFor="memo">{t("Note (optional)")}</label><input id="memo" value={memo} maxLength={120} onChange={e => setMemo(e.target.value)} />
    <button className="primary" disabled={busy || !(Number(amount) > 0) || !from} onClick={save}>{busy ? t("Saving…") : t('Save')}</button>
  </div></div>;
}

// ---------- family ----------
function FamilySettings(p: P) {
  const { s, ctx, act } = p;
  const fam = s.families.find(f => f.id === ctx)!;
  const [name, setName] = useState(fam.name), [open, setOpen] = useState(false);
  const alone = s.memberships.filter(m => m.familyId === ctx).length === 1;
  return <section className="card wide"><div className="between"><h2>{t('Family settings')}</h2><button className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Close') : t('Rename or delete')}</button></div>
    {open && <div className="grid2">
      <form className="stackform consent" onSubmit={e => { e.preventDefault(); act('PATCH', `/api/families/${ctx}`, { name }, t('Family renamed')); }}>
        <b>{t('Rename')}</b>
        <label className="lbl" htmlFor="frn">{t("Family name")}</label><input id="frn" value={name} onChange={e => setName(e.target.value)} required maxLength={80} />
        <button className="small" disabled={!name.trim() || name.trim() === fam.name}>{t('Save name')}</button></form>
      <div className="consent"><b>{t('Delete this family')}</b>
        <p className="muted small-t">{alone ? t('Only an empty family can be deleted: no accounts, assets, documents, plans, tasks, events or messages. Its history stays in the audit log.') : t('Remove the other members first. Only a family with no one else in it can be deleted.')}</p>
        <button className="small ghost danger" disabled={!alone} onClick={async () => { if (window.confirm(t('Delete "{0}"? This cannot be undone.', [fam.name])) && await act('DELETE', `/api/families/${ctx}`, undefined, t('Family deleted'))) p.setCtx('me'); }}>{t('Delete family')}</button></div>
    </div>}
  </section>;
}

function FamilyView(p: P) {
  const { s, ctx, act } = p;
  if (ctx === 'me') return <>
    <h1>{t("My families")}</h1>
    <div className="grid">{s.families.map(f => <button key={f.id} className="card pick" onClick={() => p.setCtx(f.id)}><h2>{f.name}</h2><span className="muted">{t('You are {0}', [t(R.ROLE_LABEL[roleIn(s, f.id)!]).toLowerCase()])}</span></button>)}<JoinOrCreate s={s} act={act} put={p.put} say={p.say} /></div>
  </>;
  const fam = s.families.find(f => f.id === ctx)!; const myRole = roleIn(s, ctx)!;
  const members = s.memberships.filter(m => m.familyId === ctx);
  const manage = myRole === 'admin' || myRole === 'coadmin';
  const tasks = s.tasks.filter(x => x.familyId === ctx).sort((a, b) => Number(a.done) - Number(b.done) || a.due.localeCompare(b.due));
  return <>
    <h1>{fam.name}</h1>
    <Banner text={t("You see only what each member has shared with this family. Personal accounts stay private, whatever the role.")} />
    <div className="grid">
      {myRole === 'admin' && <FamilySettings {...p} />}
      <section className="card wide"><h2>{t("Members")}</h2>
        {members.map(m => <div key={m.personId} className="row"><span className="av">{nameOf(s, m.personId)[0]}</span><div className="grow"><div className="t">{nameOf(s, m.personId)}{m.personId === s.me.id ? t(" (you)") : ''}</div><div className="s">{t(R.ROLE_LABEL[m.role])}</div></div>
          {manage && m.personId !== s.me.id && !(myRole === 'coadmin' && m.role === 'admin') && <><label className="sr" htmlFor={`r-${m.personId}`}>{t("Role")}</label>
            <select id={`r-${m.personId}`} value={m.role} onChange={e => act('PATCH', `/api/families/${ctx}/members/${m.personId}`, { role: e.target.value }, t("Role changed"))}>{R.ROLES.filter(r => myRole === 'admin' || r !== 'admin').map(r => <option key={r} value={r}>{t(R.ROLE_LABEL[r])}</option>)}</select>
            <button className="small ghost" onClick={() => { if (window.confirm(t("Remove {0} from {1}?", [nameOf(s, m.personId), fam.name]))) act('DELETE', `/api/families/${ctx}/members/${m.personId}`, undefined, t("Member removed")); }}>{t("Remove")}</button></>}
        </div>)}
        {manage && <Invite {...p} />}
        <button className="link" onClick={() => { if (window.confirm(t("Leave {0}? Your personal records stay with you.", [fam.name]))) act('DELETE', `/api/families/${ctx}/members/${s.me.id}`, undefined, t("You left the family")); }}>{t("Leave this family")}</button>
      </section>
      <section className="card"><h2>{t("Tasks")}</h2>{tasks.length === 0 && <p className="muted">{t("No tasks for you here.")}</p>}
        {tasks.map(task => { const can = task.assigneeId === s.me.id || ['admin', 'coadmin', 'parent'].includes(myRole);
          return <div key={task.id} className={`row task ${task.done ? 'done' : ''}`}><input type="checkbox" id={`t-${task.id}`} checked={task.done} disabled={!can} onChange={() => act('POST', `/api/tasks/${task.id}/toggle`, undefined, task.done ? t("Task reopened") : t("Task done"))} />
            <label htmlFor={`t-${task.id}`} className="grow"><span className="t">{task.title}</span><span className="s">{nameOf(s, task.assigneeId)} · {day(task.due)}</span></label>{!task.done && task.due < s.today && <span className="chip amber">{t("Overdue")}</span>}</div>; })}
        {['admin', 'coadmin', 'parent', 'adult'].includes(myRole) && <AddTask {...p} members={members} />}</section>
      <Calendar {...p} fam={fam} />
    </div>
  </>;
}
function Invite(p: P) {
  const { s, ctx } = p; const myRole = roleIn(s, ctx);
  const [role, setRole] = useState<R.Role>('adult'); const [made, setMade] = useState<{ code: string; role: R.Role; expiresAt: string } | null>(null); const [err, setErr] = useState('');
  const pending = s.invites.filter(i => i.familyId === ctx);
  return <div className="consent"><b>{t("Invite someone")}</b>
    <form className="inline nomargin" onSubmit={async e => { e.preventDefault(); setErr(''); try { setMade(await api('POST', `/api/families/${ctx}/invites`, { role })); } catch (x) { setErr((x as Error).message); } }}>
      <label className="sr" htmlFor="ir">{t("Their role")}</label><select id="ir" value={role} onChange={e => setRole(e.target.value as R.Role)}>{R.ROLES.filter(r => myRole === 'admin' || r !== 'admin').map(r => <option key={r} value={r}>{t(R.ROLE_LABEL[r])}</option>)}</select>
      <button className="small">{t("Create invite code")}</button></form>
    {made && <><div className="code" aria-label={t("Invite code")}>{made.code}</div><p className="muted small-t">{t('Give this code to the person, by message or in person. It works once, for 7 days, and makes them {0}. It will not be shown again.', [t(R.ROLE_LABEL[made.role]).toLowerCase()])}</p>
      <button className="small ghost" onClick={() => navigator.clipboard?.writeText(made.code).catch(() => undefined)}>{t("Copy code")}</button></>}
    {pending.length > 0 && <p className="muted small-t">{pending.length > 1 ? t('{0} unused invites waiting.', [pending.length]) : t('1 unused invite waiting.')}</p>}
    <Err e={err} /></div>;
}
function AddTask(p: P & { members: R.Membership[] }) {
  const { s, ctx, act } = p; const [title, setTitle] = useState(''); const [who, setWho] = useState(s.me.id); const [due, setDue] = useState(s.today);
  return <form className="inline" onSubmit={async e => { e.preventDefault(); if (await act('POST', '/api/tasks', { familyId: ctx, title, assigneeId: who, due }, t("Task added"))) setTitle(''); }}>
    <label className="sr" htmlFor="nt">{t("New task")}</label><input id="nt" placeholder={t("New task")} value={title} onChange={e => setTitle(e.target.value)} required />
    <label className="sr" htmlFor="nw">{t("Assign to")}</label><select id="nw" value={who} onChange={e => setWho(e.target.value)}>{p.members.filter(m => m.role !== 'extended').map(m => <option key={m.personId} value={m.personId}>{nameOf(s, m.personId)}</option>)}</select>
    <label className="sr" htmlFor="nd">{t("Due")}</label><input id="nd" type="date" value={due} onChange={e => setDue(e.target.value)} /><button className="small">{t("Add")}</button></form>;
}
function Calendar(p: P & { fam: R.Family }) {
  const { s, fam, act } = p; const events = s.events.filter(e => e.date >= s.today && (e.owner.id === fam.id || e.owner.id === s.me.id));
  const [title, setTitle] = useState(''); const [d, setD] = useState(s.today); const [tm, setTm] = useState(''); const [who, setWho] = useState<'me' | 'family'>('family');
  const canFamily = roleIn(s, fam.id) !== 'helper';
  return <section className="card"><h2>{t("Calendar")}</h2>
    {events.length === 0 && <p className="muted">{t("Nothing coming up.")}</p>}
    {events.map(e => <Row key={e.id} title={e.title} sub={`${day(e.date)}${e.time ? ` · ${e.time}` : ''}`} right={e.owner.kind === 'person' ? <span className="chip grey"><Icon d={I.lock} size={12} />{t("Private")}</span> : null} />)}
    <form className="stackform" onSubmit={async e => { e.preventDefault(); if (await act('POST', '/api/events', { title, date: d, time: tm || undefined, share: who === 'family' && canFamily ? fam.id : 'me' }, t("Event added"))) setTitle(''); }}>
      <label className="lbl" htmlFor="ev">{t("New event")}</label><input id="ev" value={title} onChange={e => setTitle(e.target.value)} required />
      <div className="inline nomargin"><label className="sr" htmlFor="evd">{t("Date")}</label><input id="evd" type="date" value={d} onChange={e => setD(e.target.value)} /><label className="sr" htmlFor="evt">{t("Time")}</label><input id="evt" type="time" value={tm} onChange={e => setTm(e.target.value)} /></div>
      <fieldset className="radios"><legend className="lbl">{t("Who can see it")}</legend><label><input type="radio" name="evw" checked={who === 'me'} onChange={() => setWho('me')} /> {t("Only me")}</label>
        <label><input type="radio" name="evw" disabled={!canFamily} checked={who === 'family' && canFamily} onChange={() => setWho('family')} /> {t('Everyone in {0}', [fam.name])}</label></fieldset>
      <button className="small">{t("Add event")}</button></form></section>;
}

// ---------- ledger and audit ----------
function Ledger({ s }: P) {
  const line = (l: string) => {
    if (l.startsWith('acct:')) { const a = s.accounts.find(x => R.acctLine(x.id) === l); return a ? a.name + (a.owner.kind === 'family' ? ` · ${s.families.find(f => f.id === a.owner.id)?.name}` : '') : t('Account'); }
    if (l.startsWith('private:')) return t('Personal account of {0}', [l.slice(8)]);
    if (l.startsWith('goal:')) return t('Savings: {0}', [s.goals.find(g => `goal:${g.id}` === l)?.name ?? t('a savings goal')]);
    if (l.startsWith('loan:')) { const d = s.debts.find(x => `loan:${x.id}` === l); return d ? t('Loan, {0}', [d.counterparty]) : t('A loan'); }
    const [k, v] = l.split(':'); return k === 'equity' ? t('Starting balance') : `${t(v)} (${t(k)})`;
  };
  const entries = [...s.entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  return <>
    <h1>{t("Ledger and audit")}</h1>
    <section className="card check"><Icon d={I.check} /><div><b>{t("Every entry balances")}</b><div className="muted">{t("The server refuses any entry whose money in and out differ, and stored entries cannot be edited or deleted.")}</div></div></section>
    <div className="grid">
      <section className="card wide"><h2>{t("Entries you can see ({0})", [entries.length])}</h2>
        <div className="scroll"><table><thead><tr><th>{t("Date")}</th><th>{t("Entry")}</th><th>{t("Lines")}</th></tr></thead><tbody>
          {entries.map(e => <tr key={e.id}><td className="nowrap">{day(e.date)}</td><td><b>{e.memo}</b><div className="s">{t(e.type)} · {t('by {0}', [nameOf(s, e.createdBy)])}</div></td>
            <td>{e.postings.map((x, i) => <div key={i} className="between post"><span>{line(x.line)}</span><span className={x.amount > 0 ? 'pos' : ''}>{R.fmt(x.amount, x.currency, { sign: true })}</span></div>)}</td></tr>)}
        </tbody></table></div></section>
      <section className="card"><h2>{t("Audit log")}</h2>{s.audit.length === 0 && <p className="muted">{t("No activity yet.")}</p>}
        {s.audit.map((a, i) => <Row key={i} title={`${tx(a.action)}${a.detail ? `: ${tx(a.detail)}` : ''}`} sub={`${a.actor} · ${fmtDateTime(new Date(a.at), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`} />)}
        <p className="muted small-t">{t("You see your own actions, plus family actions in families you administer.")}</p></section>
    </div>
  </>;
}

// ---------- profile ----------
function Profile({ s, act, signOut }: { s: State; act: Act; signOut: () => void }) {
  const [name, setName] = useState(s.me.name); const [cur, setCur] = useState(''); const [next, setNext] = useState('');
  return <>
    <h1>{t("My profile")}</h1>
    <div className="grid">
      <section className="card"><h2>{t("Details")}</h2><form className="stackform" onSubmit={e => { e.preventDefault(); act('PATCH', '/api/me', { name }, t("Name saved")); }}>
        <label className="lbl" htmlFor="pn">{t("Name")}</label><input id="pn" value={name} onChange={e => setName(e.target.value)} required />
        <p className="muted small-t">{t('Email: {0}', [s.me.email])}</p><button className="small">{t("Save")}</button></form></section>
      <section className="card"><h2>{t("Password")}</h2><form className="stackform" onSubmit={async e => { e.preventDefault(); if (await act('POST', '/api/me/password', { current: cur, next }, t("Password changed"))) { setCur(''); setNext(''); } }}>
        <label className="lbl" htmlFor="pc">{t("Current password")}</label><input id="pc" type="password" autoComplete="current-password" value={cur} onChange={e => setCur(e.target.value)} required />
        <label className="lbl" htmlFor="pnx">{t("New password")}</label><input id="pnx" type="password" autoComplete="new-password" minLength={10} value={next} onChange={e => setNext(e.target.value)} required />
        <button className="small">{t("Change password")}</button><p className="muted small-t">{t('Changing it signs you out on your other devices.')}</p></form></section>
      <section className="card"><h2>{t("Language")}</h2><p className="muted small-t">{t("The app's own words change. What people write stays as they wrote it.")}</p>
        <LangPick value={getLang()} onPick={l => { setLang(l); act('PATCH', '/api/me', { lang: l }, t('Language saved')); }} /></section>
      <section className="card"><h2>{t("Sign out")}</h2><p className="muted">{t("Signs you out on this device.")}</p><button className="small ghost" onClick={signOut}>{t("Sign out")}</button></section>
    </div>
  </>;
}