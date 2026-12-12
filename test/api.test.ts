// API tests: sign-in, permissions and request protection, against a real server and a fresh database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app';

const ORIGIN = 'http://localhost:18081';
let app: ReturnType<typeof createApp>;
before(() => new Promise<void>(r => { app = createApp({ dbFile: join(mkdtempSync(join(tmpdir(), 'lfe-')), 'app.db'), publicOrigin: ORIGIN, staticDir: '/nonexistent', port: 18081, secureCookies: false, trustProxy: false }); app.server.listen(18081, r); }));
after(() => new Promise<void>(r => app.server.close(() => r())));

type Res = { status: number; body: any; cookie?: string };
async function call(method: string, path: string, body?: unknown, cookie?: string, headers: Record<string, string> = {}): Promise<Res> {
  const r = await fetch(ORIGIN + path, { method, headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-lfe': '1', ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = r.headers.get('set-cookie'); return { status: r.status, body: await r.json().catch(() => null), cookie: set ? set.split(';')[0] : undefined };
}
const users: Record<string, string> = {};
const signup = async (name: string) => { const r = await call('POST', '/api/auth/signup', { name, email: `${name.toLowerCase()}@example.com`, password: 'correct horse battery' }); assert.equal(r.status, 200, JSON.stringify(r.body)); users[name] = r.cookie!; return r.body; };
const state = async (n: string) => (await call('GET', '/api/state', undefined, users[n])).body;

test('sign up, sign in, wrong password, throttling', async () => {
  await signup('Aline');
  assert.equal((await call('POST', '/api/auth/signup', { name: 'A', email: 'aline@example.com', password: 'another long one' })).status, 409);
  assert.equal((await call('POST', '/api/auth/signup', { name: 'B', email: 'b@example.com', password: 'short' })).status, 400);
  const ok = await call('POST', '/api/auth/login', { email: 'ALINE@example.com', password: 'correct horse battery' });
  assert.equal(ok.status, 200); assert.ok(ok.cookie?.startsWith('lfe_session='));
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/auth/login', { email: 'aline@example.com', password: 'wrong' })).status, 401);
  assert.equal((await call('POST', '/api/auth/login', { email: 'aline@example.com', password: 'correct horse battery' })).status, 429);
  assert.equal((await call('GET', '/api/state')).status, 401);
});
test('cross-site requests are refused', async () => {
  assert.equal((await call('POST', '/api/families', { name: 'X' }, users.Aline, { origin: 'https://evil.example' })).status, 403);
  const r = await fetch(ORIGIN + '/api/families', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: users.Aline }, body: '{"name":"X"}' });
  assert.equal(r.status, 403);
  assert.equal((await call('POST', '/api/families', 'not an object', users.Aline)).status, 400);
});
test('family, invite, roles and money privacy', async () => {
  let s = (await call('POST', '/api/families', { name: 'Uwase family' }, users.Aline)).body;
  const fam = s.families[0].id;
  const inv = (await call('POST', `/api/families/${fam}/invites`, { role: 'adult' }, users.Aline)).body;
  assert.match(inv.code, /^[A-Z2-9]{8}$/);
  await signup('Eric'); await signup('Grace');
  assert.equal((await call('POST', `/api/families/${fam}/invites`, { role: 'adult' }, users.Eric)).status, 403);
  assert.equal((await call('POST', '/api/invites/accept', { code: inv.code }, users.Eric)).status, 200);
  assert.equal((await call('POST', '/api/invites/accept', { code: inv.code }, users.Grace)).status, 400); // single use
  const inv2 = (await call('POST', `/api/families/${fam}/invites`, { role: 'helper' }, users.Aline)).body;
  await call('POST', '/api/invites/accept', { code: inv2.code.toLowerCase() }, users.Grace);

  s = (await call('POST', '/api/accounts', { name: 'Bank of Kigali', type: 'Current account', currency: 'RWF', owner: 'me', opening: 600000 }, users.Aline)).body;
  const bk = s.accounts.find((a: any) => a.name === 'Bank of Kigali');
  assert.equal(bk.balance, 600000);
  s = (await call('POST', '/api/accounts', { name: 'Family pool', type: 'Mobile money', currency: 'RWF', owner: fam }, users.Aline)).body;
  const pool = s.accounts.find((a: any) => a.name === 'Family pool');
  const eId = (await state('Eric')).me.id, gId = (await state('Grace')).me.id;
  s = (await call('POST', '/api/accounts', { name: 'Household cash', type: 'Cash', currency: 'RWF', owner: fam, custodianId: gId }, users.Aline)).body;
  const cash = s.accounts.find((a: any) => a.name === 'Household cash');
  assert.equal((await call('POST', '/api/accounts', { name: 'X', type: 'Cash', currency: 'RWF', owner: fam }, users.Eric)).status, 403);

  // Eric cannot see Aline's bank account, nor post from it
  let es = await state('Eric');
  assert.ok(!es.accounts.some((a: any) => a.id === bk.id));
  assert.ok(es.accounts.some((a: any) => a.id === pool.id));
  const today = es.today;
  assert.equal((await call('POST', '/api/entries', { type: 'expense', amount: 1000, category: 'Food', fromId: bk.id, date: today }, users.Eric)).status, 400);

  // contribution: counted once, other side redacted for Eric
  assert.equal((await call('POST', '/api/entries', { type: 'contribution', amount: 200000, fromId: bk.id, toId: pool.id, date: today }, users.Aline)).status, 200);
  assert.equal((await call('POST', '/api/entries', { type: 'transfer', amount: 30000, fromId: pool.id, toId: cash.id, date: today }, users.Aline)).status, 200);
  es = await state('Eric');
  const contrib = es.entries.find((e: any) => e.type === 'contribution');
  assert.ok(contrib.postings.some((p: any) => p.line === 'private:Aline'));
  assert.ok(!JSON.stringify(es).includes(bk.id));
  assert.equal(es.accounts.find((a: any) => a.id === pool.id).balance, 170000);

  // the helper sees only the cash she holds, can spend from it, nothing else
  const gs = await state('Grace');
  assert.deepEqual(gs.accounts.map((a: any) => a.name), ['Household cash']);
  assert.equal((await call('POST', '/api/entries', { type: 'expense', amount: 12500, category: 'Food', fromId: cash.id, date: today }, users.Grace)).status, 200);
  assert.equal((await call('POST', '/api/entries', { type: 'expense', amount: 100, category: 'Food', fromId: pool.id, date: today }, users.Grace)).status, 400);
  assert.equal((await call('POST', '/api/entries', { type: 'expense', amount: 1.5, category: 'Food', fromId: cash.id, date: today }, users.Grace)).status, 400);

  // sharing an account is the owner's choice
  assert.equal((await call('POST', `/api/accounts/${bk.id}/share`, { personId: eId }, users.Eric)).status, 403);
  await call('POST', `/api/accounts/${bk.id}/share`, { personId: eId }, users.Aline);
  assert.ok((await state('Eric')).accounts.some((a: any) => a.id === bk.id && a.canPost === false));
  await call('DELETE', `/api/accounts/${bk.id}/share/${eId}`, undefined, users.Aline);
  assert.ok(!(await state('Eric')).accounts.some((a: any) => a.id === bk.id));

  // roles: last admin protected; co-admin cannot touch admin
  const aId = (await state('Aline')).me.id;
  assert.equal((await call('PATCH', `/api/families/${fam}/members/${aId}`, { role: 'adult' }, users.Aline)).status, 403);
  assert.equal((await call('PATCH', `/api/families/${fam}/members/${eId}`, { role: 'coadmin' }, users.Aline)).status, 200);
  assert.equal((await call('PATCH', `/api/families/${fam}/members/${aId}`, { role: 'adult' }, users.Eric)).status, 403);
  assert.equal((await call('DELETE', `/api/families/${fam}/members/${aId}`, undefined, users.Aline)).status, 400);

  // tasks and events
  assert.equal((await call('POST', '/api/tasks', { familyId: fam, title: 'Buy maize flour', assigneeId: eId, due: today }, users.Grace)).status, 403);
  s = (await call('POST', '/api/tasks', { familyId: fam, title: 'Clean the water tank', assigneeId: gId, due: today }, users.Aline)).body;
  const task = s.tasks[0];
  assert.equal((await call('POST', `/api/tasks/${task.id}/toggle`, undefined, users.Grace)).status, 200);
  await call('POST', '/api/events', { title: 'Doctor', date: today, share: 'me' }, users.Aline);
  await call('POST', '/api/events', { title: 'Parents meeting', date: today, share: fam }, users.Aline);
  assert.deepEqual((await state('Eric')).events.map((e: any) => e.title), ['Parents meeting']);

  // audit: admins see family actions; the helper sees only her own
  assert.ok((await state('Aline')).audit.some((a: any) => a.action === 'Recorded expense' && a.actor === 'Grace'));
  assert.ok((await state('Grace')).audit.every((a: any) => a.actor === 'Grace'));
});
test('ledger rows cannot be edited or deleted, even directly in the database', () => {
  assert.throws(() => app.store.run('DELETE FROM postings'), /append-only/);
  assert.throws(() => app.store.run("UPDATE entries SET memo = 'x'"), /append-only/);
  const c = app.store.core();
  for (const e of c.entries) { const s: Record<string, number> = {}; for (const p of e.postings) s[p.currency] = (s[p.currency] || 0) + p.amount; assert.ok(Object.values(s).every(v => v === 0)); }
});
test('logout ends the session', async () => {
  await call('POST', '/api/auth/logout', undefined, users.Eric);
  assert.equal((await call('GET', '/api/state', undefined, users.Eric)).status, 401);
});
