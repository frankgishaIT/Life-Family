// Release 0.4: each person's language is saved on the server, and only en, rw and fr are accepted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app';

const ORIGIN = 'http://localhost:18084';
let app: ReturnType<typeof createApp>; let cookie = '';
before(() => new Promise<void>(r => { app = createApp({ dbFile: join(mkdtempSync(join(tmpdir(), 'lfe4-')), 'app.db'), publicOrigin: ORIGIN, staticDir: '/nonexistent', port: 18084, secureCookies: false, trustProxy: false }); app.server.listen(18084, r); }));
after(() => new Promise<void>(r => app.server.close(() => r())));
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(ORIGIN + path, { method, headers: { origin: ORIGIN, 'x-lfe': '1', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
  return { status: r.status, body: await r.json() as any };
};

test('language: chosen at sign-up, changed in the profile, kept on the server', async () => {
  let r = await call('POST', '/api/auth/signup', { name: 'Aline', email: 'a@x.com', password: 'long enough password', lang: 'rw' });
  assert.equal(r.body.me.lang, 'rw');
  r = await call('PATCH', '/api/me', { lang: 'fr' }); assert.equal(r.body.me.lang, 'fr'); assert.equal(r.body.me.name, 'Aline');
  assert.equal((await call('PATCH', '/api/me', { lang: 'de' })).status, 400);
  assert.equal((await call('GET', '/api/state')).body.me.lang, 'fr');
  r = await call('PATCH', '/api/me', { name: 'Aline U.' }); assert.equal(r.body.me.lang, 'fr');
});

test('translations: every Kinyarwanda and French text keeps its {0} placeholders', () => {
  const rw = JSON.parse(readFileSync('src/web/locales/rw.json', 'utf8')), fr = JSON.parse(readFileSync('src/web/locales/fr.json', 'utf8'));
  const ph = (s: string) => (s.match(/\{\d\}/g) || []).sort().join();
  for (const k of Object.keys(rw)) { assert.equal(ph(rw[k]), ph(k), `rw: ${k}`); assert.equal(ph(fr[k] ?? k), ph(k), `fr: ${k}`); }
  assert.ok(Object.keys(rw).length > 800);
});