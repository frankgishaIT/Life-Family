// Release 0.6: no accidental twin families, rename, and deleting only an empty family.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app';

const ORIGIN = 'http://localhost:18086';
let app: ReturnType<typeof createApp>;
before(() => new Promise<void>(r => { app = createApp({ dbFile: join(mkdtempSync(join(tmpdir(), 'lfe6-')), 'app.db'), publicOrigin: ORIGIN, staticDir: '/nonexistent', port: 18086, secureCookies: false, trustProxy: false }); app.server.listen(18086, r); }));
after(() => new Promise<void>(r => app.server.close(() => r())));
const jar: Record<string, string> = {};
async function call(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(ORIGIN + path, { method, headers: { origin: ORIGIN, 'x-lfe': '1', 'content-type': 'application/json', ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const c = r.headers.get('set-cookie'); if (c) jar[who] = c.split(';')[0];
  return { status: r.status, body: await r.json() as any };
}

test('a second family with the same name needs a yes', async () => {
  await call('frank', 'POST', '/api/auth/signup', { name: 'Frank', email: 'f@x.com', password: 'long enough password' });
  let r = await call('frank', 'POST', '/api/families', { name: 'Frank family' }); assert.equal(r.body.families.length, 1);
  r = await call('frank', 'POST', '/api/families', { name: 'frank FAMILY' }); assert.equal(r.status, 409);
  assert.equal((await call('frank', 'GET', '/api/state')).body.families.length, 1);
  r = await call('frank', 'POST', '/api/families', { name: 'Frank family', confirm: true }); assert.equal(r.body.families.length, 2);
  r = await call('frank', 'POST', '/api/families', { name: 'Another family' }); assert.equal(r.status, 200);
});

test('rename: administrators only', async () => {
  const s = (await call('frank', 'GET', '/api/state')).body, fid = s.families[0].id;
  await call('eric', 'POST', '/api/auth/signup', { name: 'Eric', email: 'e@x.com', password: 'long enough password' });
  const inv = (await call('frank', 'POST', `/api/families/${fid}/invites`, { role: 'coadmin' })).body; await call('eric', 'POST', '/api/invites/accept', { code: inv.code });
  assert.equal((await call('eric', 'PATCH', `/api/families/${fid}`, { name: 'Taken over' })).status, 403);
  const r = await call('frank', 'PATCH', `/api/families/${fid}`, { name: 'Gisha family' });
  assert.equal(r.body.families.find((f: any) => f.id === fid).name, 'Gisha family');
  assert.equal((await call('eric', 'GET', '/api/state')).body.families.find((f: any) => f.id === fid).name, 'Gisha family');
});

test('delete: only an empty family, with no one else in it; its audit lines stay', async () => {
  const s = (await call('frank', 'GET', '/api/state')).body;
  const withMember = s.families.find((f: any) => f.name === 'Gisha family').id;
  const twin = s.families.find((f: any) => f.name === 'Frank family').id;
  const other = s.families.find((f: any) => f.name === 'Another family').id;
  assert.equal((await call('frank', 'DELETE', `/api/families/${withMember}`)).status, 409); // Eric is still in it
  assert.equal((await call('eric', 'DELETE', `/api/families/${withMember}`)).status, 403); // co-admin cannot
  // a family with an account cannot be deleted
  await call('frank', 'POST', '/api/accounts', { name: 'Pool', type: 'Cash', provider: '', owner: other, currency: 'RWF', opening: 0 });
  const blocked = await call('frank', 'DELETE', `/api/families/${other}`);
  assert.equal(blocked.status, 409); assert.match(blocked.body.error, /accounts/);
  // a family with a message cannot be deleted either
  const conv = (await call('frank', 'GET', '/api/conversations')).body.find((c: any) => c.familyId === twin);
  await call('frank', 'POST', `/api/conversations/${conv.id}/messages`, { body: 'hello' });
  assert.match((await call('frank', 'DELETE', `/api/families/${twin}`)).body.error, /messages/);
  // an empty family goes
  const empty = (await call('frank', 'POST', '/api/families', { name: 'Empty one' })).body.families.find((f: any) => f.name === 'Empty one').id;
  await call('frank', 'POST', `/api/families/${empty}/invites`, { role: 'adult' });
  const r = await call('frank', 'DELETE', `/api/families/${empty}`);
  assert.equal(r.status, 200); assert.ok(!r.body.families.some((f: any) => f.id === empty));
  assert.ok(r.body.audit.some((a: any) => a.action === 'Deleted family' && a.detail === 'Empty one'));
  assert.ok(app.store.get('SELECT deleted_at FROM families WHERE id = ?', empty)!.deleted_at); // kept, hidden
  assert.equal(app.store.get('SELECT COUNT(*) n FROM invites WHERE family_id = ?', empty)!.n, 0);
  assert.equal((await call('frank', 'PATCH', `/api/families/${empty}`, { name: 'Back?' })).status, 403);
  // its name is free again
  assert.equal((await call('frank', 'POST', '/api/families', { name: 'Empty one' })).status, 200);
});