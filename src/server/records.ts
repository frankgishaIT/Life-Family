// Release 0.2 endpoints: assets, document library with file storage, and messages.
import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Store } from './db';
import { Ctx, Body, fail, str, optStr, date, oneOf, today, RESPONDED } from './app';
import * as R from '../shared/rules';
import * as X from '../shared/records';

type On = (method: string, path: string, fn: (c: Ctx) => unknown, raw?: boolean) => void;
interface Deps { on: On; store: Store; need: (u: string | null) => string; view: (u: string) => unknown; filesDir: string }

export function registerRecords({ on, store, need, view, filesDir }: Deps) {
  mkdirSync(filesDir, { recursive: true });
  const now = () => new Date().toISOString();
  const int = (b: Body, k: string, min = 0) => { const v = Number(b[k]); if (!Number.isSafeInteger(v) || v < min) fail(400, `${k} must be a whole number of at least ${min}.`); return v; };

  // ---------- loading ----------
  function assets(): X.Asset[] {
    const shares = store.all('SELECT * FROM asset_shares'), vals = store.all('SELECT * FROM asset_valuations ORDER BY date, at'), evs = store.all('SELECT * FROM asset_events ORDER BY date, at');
    return store.all('SELECT * FROM assets ORDER BY created_at').map(r => ({
      id: String(r.id), name: String(r.name), category: r.category as X.AssetCategory, currency: r.currency as R.Currency, details: JSON.parse(String(r.details || '{}')),
      acquired: r.acquired_date ? { date: String(r.acquired_date), price: Number(r.acquired_price || 0), method: String(r.acquired_method || 'Purchase') } : undefined,
      status: r.status as X.Asset['status'], createdBy: String(r.created_by),
      shares: shares.filter(s => s.asset_id === r.id).map(s => ({ owner: { kind: s.owner_kind as 'person' | 'family', id: String(s.owner_id) }, pct: Number(s.pct) })),
      valuations: vals.filter(v => v.asset_id === r.id).map(v => ({ id: String(v.id), date: String(v.date), value: Number(v.value), method: String(v.method), source: String(v.source), status: v.status as 'estimate' | 'actual', by: String(v.by_id), at: String(v.at) })),
      events: evs.filter(e => e.asset_id === r.id).map(e => ({ id: String(e.id), date: String(e.date), title: String(e.title), detail: String(e.detail), corrects: (e.corrects as string) || undefined, by: String(e.by_id), at: String(e.at) })),
    }));
  }
  function docs(): X.Doc[] {
    const grants = store.all('SELECT * FROM doc_grants');
    return store.all('SELECT * FROM documents ORDER BY created_at DESC').map(r => ({
      id: String(r.id), title: String(r.title), category: String(r.category), owner: { kind: r.owner_kind as 'person' | 'family', id: String(r.owner_id) },
      personId: (r.person_id as string) || undefined, assetId: (r.asset_id as string) || undefined, issued: (r.issued as string) || undefined, expires: (r.expires as string) || undefined,
      notes: String(r.notes || ''), createdBy: String(r.created_by), archived: !!r.archived_at,
      grants: grants.filter(g => g.doc_id === r.id).map(g => ({ personId: String(g.grantee_id), download: !!g.download })),
    }));
  }
  const versionsOf = (docId: string) => store.all('SELECT id, v, file_name, size, mime, uploaded_by, uploaded_at FROM doc_versions WHERE doc_id = ? ORDER BY v DESC', docId)
    .map(v => ({ id: String(v.id), v: Number(v.v), fileName: String(v.file_name), size: Number(v.size), mime: String(v.mime), by: String(v.uploaded_by), at: String(v.uploaded_at) }));
  function conversations(c: R.Core, uid: string): X.Conversation[] {
    // every family gets its chat the first time someone in it looks
    for (const m of c.memberships.filter(m => m.personId === uid))
      store.run("INSERT OR IGNORE INTO conversations (id, kind, family_id, created_at) VALUES (?, 'family', ?, ?)", randomUUID(), m.familyId, now());
    return store.all('SELECT * FROM conversations').map(r => ({ id: String(r.id), kind: r.kind as 'family' | 'direct', familyId: (r.family_id as string) || undefined, a: (r.a_id as string) || undefined, b: (r.b_id as string) || undefined }))
      .filter(cv => X.canUseConversation(c, uid, cv));
  }

  // ---------- what one person sees (added to the main state) ----------
  function recordsView(c: R.Core, uid: string) {
    const all = assets(), ds = docs();
    const myAssets = all.filter(a => X.canViewAsset(c, uid, a).ok);
    const myDocs = ds.filter(d => !d.archived && X.docAccess(c, uid, d, all).view);
    const convs = conversations(c, uid);
    let unread = 0;
    for (const cv of convs) { const last = store.get('SELECT last_id FROM reads WHERE user_id = ? AND conv_id = ?', uid, cv.id); unread += Number(store.get('SELECT COUNT(*) n FROM messages WHERE conv_id = ? AND id > ? AND sender_id != ?', cv.id, Number(last?.last_id || 0), uid)?.n || 0); }
    return {
      assets: myAssets.map(a => ({ ...a, why: X.canViewAsset(c, uid, a).why, canEdit: X.canEditAsset(c, uid, a) })),
      docs: myDocs.map(d => ({ ...d, grants: d.owner.kind === 'person' && d.owner.id === uid ? d.grants : [], access: X.docAccess(c, uid, d, all), versions: versionsOf(d.id) })),
      unread,
    };
  }

  // ================= assets =================
  on('POST', '/api/assets', ({ uid, body }) => {
    const u = need(uid), c = store.core();
    const name = str(body, 'name', 80), category = oneOf(body, 'category', X.ASSET_CATEGORIES), currency = oneOf(body, 'currency', R.CURRENCIES);
    const raw = Array.isArray(body.owners) ? body.owners as Body[] : [];
    const shares: X.Share[] = raw.map(o => ({ owner: { kind: o.kind === 'family' ? 'family' : 'person', id: String(o.id || '') }, pct: Number(o.pct) }));
    const bad = X.validShares(shares); if (bad) fail(400, bad);
    for (const s of shares) {
      if (s.owner.kind === 'family' && !R.canManageFamily(c, u, s.owner.id)) fail(403, 'Only a family administrator can record an asset as family-owned.');
      if (s.owner.kind === 'person' && s.owner.id !== u && !X.shareAFamily(c, u, s.owner.id)) fail(400, 'Joint owners must be in one of your families.');
    }
    if (!shares.some(s => s.owner.kind === 'person' ? s.owner.id === u : R.canManageFamily(c, u, s.owner.id))) fail(403, 'You can record only assets you own, or your family owns.');
    const details: Record<string, string> = {};
    const d = (body.details && typeof body.details === 'object' ? body.details : {}) as Body;
    for (const k of X.ASSET_FIELDS[category]) { const v = typeof d[k] === 'string' ? (d[k] as string).trim().slice(0, 120) : ''; if (v) details[k] = v; }
    const acqDate = optStr(body, 'acquiredDate', 10) ? date(body, 'acquiredDate') : undefined;
    const price = body.acquiredPrice === undefined || body.acquiredPrice === '' ? undefined : int(body, 'acquiredPrice');
    const id = randomUUID(), at = now();
    store.tx(() => {
      store.run('INSERT INTO assets (id, name, category, currency, details, acquired_date, acquired_price, acquired_method, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, name, category, currency, JSON.stringify(details), acqDate || null, price ?? null, optStr(body, 'acquiredMethod', 40) || 'Purchase', u, at);
      for (const s of shares) store.run('INSERT INTO asset_shares (asset_id, owner_kind, owner_id, pct) VALUES (?, ?, ?, ?)', id, s.owner.kind, s.owner.id, s.pct);
      store.run('INSERT INTO asset_events (id, asset_id, date, title, detail, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?)', randomUUID(), id, acqDate || today(), 'Recorded in the app',
        shares.map(s => `${s.owner.kind === 'person' ? c.people.find(p => p.id === s.owner.id)?.name : c.families.find(f => f.id === s.owner.id)?.name} ${s.pct}%`).join(', '), u, at);
      if (body.value !== undefined && body.value !== '') store.run('INSERT INTO asset_valuations (id, asset_id, date, value, method, source, status, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        randomUUID(), id, today(), int(body, 'value'), 'Owner estimate', 'Entered when recorded', 'estimate', u, at);
      store.audit(u, shares.find(s => s.owner.kind === 'family')?.owner.id ?? null, 'Recorded asset', `${name} (${category})`);
    });
    return view(u);
  });
  const editable = (u: string, id: string) => { const c = store.core(), a = assets().find(x => x.id === id); if (!a || !X.canViewAsset(c, u, a).ok) fail(404, 'Asset not found.'); if (!X.canEditAsset(c, u, a!)) fail(403, 'Only its owners, or family administrators for a family asset, can change this.'); return { c, a: a! }; };
  on('POST', '/api/assets/:id/valuations', ({ uid, body, params: [id] }) => {
    const u = need(uid), { a } = editable(u, id);
    const d = date(body, 'date'); if (d > today()) fail(400, 'A valuation cannot be dated in the future.');
    const status = oneOf(body, 'status', ['estimate', 'actual'] as const);
    store.tx(() => {
      store.run('INSERT INTO asset_valuations (id, asset_id, date, value, method, source, status, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), id, d, int(body, 'value', 1), str(body, 'method', 60), str(body, 'source', 100), status, u, now());
      store.audit(u, a.shares.find(s => s.owner.kind === 'family')?.owner.id ?? null, 'Added valuation', `${a.name}: ${R.fmt(Number(body.value), a.currency)} (${status})`);
    });
    return view(u);
  });
  on('POST', '/api/assets/:id/events', ({ uid, body, params: [id] }) => {
    const u = need(uid), { a } = editable(u, id);
    const corrects = optStr(body, 'corrects', 64);
    if (corrects && !a.events.some(e => e.id === corrects)) fail(400, 'The entry being corrected is not in this history.');
    const title = str(body, 'title', 100);
    store.tx(() => {
      store.run('INSERT INTO asset_events (id, asset_id, date, title, detail, corrects, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), id, date(body, 'date'), title, optStr(body, 'detail', 300) || '', corrects || null, u, now());
      store.audit(u, a.shares.find(s => s.owner.kind === 'family')?.owner.id ?? null, corrects ? 'Corrected asset history' : 'Added asset event', `${a.name}: ${title}`);
    });
    return view(u);
  });

  // ================= document library =================
  const docFor = (u: string, id: string) => { const c = store.core(), all = assets(), d = docs().find(x => x.id === id && !x.archived); if (!d) fail(404, 'Document not found.'); const acc = X.docAccess(c, u, d!, all); if (!acc.view) fail(404, 'Document not found.'); return { c, d: d!, acc }; };
  const logDoc = (docId: string, by: string, action: string) => store.run('INSERT INTO doc_access (doc_id, by_id, action, at) VALUES (?, ?, ?, ?)', docId, by, action, now());
  on('POST', '/api/documents', ({ uid, body }) => {
    const u = need(uid), c = store.core(), all = assets();
    const ownerSel = str(body, 'owner', 64), owner: R.Owner = ownerSel === 'me' ? { kind: 'person', id: u } : { kind: 'family', id: ownerSel };
    if (owner.kind === 'family' && !X.canAddToLibrary(c, u, owner.id)) fail(403, 'Your role in this family cannot add to its library.');
    const title = str(body, 'title', 120), category = oneOf(body, 'category', X.DOC_CATEGORIES);
    const personId = optStr(body, 'personId', 64); if (personId && personId !== u && !X.shareAFamily(c, u, personId)) fail(400, 'That person is not in your families.');
    const assetId = optStr(body, 'assetId', 64); if (assetId && !all.some(a => a.id === assetId && X.canViewAsset(c, u, a).ok)) fail(400, 'That asset is not one you can see.');
    const issued = optStr(body, 'issued', 10) ? date(body, 'issued') : undefined, expires = optStr(body, 'expires', 10) ? date(body, 'expires') : undefined;
    if (issued && expires && expires < issued) fail(400, 'The expiry date is before the issue date.');
    const id = randomUUID();
    store.tx(() => {
      store.run('INSERT INTO documents (id, title, category, owner_kind, owner_id, person_id, asset_id, issued, expires, notes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        id, title, category, owner.kind, owner.id, personId || null, assetId || null, issued || null, expires || null, optStr(body, 'notes', 500) || '', u, now());
      store.audit(u, owner.kind === 'family' ? owner.id : null, 'Added document', title);
    });
    return { id };
  });
  on('POST', '/api/documents/:id/versions', async ({ uid, req, params: [id] }) => {
    const u = need(uid), { d, acc } = docFor(u, id);
    if (!acc.upload) fail(403, 'You can open this document but not upload a new version.');
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
    if (!X.ALLOWED_TYPES[mime]) fail(415, 'Upload a PDF, a photo (JPEG, PNG, WebP), a Word or Excel file, or a text file.');
    const name = decodeURIComponent(String(req.headers['x-file-name'] || 'file')).replace(/[\\/\r\n"]/g, '_').slice(0, 120) || 'file';
    const declared = Number(req.headers['content-length'] || 0); if (declared > X.MAX_FILE_BYTES) fail(413, 'Files can be up to 10 MB.');
    const chunks: Buffer[] = []; let size = 0;
    for await (const ch of req) { size += (ch as Buffer).length; if (size > X.MAX_FILE_BYTES) fail(413, 'Files can be up to 10 MB.'); chunks.push(ch as Buffer); }
    const buf = Buffer.concat(chunks);
    if (!buf.length) fail(400, 'The file is empty.');
    if (!X.sniffOk(mime, buf.subarray(0, 512))) fail(415, 'The file does not look like the type it claims to be.');
    const vid = randomUUID(), v = Number(store.get('SELECT COALESCE(MAX(v), 0) + 1 AS n FROM doc_versions WHERE doc_id = ?', id)!.n);
    writeFileSync(join(filesDir, vid), buf, { flag: 'wx' });
    store.tx(() => {
      store.run('INSERT INTO doc_versions (id, doc_id, v, file_name, size, mime, sha256, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', vid, id, v, name, buf.length, mime, createHash('sha256').update(buf).digest('hex'), u, now());
      logDoc(id, u, `Uploaded version ${v}`);
      store.audit(u, d.owner.kind === 'family' ? d.owner.id : null, 'Uploaded file', `${d.title}, version ${v}`);
    });
    return view(u);
  }, true);
  on('GET', '/api/files/:vid', ({ uid, res, params: [vid], query }) => {
    const u = need(uid), row = store.get('SELECT * FROM doc_versions WHERE id = ?', vid); if (!row) fail(404, 'File not found.');
    const { acc } = docFor(u, String(row!.doc_id));
    const inline = query.get('inline') === '1' && /^(image\/|application\/pdf)/.test(String(row!.mime));
    if (!inline && !acc.download) fail(403, 'You may view this document but not download it.');
    const path = join(filesDir, vid); if (!existsSync(path)) fail(404, 'The file is missing from storage. Restore it from a backup.');
    logDoc(String(row!.doc_id), u, inline ? `Viewed version ${row!.v}` : `Downloaded version ${row!.v}`);
    res.writeHead(200, { 'Content-Type': String(row!.mime), 'Content-Length': statSync(path).size, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(String(row!.file_name))}`,
      'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'" });
    res.end(readFileSync(path));
    return RESPONDED;
  });
  on('GET', '/api/documents/:id/access', ({ uid, params: [id] }) => {
    const u = need(uid), { c, d, acc } = docFor(u, id); if (!acc.manage) fail(403, 'Only the owner sees who opened it.');
    return store.all('SELECT by_id, action, at FROM doc_access WHERE doc_id = ? ORDER BY id DESC LIMIT 50', d.id).map(r => ({ who: c.people.find(p => p.id === r.by_id)?.name ?? 'Someone', action: r.action, at: r.at }));
  });
  on('POST', '/api/documents/:id/share', ({ uid, body, params: [id] }) => {
    const u = need(uid), { c, d } = docFor(u, id);
    if (d.owner.kind !== 'person' || d.owner.id !== u) fail(403, 'Only the owner shares a personal document. Family library documents are already shared with the family.');
    const to = str(body, 'personId', 64); if (to === u || !X.shareAFamily(c, u, to)) fail(400, 'You can share only with people in your families.');
    store.tx(() => { store.run('INSERT OR REPLACE INTO doc_grants (doc_id, grantee_id, download, granted_by, created_at) VALUES (?, ?, ?, ?, ?)', id, to, body.download ? 1 : 0, u, now()); logDoc(id, u, `Shared with ${c.people.find(p => p.id === to)?.name}`); });
    return view(u);
  });
  on('DELETE', '/api/documents/:id/share/:pid', ({ uid, params: [id, pid] }) => {
    const u = need(uid), { c, d } = docFor(u, id); if (d.owner.kind !== 'person' || d.owner.id !== u) fail(403, 'Only the owner can stop sharing.');
    store.tx(() => { store.run('DELETE FROM doc_grants WHERE doc_id = ? AND grantee_id = ?', id, pid); logDoc(id, u, `Stopped sharing with ${c.people.find(p => p.id === pid)?.name}`); });
    return view(u);
  });
  on('POST', '/api/documents/:id/archive', ({ uid, params: [id] }) => {
    const u = need(uid), { d, acc } = docFor(u, id); if (!acc.manage) fail(403, 'Only the owner or a family administrator can remove it.');
    store.tx(() => { store.run('UPDATE documents SET archived_at = ? WHERE id = ?', now(), id); logDoc(id, u, 'Removed from the library'); store.audit(u, d.owner.kind === 'family' ? d.owner.id : null, 'Removed document', d.title); });
    return view(u);
  });

  // ================= messages =================
  const sent = new Map<string, number[]>();
  const convTitle = (c: R.Core, uid: string, cv: X.Conversation) => cv.kind === 'family' ? c.families.find(f => f.id === cv.familyId)?.name ?? 'Family' : c.people.find(p => p.id === (cv.a === uid ? cv.b : cv.a))?.name ?? 'Someone';
  on('GET', '/api/conversations', ({ uid }) => {
    const u = need(uid), c = store.core();
    return conversations(c, u).map(cv => {
      const last = store.get('SELECT id, sender_id, body, created_at FROM messages WHERE conv_id = ? ORDER BY id DESC LIMIT 1', cv.id);
      const read = Number(store.get('SELECT last_id FROM reads WHERE user_id = ? AND conv_id = ?', u, cv.id)?.last_id || 0);
      return { ...cv, title: convTitle(c, u, cv), unread: Number(store.get('SELECT COUNT(*) n FROM messages WHERE conv_id = ? AND id > ? AND sender_id != ?', cv.id, read, u)?.n || 0),
        last: last ? { by: c.people.find(p => p.id === last.sender_id)?.name ?? '', body: String(last.body).slice(0, 80), at: String(last.created_at) } : null };
    }).sort((a, b) => (b.last?.at || '').localeCompare(a.last?.at || ''));
  });
  on('POST', '/api/conversations/direct', ({ uid, body }) => {
    const u = need(uid), c = store.core(), to = str(body, 'personId', 64);
    if (to === u || !X.shareAFamily(c, u, to)) fail(400, 'You can message only people in your families.');
    const [a, b] = X.directKey(u, to);
    store.run("INSERT OR IGNORE INTO conversations (id, kind, a_id, b_id, created_at) VALUES (?, 'direct', ?, ?, ?)", randomUUID(), a, b, now());
    return { id: String(store.get("SELECT id FROM conversations WHERE kind = 'direct' AND a_id = ? AND b_id = ?", a, b)!.id) };
  });
  const convFor = (u: string, id: string) => { const c = store.core(), cv = conversations(c, u).find(x => x.id === id); if (!cv) fail(404, 'Conversation not found.'); return { c, cv: cv! }; };
  on('GET', '/api/conversations/:id/messages', ({ uid, params: [id], query }) => {
    const u = need(uid), { c, cv } = convFor(u, id), after = Math.max(0, Number(query.get('after')) || 0);
    const all = assets(), ds = docs();
    const rows = store.all('SELECT * FROM messages WHERE conv_id = ? AND id > ? ORDER BY id DESC LIMIT 200', id, after).reverse();
    if (rows.length) store.run('INSERT INTO reads (user_id, conv_id, last_id) VALUES (?, ?, ?) ON CONFLICT(user_id, conv_id) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)', u, id, Number(rows[rows.length - 1].id));
    return { title: convTitle(c, u, cv), kind: cv.kind, messages: rows.map(m => {
      const doc = m.doc_id ? ds.find(d => d.id === m.doc_id && !d.archived) : undefined;
      const canOpen = !!doc && X.docAccess(c, u, doc, all).view; // a link in a message never grants access by itself
      return { id: Number(m.id), by: String(m.sender_id), byName: c.people.find(p => p.id === m.sender_id)?.name ?? 'Someone', body: String(m.body), at: String(m.created_at),
        doc: m.doc_id ? (canOpen ? { id: doc!.id, title: doc!.title } : { id: null, title: 'A document you do not have access to' }) : null };
    }) };
  });
  on('POST', '/api/conversations/:id/messages', ({ uid, body, params: [id] }) => {
    const u = need(uid), { c } = convFor(u, id);
    const t = Date.now(), list = (sent.get(u) || []).filter(x => t - x < 60_000); if (list.length >= 30) fail(429, 'You are sending messages too fast. Wait a minute.');
    list.push(t); sent.set(u, list);
    const text = str(body, 'body', 2000);
    const docId = optStr(body, 'docId', 64);
    if (docId) { const d = docs().find(x => x.id === docId && !x.archived); if (!d || !X.docAccess(c, u, d, assets()).view) fail(400, 'You can attach only documents you can open.'); }
    const r = store.run('INSERT INTO messages (conv_id, sender_id, body, doc_id, created_at) VALUES (?, ?, ?, ?, ?)', id, u, text, docId || null, now());
    store.run('INSERT INTO reads (user_id, conv_id, last_id) VALUES (?, ?, ?) ON CONFLICT(user_id, conv_id) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)', u, id, Number(r.lastInsertRowid));
    return { ok: true, id: Number(r.lastInsertRowid) };
  });

  return { view: recordsView, assets };
}