// Release 0.2: assets, document library, messages. Real server, fresh database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app';

const ORIGIN = 'http://localhost:18082';
let app: ReturnType<typeof createApp>;
before(() => new Promise<void>(r => { app = createApp({ dbFile: join(mkdtempSync(join(tmpdir(), 'lfe2-')), 'app.db'), publicOrigin: ORIGIN, staticDir: '/nonexistent', port: 18082, secureCookies: false, trustProxy: false }); app.server.listen(18082, r); }));
after(() => new Promise<void>(r => app.server.close(() => r())));

const jar: Record<string, string> = {};
async function call(who: string, method: string, path: string, body?: unknown, raw?: { type: string; name: string; data: Buffer }) {
  const r = await fetch(ORIGIN + path, { method, headers: { origin: ORIGIN, 'x-lfe': '1', ...(jar[who] ? { cookie: jar[who] } : {}),
    ...(raw ? { 'content-type': raw.type, 'x-file-name': encodeURIComponent(raw.name) } : { 'content-type': 'application/json' }) },
    body: raw ? new Uint8Array(raw.data) : body === undefined ? undefined : JSON.stringify(body) });
  const c = r.headers.get('set-cookie'); if (c) jar[who] = c.split(';')[0];
  const isJson = (r.headers.get('content-type') || '').includes('json');
  return { status: r.status, body: isJson ? await r.json() : Buffer.from(await r.arrayBuffer()), headers: r.headers };
}
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
const ids: Record<string, string> = {};
let fam = '', mug = '';

test('set up two families', async () => {
  for (const n of ['Aline', 'Eric', 'Grace', 'Keza', 'Josephine']) { const r = await call(n, 'POST', '/api/auth/signup', { name: n, email: `${n}@x.com`, password: 'long enough password' }); ids[n] = r.body.me.id; }
  fam = (await call('Aline', 'POST', '/api/families', { name: 'Uwase family' })).body.families[0].id;
  for (const [n, role] of [['Eric', 'adult'], ['Grace', 'helper'], ['Keza', 'child']]) { const inv = (await call('Aline', 'POST', `/api/families/${fam}/invites`, { role })).body; await call(n, 'POST', '/api/invites/accept', { code: inv.code }); }
  mug = (await call('Josephine', 'POST', '/api/families', { name: 'Mugisha family' })).body.families[0].id;
});

test('assets: joint shares must add to 100, each sees only their share, history is append-only', async () => {
  const bad = await call('Aline', 'POST', '/api/assets', { name: 'Plot', category: 'Land', currency: 'RWF', owners: [{ kind: 'person', id: ids.Aline, pct: 60 }, { kind: 'person', id: ids.Eric, pct: 30 }] });
  assert.equal(bad.status, 400); assert.match(bad.body.error, /100%/);
  assert.equal((await call('Aline', 'POST', '/api/assets', { name: 'X', category: 'Land', currency: 'RWF', owners: [{ kind: 'person', id: ids.Josephine, pct: 100 }] })).status, 400);
  let s = (await call('Aline', 'POST', '/api/assets', { name: 'Plot in Kacyiru', category: 'Land', currency: 'RWF', acquiredDate: '2019-01-15', acquiredPrice: 15000000, value: 20000000,
    details: { District: 'Gasabo', Sector: 'Kacyiru', 'Parcel number (UPI)': '1/02/03/04/567', Hack: 'ignored' }, owners: [{ kind: 'person', id: ids.Aline, pct: 60 }, { kind: 'person', id: ids.Eric, pct: 40 }] })).body;
  const plot = s.assets[0];
  assert.equal(plot.details.Hack, undefined); assert.equal(plot.details.District, 'Gasabo');
  assert.equal(plot.valuations.length, 1); assert.equal(plot.events.length, 1);
  assert.equal((await call('Eric', 'GET', '/api/state')).body.assets[0].why, 'You own 40%');
  assert.equal((await call('Grace', 'GET', '/api/state')).body.assets.length, 0);
  // family-owned: only administrators may record; helper and child do not see it
  assert.equal((await call('Eric', 'POST', '/api/assets', { name: 'Cows', category: 'Livestock', currency: 'RWF', owners: [{ kind: 'family', id: fam, pct: 100 }] })).status, 403);
  s = (await call('Aline', 'POST', '/api/assets', { name: 'Dairy cows', category: 'Livestock', currency: 'RWF', value: 1600000, owners: [{ kind: 'family', id: fam, pct: 100 }] })).body;
  const cows = s.assets.find((a: any) => a.name === 'Dairy cows');
  const eric = (await call('Eric', 'GET', '/api/state')).body;
  assert.ok(eric.assets.some((a: any) => a.id === cows.id && a.canEdit === false));
  assert.equal((await call('Keza', 'GET', '/api/state')).body.assets.length, 0);
  assert.equal((await call('Eric', 'POST', `/api/assets/${cows.id}/valuations`, { date: '2026-01-01', value: 1, method: 'x', source: 'y', status: 'estimate' })).status, 403);
  // co-owner adds a valuation and corrects an event
  assert.equal((await call('Eric', 'POST', `/api/assets/${plot.id}/valuations`, { date: '2026-03-10', value: 21000000, method: 'Professional valuation', source: 'Valuer', status: 'estimate' })).status, 200);
  assert.equal((await call('Eric', 'POST', `/api/assets/${plot.id}/valuations`, { date: '2099-01-01', value: 1, method: 'x', source: 'y', status: 'estimate' })).status, 400);
  assert.equal((await call('Eric', 'POST', `/api/assets/${plot.id}/events`, { date: '2026-03-11', title: 'Boundary fixed', corrects: plot.events[0].id })).status, 200);
  assert.throws(() => app.store.run('DELETE FROM asset_valuations'), /append-only/);
  assert.throws(() => app.store.run("UPDATE asset_events SET title = 'x'"), /append-only/);
});

test('library: personal documents private, family library by role, files checked and logged', async () => {
  // a personal document, with a real PDF
  const d = (await call('Aline', 'POST', '/api/documents', { title: 'National ID', category: 'Identity', owner: 'me', expires: '2028-03-01' })).body;
  assert.equal((await call('Aline', 'POST', `/api/documents/${d.id}/versions`, undefined, { type: 'application/pdf', name: 'id card.pdf', data: PDF })).status, 200);
  // a program renamed as a PDF is refused; an unknown type is refused
  assert.equal((await call('Aline', 'POST', `/api/documents/${d.id}/versions`, undefined, { type: 'application/pdf', name: 'x.pdf', data: Buffer.from('MZ\x90\x00 this is an exe') })).status, 415);
  assert.equal((await call('Aline', 'POST', `/api/documents/${d.id}/versions`, undefined, { type: 'application/x-msdownload', name: 'x.exe', data: Buffer.from('MZ') })).status, 415);
  assert.equal((await call('Aline', 'POST', `/api/documents/${d.id}/versions`, undefined, { type: 'application/pdf', name: 'big.pdf', data: Buffer.concat([PDF, Buffer.alloc(11 * 1024 * 1024)]) })).status, 413);
  const st = (await call('Aline', 'GET', '/api/state')).body;
  const vid = st.docs.find((x: any) => x.id === d.id).versions[0].id;
  // Eric (spouse, adult) cannot see or download it
  assert.ok(!(await call('Eric', 'GET', '/api/state')).body.docs.some((x: any) => x.id === d.id));
  assert.equal((await call('Eric', 'GET', `/api/files/${vid}`)).status, 404);
  // shared view-only: can preview, cannot download
  await call('Aline', 'POST', `/api/documents/${d.id}/share`, { personId: ids.Eric, download: false });
  assert.equal((await call('Eric', 'GET', `/api/files/${vid}`)).status, 403);
  const inline = await call('Eric', 'GET', `/api/files/${vid}?inline=1`);
  assert.equal(inline.status, 200); assert.ok((inline.body as Buffer).equals(PDF));
  assert.equal(inline.headers.get('x-content-type-options'), 'nosniff');
  const dl = await call('Aline', 'GET', `/api/files/${vid}`);
  assert.match(dl.headers.get('content-disposition') || '', /attachment; filename\*=UTF-8''id%20card\.pdf/);
  const log = (await call('Aline', 'GET', `/api/documents/${d.id}/access`)).body;
  assert.ok(log.some((l: any) => l.who === 'Eric' && /Viewed/.test(l.action)));
  assert.equal((await call('Eric', 'GET', `/api/documents/${d.id}/access`)).status, 403);
  // family library: adults add, helper and child cannot see, the uploader may add versions, admin manages
  assert.equal((await call('Grace', 'POST', '/api/documents', { title: 'Receipt', category: 'Financial', owner: fam })).status, 403);
  const fd = (await call('Eric', 'POST', '/api/documents', { title: 'Land title', category: 'Land and property', owner: fam })).body;
  assert.equal((await call('Eric', 'POST', `/api/documents/${fd.id}/versions`, undefined, { type: 'application/pdf', name: 'title.pdf', data: PDF })).status, 200);
  assert.ok((await call('Aline', 'GET', '/api/state')).body.docs.find((x: any) => x.id === fd.id).access.manage);
  assert.ok(!(await call('Grace', 'GET', '/api/state')).body.docs.some((x: any) => x.id === fd.id));
  assert.ok(!(await call('Keza', 'GET', '/api/state')).body.docs.some((x: any) => x.id === fd.id));
  assert.ok(!(await call('Josephine', 'GET', '/api/state')).body.docs.some((x: any) => x.id === fd.id));
  assert.equal((await call('Eric', 'POST', `/api/documents/${fd.id}/archive`)).status, 403);
  assert.equal((await call('Aline', 'POST', `/api/documents/${fd.id}/archive`)).status, 200);
  assert.ok(!(await call('Eric', 'GET', '/api/state')).body.docs.some((x: any) => x.id === fd.id));
  assert.throws(() => app.store.run('DELETE FROM doc_versions'), /append-only/);
});

test('messages: family chat for members, private chats stay private, links never grant access', async () => {
  const conv = (await call('Aline', 'GET', '/api/conversations')).body;
  const fc = conv.find((c: any) => c.kind === 'family'); assert.equal(fc.title, 'Uwase family');
  assert.equal((await call('Aline', 'POST', `/api/conversations/${fc.id}/messages`, { body: 'Dinner at 7 tonight' })).status, 200);
  const g = (await call('Grace', 'GET', '/api/conversations')).body.find((c: any) => c.id === fc.id);
  assert.equal(g.unread, 1);
  assert.equal((await call('Grace', 'GET', `/api/conversations/${fc.id}/messages`)).body.messages[0].body, 'Dinner at 7 tonight');
  assert.equal((await call('Grace', 'GET', '/api/conversations')).body.find((c: any) => c.id === fc.id).unread, 0);
  assert.equal((await call('Josephine', 'GET', `/api/conversations/${fc.id}/messages`)).status, 404);
  // private chat between Eric and Grace: the family administrator cannot open it
  const dm = (await call('Eric', 'POST', '/api/conversations/direct', { personId: ids.Grace })).body;
  assert.equal((await call('Grace', 'POST', '/api/conversations/direct', { personId: ids.Eric })).body.id, dm.id);
  await call('Eric', 'POST', `/api/conversations/${dm.id}/messages`, { body: 'Can you buy bread?' });
  assert.equal((await call('Aline', 'GET', `/api/conversations/${dm.id}/messages`)).status, 404);
  assert.ok(!(await call('Aline', 'GET', '/api/conversations')).body.some((c: any) => c.id === dm.id));
  assert.equal((await call('Eric', 'POST', '/api/conversations/direct', { personId: ids.Josephine })).status, 400);
  // attaching a document Aline can open; Grace sees the message but not the document
  const d = (await call('Aline', 'GET', '/api/state')).body.docs.find((x: any) => x.title === 'National ID');
  await call('Aline', 'POST', `/api/conversations/${fc.id}/messages`, { body: 'My ID, for the school form', docId: d.id });
  const msgs = (await call('Grace', 'GET', `/api/conversations/${fc.id}/messages`)).body.messages;
  assert.deepEqual(msgs[msgs.length - 1].doc, { id: null, title: 'A document you do not have access to' });
  assert.equal((await call('Grace', 'POST', `/api/conversations/${fc.id}/messages`, { body: 'x', docId: d.id })).status, 400);
  assert.equal((await call('Aline', 'POST', `/api/conversations/${fc.id}/messages`, { body: '' })).status, 400);
  assert.throws(() => app.store.run("UPDATE messages SET body = 'edited'"), /append-only/);
});

test('backup copies the database and the files', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'lfe-bk-')), 'app.db');
  app.store.backup(dir);
  assert.ok(readdirSync(app.filesDir).length >= 2);
});
