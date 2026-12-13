// Forgotten passwords: a reset link by email (30 minutes), or a code the server operator creates (24 hours).
// Links and codes work once, are stored only as a hash, and a reset signs the person out everywhere.
import { randomBytes, createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { Store } from './db';
import type { Ctx } from './app';
import type { Mailer } from './mail';

type On = (method: string, path: string, fn: (c: Ctx) => unknown, raw?: boolean) => void;
interface Deps {
  on: On; store: Store; publicOrigin: string; mailer: Mailer;
  fail: (status: number, msg: string) => never; throttle: (key: string) => () => void;
  hashPassword: (pw: string) => string; startSession: (res: ServerResponse, uid: string, ua: string) => void; view: (uid: string) => unknown;
}
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const LINK_MINUTES = 30, CODE_HOURS = 24;

/** A link token is long and used as it is; a code is 10 letters and digits, typed in any case, with or without the dash. */
const normalise = (s: string) => s.trim().length >= 30 ? s.trim() : s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Creates a one-time reset code for a person; the server operator gives it to them after checking who they are. */
export function createResetCode(store: Store, email: string) {
  const u = store.get('SELECT id, name FROM users WHERE email = ?', email.trim().toLowerCase());
  if (!u) return null;
  const code = Array.from(randomBytes(10), b => ALPHABET[b % ALPHABET.length]).join('');
  const expires = new Date(Date.now() + CODE_HOURS * 3600_000).toISOString();
  store.tx(() => {
    store.run('INSERT INTO password_resets (token_hash, user_id, kind, expires_at, created_at) VALUES (?, ?, ?, ?, ?)', sha256(code), String(u.id), 'operator', expires, new Date().toISOString());
    store.audit(String(u.id), null, 'Reset code created by the server operator', '');
  });
  return { name: String(u.name), code: `${code.slice(0, 5)}-${code.slice(5)}`, expires };
}

const EMAIL: Record<string, { subject: string; body: (name: string, link: string) => string }> = {
  en: { subject: 'Reset your Life & Family password', body: (n, l) => `Hello ${n},\n\nSomeone, hopefully you, asked to reset the password of your Life & Family account.\n\nTo choose a new password, open this link within ${LINK_MINUTES} minutes:\n${l}\n\nThe link works once. If you did not ask for this, ignore this email: your password stays the same.\n` },
  rw: { subject: "Hindura ijambo ry'ibanga rya Life & Family", body: (n, l) => `Muraho ${n},\n\nHari umuntu, twizera ko ari wowe, wasabye guhindura ijambo ry'ibanga rya konti yawe ya Life & Family.\n\nKugira ngo uhitemo ijambo ry'ibanga rishya, fungura iyi link mu minota ${LINK_MINUTES}:\n${l}\n\nIyi link ikoreshwa rimwe gusa. Niba atari wowe wabisabye, wirengagize iyi meyili: ijambo ry'ibanga ryawe ntirihinduka.\n` },
  fr: { subject: 'Réinitialisez votre mot de passe Life & Family', body: (n, l) => `Bonjour ${n},\n\nQuelqu'un, sans doute vous, a demandé à réinitialiser le mot de passe de votre compte Life & Family.\n\nPour choisir un nouveau mot de passe, ouvrez ce lien dans les ${LINK_MINUTES} minutes :\n${l}\n\nLe lien ne fonctionne qu'une fois. Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : votre mot de passe ne change pas.\n` },
};

export function registerReset({ on, store, publicOrigin, mailer, fail, throttle, hashPassword, startSession, view }: Deps) {
  // Ask for a link. The answer is the same whether or not the email has an account, so the form cannot be used to find out who uses the app.
  on('POST', '/api/auth/forgot', ({ body, ip }) => {
    const email = (typeof body.email === 'string' ? body.email : '').trim().toLowerCase().slice(0, 160);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Enter a valid email address.');
    throttle(`fg|${ip}`)(); throttle(`fg|${email}`)(); // each request counts: at most 5 per 15 minutes
    const u = store.get('SELECT id, name, lang FROM users WHERE email = ?', email);
    if (u) {
      const token = randomBytes(32).toString('base64url'), now = new Date();
      store.tx(() => {
        store.run("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND kind = 'email' AND used_at IS NULL", now.toISOString(), String(u.id));
        store.run('INSERT INTO password_resets (token_hash, user_id, kind, expires_at, created_at) VALUES (?, ?, ?, ?, ?)', sha256(token), String(u.id), 'email', new Date(now.getTime() + LINK_MINUTES * 60_000).toISOString(), now.toISOString());
        store.audit(String(u.id), null, 'Asked for a password reset link', '');
      });
      const t = EMAIL[String(u.lang)] || EMAIL.en;
      // sent in the background so the answer takes the same time either way
      mailer({ to: email, subject: t.subject, text: t.body(String(u.name), `${publicOrigin}/#reset=${token}`) }).catch(e => console.error(`Could not send the reset email: ${(e as Error).message}`));
    }
    return { ok: true };
  });

  // Choose a new password with a link token or an operator code. Signs the person in, and out of every other device.
  on('POST', '/api/auth/reset', ({ body, ip, res, req }) => {
    const failed = throttle(`rs|${ip}`);
    const token = normalise(typeof body.token === 'string' ? body.token : '');
    const password = typeof body.password === 'string' ? body.password : '';
    if (password.length < 10) fail(400, 'Use a new password of at least 10 characters.');
    if (password.length > 200) fail(400, 'password is too long.');
    const row = token ? store.get('SELECT * FROM password_resets WHERE token_hash = ?', sha256(token)) : undefined;
    if (!row || row.used_at || String(row.expires_at) < new Date().toISOString()) { failed(); fail(400, 'This reset link or code is not valid any more. Ask for a new one.'); }
    const uid = String(row!.user_id), now = new Date().toISOString();
    store.tx(() => {
      store.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), uid);
      store.run('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL', now, uid); // every other open link or code stops working too
      store.run('DELETE FROM sessions WHERE user_id = ?', uid);
      store.audit(uid, null, 'Reset password', row!.kind === 'email' ? 'by email' : 'with a code from the server operator');
    });
    startSession(res, uid, String(req.headers['user-agent'] || ''));
    return view(uid);
  });

  const sweep = setInterval(() => store.run('DELETE FROM password_resets WHERE expires_at < ?', new Date(Date.now() - 30 * 86400_000).toISOString()), 3600_000); sweep.unref();
}