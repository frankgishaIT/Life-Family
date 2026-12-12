// Release 0.2 screens: Assets, Documents (family library), Messages, and the mobile "More" page.
import React, { useEffect, useRef, useState } from 'react';
import * as R from '../shared/rules';
import * as X from '../shared/records';
import { api, upload, ApiError, State } from './api';
import { t, tx, fmtDate, fmtTime, fmtDateTime } from './i18n';
import { day, nameOf, roleIn, Icon, I, Row, Banner, Err, P } from './ui';

type A = State['assets'][number];
type D = State['docs'][number];
const isManager = (s: State, fid: string) => ['admin', 'coadmin'].includes(roleIn(s, fid) || '');
/** People who share at least one family with me. */
const relatives = (s: State) => s.people.filter(p => p.id !== s.me.id && s.memberships.some(m => m.personId === p.id && s.memberships.some(n => n.personId === s.me.id && n.familyId === m.familyId)));
const dayY = (d: string) => fmtDate(new Date(d.slice(0, 10) + 'T12:00:00'), { day: 'numeric', month: 'short', year: 'numeric' });
const size = (n: number) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const when = (iso: string) => fmtDateTime(new Date(iso), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const ownerText = (s: State, a: A) => a.shares.map(x => `${x.owner.kind === 'person' ? nameOf(s, x.owner.id) : s.families.find(f => f.id === x.owner.id)?.name ?? t('A family')}${a.shares.length > 1 ? ` ${x.pct}%` : ''}`).join(', ');

// ================= assets =================
export function Assets(p: P) {
  const { s, ctx } = p;
  const owner: R.Owner = ctx === 'me' ? { kind: 'person', id: s.me.id } : { kind: 'family', id: ctx };
  const list = s.assets.filter(a => X.sharePct(a, owner) > 0);
  const worth = Object.entries(X.assetWorth(list, owner)) as [R.Currency, { total: number; estimated: number }][];
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const canAdd = ctx === 'me' || isManager(s, ctx);
  const fam = s.families.find(f => f.id === ctx);
  return <>
    <h1>{fam ? t("{0} assets", [fam.name]) : t("My assets")}</h1>
    {fam && !isManager(s, ctx) && <Banner text={t("You can see family assets. Only the family administrators can record or change them.")} />}
    <div className="grid">
      <section className="card hero"><span className="label">{ctx === 'me' ? t("Your share of what you own") : t("What the family owns")}</span>
        {worth.length ? worth.map(([c, w]) => <div key={c}><div className="big">{R.fmt(w.total, c)}</div>{w.estimated > 0 && <p className="muted small-t">{w.estimated === w.total ? t("All of this is an estimate.") : t("{0} of it is an estimate.", [R.fmt(w.estimated, c)])}</p>}</div>)
          : <p className="muted">{t("No assets recorded yet.")}</p>}
        {ctx === 'me' && list.some(a => a.shares.length > 1) && <p className="muted small-t">{t("Jointly owned assets count only your percentage.")}</p>}
        {canAdd && !adding && <button className="small" onClick={() => setAdding(true)}>{t("Record an asset")}</button>}</section>
      {adding && <NewAsset {...p} close={() => setAdding(false)} />}
      <section className="card wide"><h2>{list.length === 1 ? t('1 asset') : t('{0} assets', [list.length])}</h2>
        {list.length === 0 && <p className="muted">{t("Land, a house, a car, cows, a business: record them here with their papers, so the family knows what it has.")}</p>}
        {X.ASSET_CATEGORIES.filter(c => list.some(a => a.category === c)).map(c => <div key={c}><h3>{t(c)}</h3>
          {list.filter(a => a.category === c).map(a => { const v = X.latestValue(a);
            return <div key={a.id}>
              <button className="row rowbtn" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)}>
                <span className="grow"><span className="t">{a.name}</span><span className="s">{ownerText(s, a)}{a.details.District ? ` · ${a.details.District}` : ''}</span></span>
                <span className="r">{v ? <><b>{R.fmt(v.value, a.currency)}</b><span className="s">{v.status === 'estimate' ? t("Estimate") : tx(v.source)}</span></> : <span className="s">{t("No value yet")}</span>}</span>
              </button>
              {open === a.id && <AssetDetail {...p} a={a} />}
            </div>; })}
        </div>)}
      </section>
    </div>
  </>;
}

function NewAsset(p: P & { close: () => void }) {
  const { s, ctx, act } = p;
  const [name, setName] = useState(''), [cat, setCat] = useState<X.AssetCategory>('Land'), [cur, setCur] = useState<R.Currency>('RWF');
  const [details, setDetails] = useState<Record<string, string>>({});
  const [acq, setAcq] = useState(''), [price, setPrice] = useState(''), [value, setValue] = useState('');
  const [mode, setMode] = useState<'solo' | 'joint'>('solo');
  const [joint, setJoint] = useState<{ id: string; pct: string }[]>([]);
  const [err, setErr] = useState('');
  const rel = relatives(s);
  const othersPct = joint.reduce((sum, j) => sum + (Number(j.pct) || 0), 0);
  const owners = ctx !== 'me' ? [{ kind: 'family', id: ctx, pct: 100 }]
    : mode === 'solo' ? [{ kind: 'person', id: s.me.id, pct: 100 }]
    : [{ kind: 'person', id: s.me.id, pct: 100 - othersPct }, ...joint.map(j => ({ kind: 'person', id: j.id, pct: Number(j.pct) }))];
  return <section className="card wide"><h2>{t("Record an asset")}</h2>
    <form className="stackform" onSubmit={async e => {
      e.preventDefault(); setErr('');
      if (mode === 'joint' && ctx === 'me' && (!joint.length || 100 - othersPct < 1)) return setErr(t("Add the other owners, and leave at least 1% for yourself."));
      const ok = await act('POST', '/api/assets', { name, category: cat, currency: cur, details, owners,
        acquiredDate: acq || undefined, acquiredPrice: price ? R.toMinor(Number(price), cur) : undefined, value: value ? R.toMinor(Number(value), cur) : undefined }, t("Asset recorded"));
      if (ok) p.close();
    }}>
      <label className="lbl" htmlFor="an">{t("Name")}</label><input id="an" value={name} onChange={e => setName(e.target.value)} placeholder={t("For example: Plot in Kacyiru")} required maxLength={80} />
      <div className="inline nomargin">
        <span><label className="lbl" htmlFor="ac">{t("Kind")}</label><select id="ac" value={cat} onChange={e => { setCat(e.target.value as X.AssetCategory); setDetails({}); }}>{X.ASSET_CATEGORIES.map(c => <option key={c} value={c}>{t(c)}</option>)}</select></span>
        <span><label className="lbl" htmlFor="acur">{t("Currency")}</label><select id="acur" value={cur} onChange={e => setCur(e.target.value as R.Currency)}>{R.CURRENCIES.map(c => <option key={c} value={c}>{t(c)}</option>)}</select></span>
      </div>
      {X.ASSET_FIELDS[cat].length > 0 && <fieldset className="fields"><legend className="lbl">{t("Details")}</legend>
        {X.ASSET_FIELDS[cat].map(f => <span key={f}><label className="lbl" htmlFor={`af-${f}`}>{t(f)}</label><input id={`af-${f}`} value={details[f] || ''} maxLength={120} onChange={e => setDetails({ ...details, [f]: e.target.value })} /></span>)}</fieldset>}
      <div className="inline nomargin">
        <span><label className="lbl" htmlFor="aad">{t("Date acquired")}</label><input id="aad" type="date" max={s.today} value={acq} onChange={e => setAcq(e.target.value)} /></span>
        <span><label className="lbl" htmlFor="aap">{t("Price paid")}</label><input id="aap" inputMode="decimal" type="number" min="0" step="any" value={price} onChange={e => setPrice(e.target.value)} /></span>
        <span><label className="lbl" htmlFor="aav">{t("Value today (estimate)")}</label><input id="aav" inputMode="decimal" type="number" min="0" step="any" value={value} onChange={e => setValue(e.target.value)} /></span>
      </div>
      {ctx === 'me' ? <fieldset className="radios"><legend className="lbl">{t("Who owns it")}</legend>
        <label><input type="radio" name="am" checked={mode === 'solo'} onChange={() => setMode('solo')} /> {t("Only me")}</label>
        <label><input type="radio" name="am" checked={mode === 'joint'} disabled={!rel.length} onChange={() => { setMode('joint'); if (!joint.length && rel[0]) setJoint([{ id: rel[0].id, pct: '50' }]); }} /> {t("Me and others, in shares")}</label>
      </fieldset> : <p className="muted small-t">{t('Recorded as owned by {0}. Everyone in the family except helpers, children and extended family will see it.', [s.families.find(f => f.id === ctx)?.name])}</p>}
      {ctx === 'me' && mode === 'joint' && <div className="consent">
        <div className="between"><span>{s.me.name} {t("(you)")}</span><b>{100 - othersPct}%</b></div>
        {joint.map((j, i) => <div key={i} className="inline nomargin">
          <label className="sr" htmlFor={`jo-${i}`}>{t("Owner")}</label><select id={`jo-${i}`} value={j.id} onChange={e => setJoint(joint.map((x, k) => k === i ? { ...x, id: e.target.value } : x))}>{rel.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          <label className="sr" htmlFor={`jp-${i}`}>{t("Percentage")}</label><input id={`jp-${i}`} type="number" min="1" max="99" value={j.pct} onChange={e => setJoint(joint.map((x, k) => k === i ? { ...x, pct: e.target.value } : x))} />%
          <button type="button" className="small ghost" onClick={() => setJoint(joint.filter((_, k) => k !== i))}>{t("Remove")}</button></div>)}
        {joint.length < rel.length && <button type="button" className="link" onClick={() => setJoint([...joint, { id: rel.find(r => !joint.some(j => j.id === r.id))!.id, pct: '10' }])}>{t("Add another owner")}</button>}
        <p className="muted small-t">{t("Each owner will see this asset and their share. Shares must add up to 100%.")}</p></div>}
      <Err e={err} />
      <div className="inline nomargin"><button className="small">{t("Save asset")}</button><button type="button" className="small ghost" onClick={p.close}>{t("Cancel")}</button></div>
    </form></section>;
}

function AssetDetail(p: P & { a: A }) {
  const { s, a, act } = p;
  const docs = s.docs.filter(d => d.assetId === a.id);
  const [vv, setVv] = useState(''), [vd, setVd] = useState(s.today), [vm, setVm] = useState('Owner estimate'), [vs, setVs] = useState(''), [vst, setVst] = useState<'estimate' | 'actual'>('estimate');
  const [et, setEt] = useState(''), [ed, setEd] = useState(s.today), [edt, setEdt] = useState(''), [corr, setCorr] = useState('');
  const corrected = new Set(a.events.map(e => e.corrects).filter(Boolean));
  return <div className="detail">
    <div className="chips"><span className="chip grey">{tx(a.why)}</span>{!a.canEdit && <span className="chip grey"><Icon d={I.lock} size={12} />{t("View only")}</span>}</div>
    {Object.keys(a.details).length > 0 && <dl className="dl">{Object.entries(a.details).map(([k, v]) => <React.Fragment key={k}><dt>{t(k)}</dt><dd>{v}</dd></React.Fragment>)}</dl>}
    {a.acquired && <p className="muted small-t">{t('Acquired {0}', [dayY(a.acquired.date)])} · {t(a.acquired.method)} · {R.fmt(a.acquired.price, a.currency)}</p>}
    <h3>{t("Value over time")}</h3>
    {a.valuations.length === 0 && <p className="muted">{t("No valuations yet.")}</p>}
    {[...a.valuations].reverse().map(v => <Row key={v.id} title={R.fmt(v.value, a.currency)} sub={t("{0} · {1} · {2} · by {3}", [dayY(v.date), t(v.method), tx(v.source), nameOf(s, v.by)])} right={<span className={`chip ${v.status === 'actual' ? 'green' : 'grey'}`}>{v.status === 'actual' ? t("Actual") : t("Estimate")}</span>} />)}
    <h3>{t("History")}</h3>
    {[...a.events].reverse().map(e => <Row key={e.id} title={<>{e.title}{corrected.has(e.id) && <span className="chip amber">{t("Corrected below")}</span>}</>} sub={`${dayY(e.date)}${e.detail ? ` · ${e.detail}` : ''} · ${nameOf(s, e.by)}${e.corrects ? t(" · correction") : ''}`} />)}
    <h3>{t("Papers")}</h3>
    {docs.length === 0 ? <p className="muted">{t("No documents linked. Add one in Documents and choose this asset.")}</p> : docs.map(d => <Row key={d.id} title={d.title} sub={t(d.category)} right={d.versions[0] ? <a className="small-t" href={`/api/files/${d.versions[0].id}?inline=1`} target="_blank" rel="noopener">{t("Open")}</a> : null} />)}
    {a.canEdit && <div className="grid2">
      <form className="stackform consent" onSubmit={async e => { e.preventDefault(); if (await act('POST', `/api/assets/${a.id}/valuations`, { date: vd, value: R.toMinor(Number(vv), a.currency), method: vm, source: vs || 'Owner', status: vst }, t("Value added"))) { setVv(''); setVs(''); } }}>
        <b>{t("Add a value")}</b>
        <label className="lbl" htmlFor={`vv-${a.id}`}>{t("Value ({0})", [a.currency])}</label><input id={`vv-${a.id}`} type="number" min="0" step="any" value={vv} onChange={e => setVv(e.target.value)} required />
        <label className="lbl" htmlFor={`vd-${a.id}`}>{t("Date")}</label><input id={`vd-${a.id}`} type="date" max={s.today} value={vd} onChange={e => setVd(e.target.value)} />
        <label className="lbl" htmlFor={`vm-${a.id}`}>{t("How it was valued")}</label><select id={`vm-${a.id}`} value={vm} onChange={e => setVm(e.target.value)}>{['Owner estimate', 'Professional valuation', 'Market comparison', 'Sale price', 'Insurance value'].map(m => <option key={m} value={m}>{t(m)}</option>)}</select>
        <label className="lbl" htmlFor={`vs-${a.id}`}>{t("Source")}</label><input id={`vs-${a.id}`} value={vs} placeholder={t("Who or what")} onChange={e => setVs(e.target.value)} maxLength={100} />
        <fieldset className="radios"><legend className="sr">{t("Kind of value")}</legend><label><input type="radio" name={`vst-${a.id}`} checked={vst === 'estimate'} onChange={() => setVst('estimate')} /> {t("Estimate")}</label><label><input type="radio" name={`vst-${a.id}`} checked={vst === 'actual'} onChange={() => setVst('actual')} /> {t("Actual (sale, valuation report)")}</label></fieldset>
        <button className="small">{t("Add value")}</button></form>
      <form className="stackform consent" onSubmit={async e => { e.preventDefault(); if (await act('POST', `/api/assets/${a.id}/events`, { date: ed, title: et, detail: edt, corrects: corr || undefined }, corr ? t("Correction added") : t("Added to history"))) { setEt(''); setEdt(''); setCorr(''); } }}>
        <b>{t("Add to history")}</b>
        <label className="lbl" htmlFor={`et-${a.id}`}>{t("What happened")}</label><input id={`et-${a.id}`} value={et} onChange={e => setEt(e.target.value)} placeholder={t("Repaired roof, calf born, title renewed…")} required maxLength={100} />
        <label className="lbl" htmlFor={`ed-${a.id}`}>{t("Date")}</label><input id={`ed-${a.id}`} type="date" value={ed} onChange={e => setEd(e.target.value)} />
        <label className="lbl" htmlFor={`edt-${a.id}`}>{t("Details")}</label><input id={`edt-${a.id}`} value={edt} onChange={e => setEdt(e.target.value)} maxLength={300} />
        <label className="lbl" htmlFor={`ec-${a.id}`}>{t("Corrects an earlier line?")}</label><select id={`ec-${a.id}`} value={corr} onChange={e => setCorr(e.target.value)}><option value="">{t("No")}</option>{a.events.map(e => <option key={e.id} value={e.id}>{dayY(e.date)}: {e.title}</option>)}</select>
        <button className="small">{t("Add")}</button></form>
    </div>}
    <p className="muted small-t">{t("Values and history cannot be edited or deleted. A mistake is fixed by adding a correction, so the record stays trustworthy. Selling an asset or changing shares will need every owner to agree, and comes in a later release.")}</p>
  </div>;
}

// ================= documents =================
export function Library(p: P) {
  const { s, ctx } = p;
  const list = s.docs.filter(d => ctx === 'me' ? d.owner.kind === 'person' : d.owner.kind === 'family' && d.owner.id === ctx);
  const mine = list.filter(d => ctx !== 'me' || d.owner.id === s.me.id), shared = ctx === 'me' ? list.filter(d => d.owner.id !== s.me.id) : [];
  const [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState(false), [q, setQ] = useState('');
  const fam = s.families.find(f => f.id === ctx);
  const canAdd = ctx === 'me' || ['admin', 'coadmin', 'parent', 'adult'].includes(roleIn(s, ctx) || '');
  const match = (d: D) => !q || `${d.title} ${d.category} ${d.notes}`.toLowerCase().includes(q.toLowerCase());
  const soon = list.filter(d => { const x = X.expiryState(d, s.today); return x && x.state !== 'ok'; });
  const rowsOf = (ds: D[]) => ds.filter(match).map(d => <div key={d.id}>
    <button className="row rowbtn" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? null : d.id)}>
      <Icon d={I.doc} /><span className="grow"><span className="t">{d.title}</span><span className="s">{t(d.category)}{d.personId ? ` · ${nameOf(s, d.personId)}` : ''}{d.versions[0] ? ` · ${d.versions[0].fileName}` : t(" · no file yet")}</span></span>
      <Expiry d={d} today={s.today} />
    </button>
    {open === d.id && <DocDetail {...p} d={d} />}</div>);
  if (!canAdd && ctx !== 'me') return <><h1>{t('{0} documents', [fam?.name])}</h1><Banner text={t("Your role in this family does not include the family library.")} /></>;
  return <>
    <h1>{fam ? t("{0} library", [fam.name]) : t("My documents")}</h1>
    <Banner text={ctx === 'me' ? t("Personal documents are private. Only people you share one with can open it.") : t("The family library is open to administrators, parents and adults. Helpers, children and extended family cannot see it.")} />
    <div className="grid">
      <section className="card wide">
        <div className="between"><h2>{list.length === 1 ? t('1 document') : t('{0} documents', [list.length])}</h2>{canAdd && !adding && <button className="small" onClick={() => setAdding(true)}>{t("Add document")}</button>}</div>
        {adding && <NewDoc {...p} close={() => setAdding(false)} />}
        {list.length > 4 && <><label className="sr" htmlFor="dq">{t("Search documents")}</label><input id="dq" className="search" placeholder={t("Search documents")} value={q} onChange={e => setQ(e.target.value)} /></>}
        {list.length === 0 && !adding && <p className="muted">{t("Keep ID cards, land titles, school reports, insurance and medical papers here, with reminders before they expire.")}</p>}
        {rowsOf(mine)}
        {shared.length > 0 && <><h3>{t("Shared with me")}</h3>{rowsOf(shared)}</>}
      </section>
      {soon.length > 0 && <section className="card"><h2>{t("Renew soon")}</h2>{soon.map(d => <Row key={d.id} title={d.title} sub={d.expires ? t("Expires {0}", [dayY(d.expires)]) : ''} right={<Expiry d={d} today={s.today} />} />)}</section>}
    </div>
  </>;
}
function Expiry({ d, today }: { d: X.Doc; today: string }) {
  const x = X.expiryState(d, today); if (!x) return null;
  return x.state === 'expired' ? <span className="chip amber">{t("Expired")}</span> : x.state === 'soon' ? <span className="chip amber">{x.days === 0 ? t("Expires today") : t("{0} days left", [x.days])}</span> : <span className="chip grey">{t('Until {0}', [dayY(d.expires!)])}</span>;
}
function FilePick({ onFile, label }: { onFile: (f: File) => void; label: string }) {
  const id = useRef(`f-${Math.random().toString(36).slice(2)}`).current;
  return <span><label className="lbl" htmlFor={id}>{label}</label><input id={id} type="file" accept={Object.keys(X.ALLOWED_TYPES).join(',')} onChange={e => { const f = e.target.files?.[0]; if (f) onFile(f); }} /></span>;
}
const checkFile = (f: File) => !X.ALLOWED_TYPES[f.type] ? t('Choose a PDF, a photo (JPEG, PNG, WebP), a Word or Excel file, or a text file.') : f.size > X.MAX_FILE_BYTES ? t('Files can be up to 10 MB. Scan at a lower quality, or split it.') : '';

function NewDoc(p: P & { close: () => void }) {
  const { s, ctx } = p;
  const [title, setTitle] = useState(''), [cat, setCat] = useState<string>('Identity'), [person, setPerson] = useState(''), [asset, setAsset] = useState('');
  const [issued, setIssued] = useState(''), [expires, setExpires] = useState(''), [notes, setNotes] = useState(''), [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [auto, setAuto] = useState('');
  const people = ctx === 'me' ? [s.me, ...relatives(s)] : s.people.filter(x => s.memberships.some(m => m.personId === x.id && m.familyId === ctx));
  return <form className="stackform consent" onSubmit={async e => {
    e.preventDefault(); setErr('');
    if (!file) return setErr(t("Choose the file to attach."));
    const bad = checkFile(file); if (bad) return setErr(bad);
    setBusy(true);
    try {
      const { id } = await api<{ id: string }>('POST', '/api/documents', { title, category: cat, owner: ctx, personId: person || undefined, assetId: asset || undefined, issued: issued || undefined, expires: expires || undefined, notes });
      p.put(await upload(`/api/documents/${id}/versions`, file)); p.say(t("Document saved")); p.close();
    } catch (x) { setErr((x as ApiError).message); } finally { setBusy(false); }
  }}>
    <b>{t("Add a document")} {ctx === 'me' ? t("(private to you)") : t("to the {0} library", [s.families.find(f => f.id === ctx)?.name])}</b>
    <FilePick label={t("File (PDF, photo, Word, Excel or text, up to 10 MB)")} onFile={f => { const bad = checkFile(f); setErr(bad); setFile(bad ? null : f); if (!bad && (!title || title === auto)) { const base = f.name.replace(/\.[^.]+$/, ''); setTitle(base); setAuto(base); } }} />
    <label className="lbl" htmlFor="dt">{t("Title")}</label><input id="dt" value={title} onChange={e => setTitle(e.target.value)} required maxLength={120} />
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="dc">{t("Kind")}</label><select id="dc" value={cat} onChange={e => setCat(e.target.value)}>{X.DOC_CATEGORIES.map(c => <option key={c} value={c}>{t(c)}</option>)}</select></span>
      <span><label className="lbl" htmlFor="dp">{t("Whose document")}</label><select id="dp" value={person} onChange={e => setPerson(e.target.value)}><option value="">{t("Not about one person")}</option>{people.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></span>
      <span><label className="lbl" htmlFor="da">{t("Linked asset")}</label><select id="da" value={asset} onChange={e => setAsset(e.target.value)}><option value="">{t("None")}</option>{s.assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></span>
    </div>
    <div className="inline nomargin">
      <span><label className="lbl" htmlFor="di">{t("Issued")}</label><input id="di" type="date" value={issued} onChange={e => setIssued(e.target.value)} /></span>
      <span><label className="lbl" htmlFor="de">{t("Expires")}</label><input id="de" type="date" value={expires} onChange={e => setExpires(e.target.value)} /></span>
    </div>
    <label className="lbl" htmlFor="dn">{t("Notes")}</label><input id="dn" value={notes} onChange={e => setNotes(e.target.value)} maxLength={500} placeholder={t("Where the original paper is kept, for example")} />
    <Err e={err} />
    <div className="inline nomargin"><button className="small" disabled={busy}>{busy ? t("Uploading…") : t("Save document")}</button><button type="button" className="small ghost" onClick={p.close}>{t("Cancel")}</button></div>
  </form>;
}

function DocDetail(p: P & { d: D }) {
  const { s, d, act } = p;
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [to, setTo] = useState(''), [dl, setDl] = useState(false);
  const [log, setLog] = useState<{ who: string; action: string; at: string }[] | null>(null);
  const isOwner = d.owner.kind === 'person' && d.owner.id === s.me.id;
  const canShareWith = relatives(s).filter(r => !d.grants.some(g => g.personId === r.id));
  const asset = d.assetId ? s.assets.find(a => a.id === d.assetId) : undefined;
  return <div className="detail">
    <div className="chips"><span className="chip grey">{tx(d.access.why)}</span>{!d.access.download && <span className="chip grey"><Icon d={I.lock} size={12} />{t("View only, no download")}</span>}</div>
    {(d.issued || d.notes || asset) && <dl className="dl">{d.issued && <><dt>{t("Issued")}</dt><dd>{dayY(d.issued)}</dd></>}{d.expires && <><dt>{t("Expires")}</dt><dd>{dayY(d.expires)}</dd></>}{asset && <><dt>{t("Asset")}</dt><dd>{asset.name}</dd></>}{d.notes && <><dt>{t("Notes")}</dt><dd>{d.notes}</dd></>}</dl>}
    <h3>{t("Files")}</h3>
    {d.versions.length === 0 && <p className="muted">{t("No file uploaded yet.")}</p>}
    {d.versions.map((v, i) => <Row key={v.id} title={<>{v.fileName}{i === 0 && d.versions.length > 1 && <span className="chip green">{t("Latest")}</span>}</>} sub={t("Version {0} · {1} · {2} · {3}", [v.v, size(v.size), nameOf(s, v.by), when(v.at)])}
      right={<span className="links">{/^(image\/|application\/pdf)/.test(v.mime) && <a href={`/api/files/${v.id}?inline=1`} target="_blank" rel="noopener">{t("View")}</a>}{d.access.download && <a href={`/api/files/${v.id}`}>{t("Download")}</a>}</span>} />)}
    {d.access.upload && <div className="inline nomargin"><FilePick label={t("Upload a new version (keeps the old ones)")} onFile={async f => {
      const bad = checkFile(f); setErr(bad); if (bad) return; setBusy(true);
      try { p.put(await upload(`/api/documents/${d.id}/versions`, f)); p.say(t("New version saved")); } catch (x) { setErr((x as ApiError).message); } finally { setBusy(false); }
    }} />{busy && <span className="muted">{t("Uploading…")}</span>}</div>}
    {isOwner && <><h3>{t("Shared with")}</h3>
      {d.grants.length === 0 && <p className="muted">{t("Nobody. Only you can open it.")}</p>}
      {d.grants.map(g => <Row key={g.personId} title={nameOf(s, g.personId)} sub={g.download ? t("Can view and download") : t("Can view only")} right={<button className="small ghost" onClick={() => act('DELETE', `/api/documents/${d.id}/share/${g.personId}`, undefined, t("Stopped sharing"))}>{t("Stop sharing")}</button>} />)}
      {canShareWith.length > 0 && <form className="inline nomargin" onSubmit={async e => { e.preventDefault(); if (to && await act('POST', `/api/documents/${d.id}/share`, { personId: to, download: dl }, t("Shared with {0}", [nameOf(s, to)]))) setTo(''); }}>
        <label className="sr" htmlFor={`sh-${d.id}`}>{t("Share with")}</label><select id={`sh-${d.id}`} value={to} onChange={e => setTo(e.target.value)}><option value="">{t("Share with…")}</option>{canShareWith.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        <label className="check-l"><input type="checkbox" checked={dl} onChange={e => setDl(e.target.checked)} /> {t("Allow download")}</label><button className="small">{t("Share")}</button></form>}</>}
    {d.access.manage && <div className="inline nomargin">
      <button className="link" onClick={async () => { try { setLog(await api('GET', `/api/documents/${d.id}/access`)); } catch (x) { setErr((x as Error).message); } }}>{t("Who opened it")}</button>
      <button className="link danger" onClick={() => { if (window.confirm(t("Remove \"{0}\" from the library? The files are kept in backups and the record of who opened it stays.", [d.title]))) act('POST', `/api/documents/${d.id}/archive`, undefined, t("Document removed")); }}>{t("Remove")}</button></div>}
    {log && <div className="consent">{log.length === 0 ? <p className="muted">{t("Nobody yet.")}</p> : log.map((l, i) => <Row key={i} title={`${l.who}: ${l.action}`} sub={when(l.at)} />)}</div>}
    <Err e={err} />
  </div>;
}

// ================= messages =================
type Conv = { id: string; kind: 'family' | 'direct'; title: string; unread: number; last: { by: string; body: string; at: string } | null };
type Msg = { id: number; by: string; byName: string; body: string; at: string; doc: { id: string | null; title: string } | null };

export function Chat(p: P & { setUnread: (n: number) => void }) {
  const { s } = p;
  const [convs, setConvs] = useState<Conv[] | null>(null), [cur, setCur] = useState<string | null>(null), [err, setErr] = useState('');
  const [with_, setWith] = useState('');
  const load = () => api<Conv[]>('GET', '/api/conversations').then(c => { setConvs(c); p.setUnread(c.reduce((n, x) => n + (x.id === cur ? 0 : x.unread), 0)); setErr(''); }, e => setErr((e as Error).message));
  useEffect(() => { load(); const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 8000); return () => clearInterval(timer); }, [cur]);
  const rel = relatives(s);
  const conv = convs?.find(c => c.id === cur);
  return <>
    <h1>{t("Messages")}</h1>
    <div className={`chat ${cur ? 'has-thread' : ''}`}>
      <section className="card convs" aria-label={t("Conversations")}>
        {!convs && <p className="muted">{t("Loading…")}</p>}
        {convs?.map(c => <button key={c.id} className={`row rowbtn ${c.id === cur ? 'on' : ''}`} onClick={() => setCur(c.id)}>
          <span className="av">{c.kind === 'family' ? <Icon d={I.family} size={18} /> : c.title[0]}</span>
          <span className="grow"><span className="t">{c.title}</span><span className="s">{c.last ? `${c.last.by === s.me.name ? t("You") : c.last.by.split(' ')[0]}: ${c.last.body}` : c.kind === 'family' ? t("Everyone in the family") : t("Private")}</span></span>
          {c.unread > 0 && c.id !== cur && <span className="badge">{c.unread}</span>}</button>)}
        {rel.length > 0 && <form className="inline" onSubmit={async e => { e.preventDefault(); if (!with_) return; try { const r = await api<{ id: string }>('POST', '/api/conversations/direct', { personId: with_ }); setWith(''); await load(); setCur(r.id); } catch (x) { setErr((x as Error).message); } }}>
          <label className="sr" htmlFor="dmw">{t("Private message to")}</label><select id="dmw" value={with_} onChange={e => setWith(e.target.value)}><option value="">{t("New private chat with…")}</option>{rel.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}</select><button className="small">{t("Start")}</button></form>}
        <Err e={err} />
      </section>
      {cur && conv ? <Thread {...p} conv={conv} back={() => setCur(null)} /> : <section className="card thread empty-t"><p className="muted">{t("Choose a conversation.")}</p></section>}
    </div>
  </>;
}

function Thread(p: P & { conv: Conv; back: () => void }) {
  const { s, conv } = p;
  const [msgs, setMsgs] = useState<Msg[]>([]), [text, setText] = useState(''), [att, setAtt] = useState(''), [err, setErr] = useState(''), [sending, setSending] = useState(false);
  const last = useRef(0), end = useRef<HTMLDivElement>(null);
  const pull = async () => {
    try {
      const r = await api<{ messages: Msg[] }>('GET', `/api/conversations/${conv.id}/messages?after=${last.current}`);
      if (r.messages.length) { last.current = r.messages[r.messages.length - 1].id; setMsgs(m => [...m, ...r.messages.filter(x => !m.some(y => y.id === x.id))]); }
      setErr('');
    } catch (e) { setErr((e as Error).message); }
  };
  useEffect(() => { last.current = 0; setMsgs([]); pull(); const timer = setInterval(() => { if (document.visibilityState === 'visible') pull(); }, 4000); return () => clearInterval(timer); }, [conv.id]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [msgs.length]);
  const docLink = (d: NonNullable<Msg['doc']>) => { const doc = d.id ? s.docs.find(x => x.id === d.id) : undefined, v = doc?.versions[0];
    return <span className="att"><Icon d={I.clip} size={14} />{v ? <a href={`/api/files/${v.id}${/^(image\/|application\/pdf)/.test(v.mime) ? '?inline=1' : ''}`} target="_blank" rel="noopener">{d.title}</a> : <span>{d.title}</span>}</span>; };
  let lastDay = '';
  return <section className="card thread" aria-label={t("Conversation: {0}", [conv.title])}>
    <div className="between thread-h"><button className="link back" onClick={p.back}>{t("‹ Back")}</button><h2>{conv.title}</h2>{conv.kind === 'direct' ? <span className="chip grey"><Icon d={I.lock} size={12} />{t("Only you two")}</span> : <span className="chip grey">{t("Whole family")}</span>}</div>
    <div className="msgs" role="log" aria-live="polite">
      {msgs.length === 0 && <p className="muted">{t("No messages yet. Say hello.")}</p>}
      {msgs.map(m => { const d = m.at.slice(0, 10), sep = d !== lastDay; lastDay = d; const me = m.by === s.me.id;
        return <React.Fragment key={m.id}>{sep && <div className="daysep">{day(d)}</div>}
          <div className={`msg ${me ? 'me' : ''}`}>{!me && conv.kind === 'family' && <span className="who">{m.byName}</span>}<span className="txt">{m.body}</span>{m.doc && docLink(m.doc)}<span className="tm">{fmtTime(new Date(m.at), { hour: '2-digit', minute: '2-digit' })}</span></div></React.Fragment>; })}
      <div ref={end} />
    </div>
    <form className="compose" onSubmit={async e => {
      e.preventDefault(); if (!text.trim()) return; setSending(true);
      try { await api('POST', `/api/conversations/${conv.id}/messages`, { body: text.trim(), docId: att || undefined }); setText(''); setAtt(''); await pull(); }
      catch (x) { setErr((x as Error).message); } finally { setSending(false); }
    }}>
      <label className="sr" htmlFor="mt">{t("Message")}</label>
      <textarea id="mt" rows={1} maxLength={2000} value={text} placeholder={t("Write a message")} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} />
      {s.docs.length > 0 && <><label className="sr" htmlFor="ma">{t("Attach a document")}</label><select id="ma" className="attach" value={att} onChange={e => setAtt(e.target.value)} title={t("Attach a document")}><option value="">{t("No attachment")}</option>{s.docs.map(d => <option key={d.id} value={d.id}>{d.title}</option>)}</select></>}
      <button className="small" disabled={sending || !text.trim()}>{t("Send")}</button>
    </form>
    {att && <p className="muted small-t">{t("Only people who can already open this document will see it. Attaching does not share it.")}</p>}
    <Err e={err} />
  </section>;
}

// ================= mobile "More" page =================
export function More(p: P) {
  const items: [Parameters<P['go']>[0], string, string, string][] = [
    ['plan', t('Plan'), I.plan, t('Net worth, budgets, savings, loans, income')], ['family', t('Family'), I.family, t('Members, roles, tasks, calendar')], ['assets', t('Assets'), I.asset, t('Land, house, vehicles, livestock')],
    ['library', t('Documents'), I.doc, t('IDs, titles, certificates, with expiry reminders')], ['ledger', t('Ledger & audit'), I.ledger, t('Every entry, and who did what')], ['profile', t('My profile'), I.user, t('Name, password, sign out')]];
  return <><h1>{t("More")}</h1><section className="card">{items.map(([k, l, d, sub]) => <button key={k} className="row rowbtn" onClick={() => p.go(k)}><Icon d={d} /><span className="grow"><span className="t">{l}</span><span className="s">{sub}</span></span><span aria-hidden="true">›</span></button>)}</section></>;
}