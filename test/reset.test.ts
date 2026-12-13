// Release 0.5: forgotten passwords (email link and operator code), and the email sender.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createApp } from '../src/server/app';
import { createResetCode } from '../src/server/reset';
import { sendSmtp, Mail } from '../src/server/mail';

const ORIGIN = 'http://localhost:18085';
const sent: Mail[] = [];
let app: ReturnType<typeof createApp>;
before(() => new Promise<void>(r => { app = createApp({ dbFile: join(mkdtempSync(join(tmpdir(), 'lfe5-')), 'app.db'), publicOrigin: ORIGIN, staticDir: '/nonexistent', port: 18085, secureCookies: false, trustProxy: true, mailer: async m => { sent.push(m); } }); app.server.listen(18085, r); }));
after(() => new Promise<void>(r => app.server.close(() => r())));
const jar: Record<string, string> = {};
async function call(who: string, method: string, path: string, body?: unknown, ip = '10.0.0.1') {
  const r = await fetch(ORIGIN + path, { method, headers: { origin: ORIGIN, 'x-lfe': '1', 'content-type': 'application/json', 'x-forwarded-for': ip, ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const c = r.headers.get('set-cookie'); if (c) jar[who] = c.split(';')[0];
  return { status: r.status, body: await r.json() as any };
}
const tokenOf = (m: Mail) => /#reset=([A-Za-z0-9_-]+)/.exec(m.text)![1];
const tick = () => new Promise(r => setTimeout(r, 20));

test('email link: same answer for unknown emails, works once, signs out everywhere, in the person\'s language', async () => {
  await call('aline', 'POST', '/api/auth/signup', { name: 'Aline Uwase', email: 'aline@x.com', password: 'old password 123', lang: 'rw' });
  await call('phone', 'POST', '/api/auth/login', { email: 'aline@x.com', password: 'old password 123' });
  assert.equal((await call('phone', 'GET', '/api/state')).status, 200);
  // unknown email: same answer, nothing sent
  const unknown = await call('x', 'POST', '/api/auth/forgot', { email: 'nobody@x.com' });
  assert.deepEqual(unknown, { status: 200, body: { ok: true } }); await tick(); assert.equal(sent.length, 0);
  assert.equal((await call('x', 'POST', '/api/auth/forgot', { email: 'not an email' })).status, 400);
  // known email: a link in Kinyarwanda
  assert.deepEqual((await call('x', 'POST', '/api/auth/forgot', { email: ' ALINE@x.com ' })).body, { ok: true }); await tick();
  assert.equal(sent.length, 1); assert.equal(sent[0].to, 'aline@x.com'); assert.match(sent[0].subject, /ijambo ry'ibanga/); assert.match(sent[0].text, /Muraho Aline Uwase/);
  assert.ok(sent[0].text.includes(`${ORIGIN}/#reset=`));
  // asking again cancels the first link
  await call('x', 'POST', '/api/auth/forgot', { email: 'aline@x.com' }); await tick();
  const first = tokenOf(sent[0]), second = tokenOf(sent[1]);
  assert.equal((await call('x', 'POST', '/api/auth/reset', { token: first, password: 'new password 456' })).status, 400);
  assert.equal((await call('x', 'POST', '/api/auth/reset', { token: second, password: 'short' })).status, 400);
  const ok = await call('newphone', 'POST', '/api/auth/reset', { token: second, password: 'new password 456' });
  assert.equal(ok.status, 200); assert.equal(ok.body.me.email, 'aline@x.com');
  assert.equal((await call('newphone', 'GET', '/api/state')).status, 200); // signed in by the reset
  assert.equal((await call('aline', 'GET', '/api/state')).status, 401); // every old session is gone
  assert.equal((await call('phone', 'GET', '/api/state')).status, 401);
  assert.equal((await call('x', 'POST', '/api/auth/reset', { token: second, password: 'another password 789' })).status, 400); // works once
  assert.equal((await call('x', 'POST', '/api/auth/login', { email: 'aline@x.com', password: 'old password 123' })).status, 401);
  assert.equal((await call('y', 'POST', '/api/auth/login', { email: 'aline@x.com', password: 'new password 456' })).status, 200);
  assert.ok((await call('y', 'GET', '/api/state')).body.audit.some((a: any) => a.action === 'Reset password' && a.detail === 'by email'));
  // only a hash is stored
  assert.equal(app.store.get('SELECT 1 FROM password_resets WHERE token_hash = ?', second), undefined);
});

test('expired links do not work; asking is limited to 5 per 15 minutes', async () => {
  await call('eric', 'POST', '/api/auth/signup', { name: 'Eric', email: 'eric@x.com', password: 'long enough password' });
  sent.length = 0;
  await call('x', 'POST', '/api/auth/forgot', { email: 'eric@x.com' }, '10.0.0.2'); await tick();
  app.store.run("UPDATE password_resets SET expires_at = '2000-01-01T00:00:00Z' WHERE used_at IS NULL");
  assert.equal((await call('x', 'POST', '/api/auth/reset', { token: tokenOf(sent[0]), password: 'new password 456' }, '10.0.0.2')).status, 400);
  for (let i = 0; i < 4; i++) assert.equal((await call('x', 'POST', '/api/auth/forgot', { email: 'eric@x.com' }, `10.0.1.${i}`)).status, 200);
  assert.equal((await call('x', 'POST', '/api/auth/forgot', { email: 'eric@x.com' }, '10.0.2.1')).status, 429);
});

test('operator code: typed in any case, with or without the dash, works once', async () => {
  await call('grace', 'POST', '/api/auth/signup', { name: 'Grace', email: 'grace@x.com', password: 'long enough password' });
  assert.equal(createResetCode(app.store, 'nobody@x.com'), null);
  const r = createResetCode(app.store, ' Grace@X.com ')!;
  assert.match(r.code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  const typed = r.code.toLowerCase().replace('-', ' ');
  const ok = await call('g2', 'POST', '/api/auth/reset', { token: typed, password: 'grace new password' }, '10.0.3.1');
  assert.equal(ok.status, 200); assert.equal(ok.body.me.name, 'Grace');
  assert.ok(ok.body.audit.some((a: any) => a.detail === 'with a code from the server operator'));
  assert.equal((await call('g3', 'POST', '/api/auth/reset', { token: r.code, password: 'grace newer password' }, '10.0.3.1')).status, 400);
});

test('changing your password signs out your other devices, not this one', async () => {
  await call('k1', 'POST', '/api/auth/signup', { name: 'Keza', email: 'keza@x.com', password: 'long enough password' });
  await call('k2', 'POST', '/api/auth/login', { email: 'keza@x.com', password: 'long enough password' });
  assert.equal((await call('k1', 'POST', '/api/me/password', { current: 'long enough password', next: 'a brand new password' })).status, 200);
  assert.equal((await call('k1', 'GET', '/api/state')).status, 200);
  assert.equal((await call('k2', 'GET', '/api/state')).status, 401);
});

test('email sender speaks SMTP: login, sender, recipient, UTF-8 subject and body', async () => {
  const seen: string[] = [];
  const srv = createServer(sock => {
    let data = false, buf = '';
    sock.write('220 test ESMTP\r\n');
    sock.on('data', d => {
      buf += d.toString();
      let i: number;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2); seen.push(line);
        if (data) { if (line === '.') { data = false; sock.write('250 queued\r\n'); } continue; }
        if (line.startsWith('EHLO')) sock.write('250-test\r\n250-AUTH PLAIN\r\n250 OK\r\n');
        else if (line.startsWith('AUTH PLAIN')) sock.write(Buffer.from(line.slice(11), 'base64').toString() === '\0me\0secret' ? '235 ok\r\n' : '535 no\r\n');
        else if (line.startsWith('MAIL FROM') || line.startsWith('RCPT TO')) sock.write('250 ok\r\n');
        else if (line === 'DATA') { data = true; sock.write('354 go\r\n'); }
        else if (line === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
      }
    });
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as any).port;
  await sendSmtp({ host: '127.0.0.1', port, user: 'me', pass: 'secret', from: 'Life & Family <no-reply@family.rw>', secure: 'none' }, { to: 'aline@x.com', subject: "Hindura ijambo ry'ibanga — réinitialiser", text: 'Muraho Aline\nhttps://x/#reset=abc' });
  assert.ok(seen.includes('MAIL FROM:<no-reply@family.rw>')); assert.ok(seen.includes('RCPT TO:<aline@x.com>'));
  assert.ok(seen.some(l => l.startsWith('Subject: =?UTF-8?B?')));
  const body = seen.slice(seen.indexOf('') + 1, seen.indexOf('.')).join('');
  assert.equal(Buffer.from(body, 'base64').toString(), 'Muraho Aline\nhttps://x/#reset=abc');
  await assert.rejects(sendSmtp({ host: '127.0.0.1', port, user: 'me', pass: 'wrong', from: 'a@b.rw', secure: 'none' }, { to: 'x@y.rw', subject: 's', text: 't' }), /username or password/);
  srv.close();
});