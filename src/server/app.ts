// HTTP server with no third-party dependencies: Node's http, crypto and sqlite only.
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname, normalize, dirname } from 'node:path';
import { Store } from './db';
import * as R from '../shared/rules';
import { registerRecords } from './records';
import { registerPlan } from './plan';
import { registerReset } from './reset';
import { makeMailer, Mailer } from './mail';

export interface Config { dbFile: string; publicOrigin: string; staticDir: string; port: number; secureCookies: boolean; trustProxy: boolean; filesDir?: string; mailer?: Mailer }
export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }
export const fail = (status: number, msg: string): never => { throw new HttpError(status, msg); };
/** Returned by a handler that wrote its own response (a file download). */
export const RESPONDED = Symbol('responded');

// ---------- passwords and tokens ----------
const SCRYPT = { N: 16384, r: 8, p: 1, len: 64 };
export function hashPassword(pw: string) {
  const salt = randomBytes(16);
  const h = scryptSync(pw, salt, SCRYPT.len, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${h.toString('base64')}`;
}
export function checkPassword(pw: string, stored: string) {
  const [alg, N, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(hash, 'base64');
  const got = scryptSync(pw, Buffer.from(salt, 'base64'), want.length, { N: Number(N), r: Number(r), p: Number(p) });
  return timingSafeEqual(want, got);
}
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const DUMMY_HASH = hashPassword(randomBytes(12).toString('hex')); // keeps login timing equal for unknown emails
const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const inviteCode = () => Array.from(randomBytes(8), b => INVITE_ALPHABET[b % INVITE_ALPHABET.length]).join('');

// ---------- input checks ----------
export type Body = Record<string, unknown>;
export const str = (b: Body, k: string, max: number, min = 1) => { const v = typeof b[k] === 'string' ? (b[k] as string).trim() : ''; if (v.length < min) fail(400, `Please fill in ${k}.`); if (v.length > max) fail(400, `${k} is too long.`); return v; };
export const optStr = (b: Body, k: string, max: number) => (typeof b[k] === 'string' && (b[k] as string).trim() ? str(b, k, max) : undefined);
export const date = (b: Body, k: string) => { const v = str(b, k, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) fail(400, `${k} must be a date.`); return v; };
export const oneOf = <T extends string>(b: Body, k: string, list: readonly T[]) => { const v = b[k]; if (!list.includes(v as T)) fail(400, `${k} is not valid.`); return v as T; };
export const today = () => new Date().toISOString().slice(0, 10);

// ---------- login throttling ----------
const attempts = new Map<string, number[]>();
export function throttle(key: string) {
  const now = Date.now(), list = (attempts.get(key) || []).filter(t => now - t < 15 * 60_000);
  attempts.set(key, list);
  if (list.length >= 5) fail(429, 'Too many attempts. Wait 15 minutes and try again.');
  return () => { list.push(now); attempts.set(key, list); };
}

export type Ctx = { req: IncomingMessage; res: ServerResponse; uid: string | null; body: Body; params: string[]; ip: string; query: URLSearchParams };

export function createApp(cfg: Config) {
  const store = new Store(cfg.dbFile);
  const origin = new URL(cfg.publicOrigin).origin;
  const SESSION_DAYS = 30;

  // ---------- helpers ----------
  const cookie = (token: string, maxAge: number) => `lfe_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${cfg.secureCookies ? '; Secure' : ''}`;
  function startSession(res: ServerResponse, userId: string, ua: string) {
    const token = randomBytes(32).toString('base64url'), now = new Date();
    store.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)',
      sha256(token), userId, now.toISOString(), new Date(now.getTime() + SESSION_DAYS * 864e5).toISOString(), ua.slice(0, 200));
    res.setHeader('Set-Cookie', cookie(token, SESSION_DAYS * 86400));
  }
  function userFrom(req: IncomingMessage): string | null {
    const m = /(?:^|;\s*)lfe_session=([A-Za-z0-9_-]{20,})/.exec(req.headers.cookie || '');
    if (!m) return null;
    const row = store.get('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?', sha256(m[1]));
    if (!row || String(row.expires_at) < new Date().toISOString()) return null;
    return String(row.user_id);
  }
  const need = (uid: string | null) => uid || fail(401, 'Please sign in.');

  // ---------- what one person may see ----------
  function view(uid: string) {
    const c = store.core();
    const me = store.get('SELECT id, name, email, lang, created_at FROM users WHERE id = ?', uid)!;
    const myFams = c.memberships.filter(m => m.personId === uid);
    const famIds = new Set(myFams.map(m => m.familyId));
    const memberships = c.memberships.filter(m => famIds.has(m.familyId));
    const peopleIds = new Set([uid, ...memberships.map(m => m.personId)]);
    const accounts = c.accounts.filter(a => R.canViewAccount(c, uid, a).ok);
    const visible = new Set(accounts.map(a => R.acctLine(a.id)));
    const entries = c.entries.filter(e => R.canViewEntry(c, uid, e)).map(e => ({ ...e, postings: e.postings.map(p => {
      if (!p.line.startsWith('acct:') || visible.has(p.line)) return p;
      const a = c.accounts.find(x => R.acctLine(x.id) === p.line)!; // the other side of a contribution: show whose, never which account
      return { ...p, line: `private:${a.owner.kind === 'person' ? (c.people.find(x => x.id === a.owner.id)?.name ?? 'someone') : 'another family'}` };
    }) }));
    const adminOf = myFams.filter(m => ['admin', 'coadmin'].includes(m.role)).map(m => m.familyId);
    const auditRows = store.all(`SELECT at, actor_id, family_id, action, detail FROM audit WHERE actor_id = ? ${adminOf.length ? `OR family_id IN (${adminOf.map(() => '?').join(',')})` : ''} ORDER BY id DESC LIMIT 100`, uid, ...adminOf);
    const invites = adminOf.length ? store.all(`SELECT family_id, role, created_at, expires_at FROM invites WHERE used_by IS NULL AND expires_at > ? AND family_id IN (${adminOf.map(() => '?').join(',')}) ORDER BY created_at DESC`, new Date().toISOString(), ...adminOf) : [];
    return {
      me: { id: uid, name: me.name, email: me.email, lang: me.lang },
      people: c.people.filter(p => peopleIds.has(p.id)),
      families: c.families.filter(f => famIds.has(f.id)),
      memberships,
      accounts: accounts.map(a => ({ ...a, balance: R.balance(c, a.id), why: R.canViewAccount(c, uid, a).why, canPost: R.canPostFrom(c, uid, a).ok })),
      entries,
      grants: c.grants.filter(g => accounts.some(a => `account:${a.id}` === g.resource && a.owner.kind === 'person' && a.owner.id === uid)),
      tasks: c.tasks.filter(t => R.canSeeTask(c, uid, t)),
      events: c.events.filter(e => R.canSeeEvent(c, uid, e)),
      invites: invites.map(i => ({ familyId: i.family_id, role: i.role, createdAt: i.created_at, expiresAt: i.expires_at })),
      audit: auditRows.map(a => ({ at: a.at, actor: c.people.find(p => p.id === a.actor_id)?.name ?? 'Someone', action: a.action, detail: a.detail })),
      today: today(),
      ...records.view(c, uid),
      ...plan.view(c, uid),
    };
  }

  // ---------- routes ----------
  const routes: [string, RegExp, (c: Ctx) => unknown, boolean][] = [];
  const on = (method: string, path: string, fn: (c: Ctx) => unknown, raw = false) => routes.push([method, new RegExp(`^${path.replace(/:\w+/g, '([\\w-]+)')}$`), fn, raw]);

  on('GET', '/api/health', () => ({ ok: true }));
  const filesDir = cfg.filesDir || join(dirname(cfg.dbFile), 'files');
  const records = registerRecords({ on, store, need: (u: string | null) => u || fail(401, 'Please sign in.'), view: (u: string) => view(u), filesDir });
  const plan = registerPlan({ on, store, need: (u: string | null) => u || fail(401, 'Please sign in.'), view: (u: string) => view(u), assets: records.assets });

  on('POST', '/api/auth/signup', ({ body, res, req }) => {
    const name = str(body, 'name', 80), email = str(body, 'email', 160).toLowerCase(), password = str(body, 'password', 200, 0);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail(400, 'Enter a valid email address.');
    if (password.length < 10) fail(400, 'Use a password of at least 10 characters.');
    if (store.get('SELECT 1 FROM users WHERE email = ?', email)) fail(409, 'An account with this email already exists. Sign in instead.');
    const id = randomUUID();
    store.tx(() => { store.run('INSERT INTO users (id, name, email, password_hash, lang, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, name, email, hashPassword(password), ['en', 'rw', 'fr'].includes(body.lang as string) ? body.lang as string : 'en', new Date().toISOString()); store.audit(id, null, 'Created account', name); });
    startSession(res, id, String(req.headers['user-agent'] || ''));
    return view(id);
  });
  on('POST', '/api/auth/login', ({ body, res, req, ip }) => {
    const email = str(body, 'email', 160).toLowerCase(), password = typeof body.password === 'string' ? body.password : '';
    const failed = throttle(`${ip}|${email}`);
    const u = store.get('SELECT id, password_hash FROM users WHERE email = ?', email);
    const ok = checkPassword(password, u ? String(u.password_hash) : DUMMY_HASH) && !!u;
    if (!ok) { failed(); fail(401, 'That email and password do not match.'); }
    store.audit(String(u!.id), null, 'Signed in', String(req.headers['user-agent'] || '').slice(0, 80));
    startSession(res, String(u!.id), String(req.headers['user-agent'] || ''));
    return view(String(u!.id));
  });
  registerReset({ on, store, publicOrigin: origin, mailer: cfg.mailer || makeMailer(null), fail, throttle, hashPassword, startSession, view: (u: string) => view(u) });
  on('POST', '/api/auth/logout', ({ req, res }) => {
    const m = /(?:^|;\s*)lfe_session=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '');
    if (m) store.run('DELETE FROM sessions WHERE token_hash = ?', sha256(m[1]));
    res.setHeader('Set-Cookie', cookie('', 0)); return { ok: true };
  });
  on('GET', '/api/state', ({ uid }) => view(need(uid)));
  on('PATCH', '/api/me', ({ uid, body }) => {
    const u = need(uid);
    if (body.name !== undefined) store.run('UPDATE users SET name = ? WHERE id = ?', str(body, 'name', 80), u);
    if (body.lang !== undefined) store.run('UPDATE users SET lang = ? WHERE id = ?', oneOf(body, 'lang', ['en', 'rw', 'fr'] as const), u);
    return view(u);
  });
  on('POST', '/api/me/password', ({ uid, body, ip, req }) => {
    const u = need(uid); const failed = throttle(`pw|${ip}|${u}`);
    const row = store.get('SELECT password_hash FROM users WHERE id = ?', u)!;
    if (!checkPassword(String(body.current || ''), String(row.password_hash))) { failed(); fail(400, 'Your current password is not right.'); }
    const next = str(body, 'next', 200, 0); if (next.length < 10) fail(400, 'Use a new password of at least 10 characters.');
    // a new password signs you out on every other device, in case someone else knew the old one
    const mine = /(?:^|;\s*)lfe_session=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '')?.[1] || '';
    store.tx(() => { store.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next), u); store.run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', u, sha256(mine)); store.audit(u, null, 'Changed password', ''); });
    return { ok: true };
  });

  // families, invites, roles
  on('POST', '/api/families', ({ uid, body }) => {
    const u = need(uid), id = randomUUID(), name = str(body, 'name', 80), kind = optStr(body, 'kind', 60) || 'Household';
    // a second family with the same name is usually a double click: ask first
    if (!body.confirm && store.get("SELECT 1 FROM families f JOIN memberships m ON m.family_id = f.id WHERE m.user_id = ? AND m.role = 'admin' AND f.deleted_at IS NULL AND lower(f.name) = lower(?)", u, name))
      fail(409, 'You already run a family with this name. Create another one with the same name?');
    store.tx(() => {
      store.run('INSERT INTO families (id, name, kind, created_by, created_at) VALUES (?, ?, ?, ?, ?)', id, name, kind, u, new Date().toISOString());
      store.run('INSERT INTO memberships (user_id, family_id, role, joined_at) VALUES (?, ?, ?, ?)', u, id, 'admin', new Date().toISOString());
      store.audit(u, id, 'Created family', name);
    });
    return view(u);
  });
  on('PATCH', '/api/families/:id', ({ uid, body, params: [fid] }) => {
    const u = need(uid), c = store.core();
    if (R.roleIn(c, u, fid) !== 'admin') fail(403, 'Only an administrator can rename the family.');
    const name = str(body, 'name', 80), old = c.families.find(f => f.id === fid)!.name;
    store.tx(() => { store.run('UPDATE families SET name = ? WHERE id = ?', name, fid); store.audit(u, fid, 'Renamed family', `${old} → ${name}`); });
    return view(u);
  });
  // Only an empty family can be deleted: nothing in it may be lost. It is hidden, not erased, so the audit log still makes sense.
  on('DELETE', '/api/families/:id', ({ uid, params: [fid] }) => {
    const u = need(uid), c = store.core(), fam = c.families.find(f => f.id === fid);
    if (!fam || R.roleIn(c, u, fid) !== 'admin') fail(403, 'Only an administrator can delete the family.');
    const n = (sql: string, id: string) => Number(store.get(sql, id)?.n || 0);
    if (c.memberships.some(m => m.familyId === fid && m.personId !== u)) fail(409, 'Remove the other members first. Only a family with no one else in it can be deleted.');
    const left = [
      [n("SELECT COUNT(*) n FROM accounts WHERE owner_kind = 'family' AND owner_id = ?", fid), 'accounts'],
      [n("SELECT COUNT(*) n FROM asset_shares WHERE owner_kind = 'family' AND owner_id = ?", fid), 'assets'],
      [n("SELECT COUNT(*) n FROM documents WHERE owner_kind = 'family' AND owner_id = ? AND archived_at IS NULL", fid), 'documents'],
      [n("SELECT COUNT(*) n FROM budgets WHERE owner_kind = 'family' AND owner_id = ?", fid) + n("SELECT COUNT(*) n FROM goals WHERE owner_kind = 'family' AND owner_id = ?", fid) + n("SELECT COUNT(*) n FROM debts WHERE owner_kind = 'family' AND owner_id = ?", fid), 'plan'],
      [n('SELECT COUNT(*) n FROM tasks WHERE family_id = ?', fid) + n("SELECT COUNT(*) n FROM events WHERE owner_kind = 'family' AND owner_id = ?", fid), 'tasks'],
      [n("SELECT COUNT(*) n FROM messages m JOIN conversations c ON c.id = m.conv_id WHERE c.kind = 'family' AND c.family_id = ?", fid), 'messages'],
    ].filter(([k]) => Number(k) > 0).map(([, w]) => String(w));
    if (left.length) fail(409, `This family still has records, so it cannot be deleted: ${left.join(', ')}.`);
    store.tx(() => {
      store.run('DELETE FROM invites WHERE family_id = ?', fid);
      store.run('DELETE FROM memberships WHERE family_id = ?', fid);
      store.run('UPDATE families SET deleted_at = ? WHERE id = ?', new Date().toISOString(), fid);
      store.audit(u, null, 'Deleted family', fam!.name);
    });
    return view(u);
  });
  on('POST', '/api/families/:id/invites', ({ uid, body, params: [fid] }) => {
    const u = need(uid), c = store.core(), role = oneOf(body, 'role', R.ROLES);
    if (!R.canManageFamily(c, u, fid)) fail(403, 'Only administrators can invite people.');
    if (role === 'admin' && R.roleIn(c, u, fid) !== 'admin') fail(403, 'Only an administrator can invite another administrator.');
    const code = inviteCode(), expires = new Date(Date.now() + 7 * 864e5).toISOString();
    store.tx(() => { store.run('INSERT INTO invites (code_hash, family_id, role, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', sha256(code), fid, role, u, new Date().toISOString(), expires); store.audit(u, fid, 'Created invite', R.ROLE_LABEL[role]); });
    return { code, role, expiresAt: expires };
  });
  on('POST', '/api/invites/accept', ({ uid, body, ip }) => {
    const u = need(uid), failed = throttle(`inv|${ip}`);
    const code = str(body, 'code', 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const inv = store.get('SELECT * FROM invites WHERE code_hash = ?', sha256(code));
    if (!inv || inv.used_by || String(inv.expires_at) < new Date().toISOString()) { failed(); fail(400, 'That invite code is not valid or has expired. Ask for a new one.'); }
    const fid = String(inv!.family_id);
    if (store.get('SELECT 1 FROM memberships WHERE user_id = ? AND family_id = ?', u, fid)) fail(409, 'You are already in this family.');
    store.tx(() => {
      store.run('UPDATE invites SET used_by = ?, used_at = ? WHERE code_hash = ?', u, new Date().toISOString(), sha256(code));
      store.run('INSERT INTO memberships (user_id, family_id, role, joined_at) VALUES (?, ?, ?, ?)', u, fid, String(inv!.role), new Date().toISOString());
      store.audit(u, fid, 'Joined family', R.ROLE_LABEL[inv!.role as R.Role]);
    });
    return view(u);
  });
  on('PATCH', '/api/families/:fid/members/:uid', ({ uid, body, params: [fid, target] }) => {
    const u = need(uid), c = store.core(), role = oneOf(body, 'role', R.ROLES);
    const ok = R.canChangeRole(c, u, fid, target, role); if (!ok.ok) fail(403, ok.why);
    store.tx(() => { store.run('UPDATE memberships SET role = ? WHERE user_id = ? AND family_id = ?', role, target, fid); store.audit(u, fid, 'Changed role', `${c.people.find(p => p.id === target)?.name}: ${R.ROLE_LABEL[role]}`); });
    return view(u);
  });
  on('DELETE', '/api/families/:fid/members/:uid', ({ uid, params: [fid, target] }) => {
    const u = need(uid), c = store.core();
    if (target !== u) { const ok = R.canChangeRole(c, u, fid, target, null); if (!ok.ok) fail(403, ok.why); }
    else if (R.roleIn(c, u, fid) === 'admin' && c.memberships.filter(m => m.familyId === fid && m.role === 'admin').length === 1 && c.memberships.filter(m => m.familyId === fid).length > 1) fail(400, 'Make someone else an administrator before you leave.');
    if (!R.roleIn(c, target, fid)) fail(404, 'That person is not in this family.');
    store.tx(() => { store.run('DELETE FROM memberships WHERE user_id = ? AND family_id = ?', target, fid); store.audit(u, fid, target === u ? 'Left family' : 'Removed member', c.people.find(p => p.id === target)?.name ?? ''); });
    return view(u);
  });

  // accounts and money
  on('POST', '/api/accounts', ({ uid, body }) => {
    const u = need(uid), c = store.core();
    const name = str(body, 'name', 60), type = str(body, 'type', 40), provider = optStr(body, 'provider', 60) || '', currency = oneOf(body, 'currency', R.CURRENCIES);
    const ownerSel = str(body, 'owner', 64);
    const owner: R.Owner = ownerSel === 'me' ? { kind: 'person', id: u } : { kind: 'family', id: ownerSel };
    if (owner.kind === 'family' && !R.canCreateFamilyAccount(c, u, owner.id)) fail(403, 'Only family administrators can add family accounts.');
    const custodian = optStr(body, 'custodianId', 64);
    if (custodian && (owner.kind !== 'family' || !R.roleIn(c, custodian, owner.id))) fail(400, 'The cash holder must be in the family.');
    const opening = body.opening === undefined || body.opening === '' ? 0 : Number(body.opening);
    if (!Number.isSafeInteger(opening) || opening < 0) fail(400, 'The starting balance must be zero or more, in whole minor units.');
    const id = randomUUID(), now = new Date().toISOString();
    store.tx(() => {
      store.run('INSERT INTO accounts (id, name, provider, type, owner_kind, owner_id, currency, custodian_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, name, provider, type, owner.kind, owner.id, currency, custodian || null, now);
      if (opening > 0) store.insertEntry({ id: randomUUID(), date: today(), type: 'opening', memo: 'Starting balance', createdBy: u, createdAt: now,
        postings: [{ line: R.acctLine(id), amount: opening, currency }, { line: 'equity:opening', amount: -opening, currency }] });
      store.audit(u, owner.kind === 'family' ? owner.id : null, 'Added account', `${name} (${currency})`);
    });
    return view(u);
  });
  on('POST', '/api/accounts/:id/share', ({ uid, body, params: [aid] }) => {
    const u = need(uid), c = store.core(), a = c.accounts.find(x => x.id === aid);
    if (!a || a.owner.kind !== 'person' || a.owner.id !== u) fail(403, 'Only the owner can share a personal account.');
    const to = str(body, 'personId', 64);
    const shareFamily = c.memberships.some(m => m.personId === to && c.memberships.some(n => n.personId === u && n.familyId === m.familyId));
    if (!shareFamily || to === u) fail(400, 'You can share only with people in your families.');
    store.tx(() => { store.run('INSERT OR IGNORE INTO grants (resource, grantee_id, level, granted_by, created_at) VALUES (?, ?, ?, ?, ?)', `account:${aid}`, to, 'view', u, new Date().toISOString()); store.audit(u, null, 'Shared account', `${a!.name} with ${c.people.find(p => p.id === to)?.name}`); });
    return view(u);
  });
  on('DELETE', '/api/accounts/:id/share/:pid', ({ uid, params: [aid, pid] }) => {
    const u = need(uid), c = store.core(), a = c.accounts.find(x => x.id === aid);
    if (!a || a.owner.kind !== 'person' || a.owner.id !== u) fail(403, 'Only the owner can stop sharing.');
    store.tx(() => { store.run('DELETE FROM grants WHERE resource = ? AND grantee_id = ?', `account:${aid}`, pid); store.audit(u, null, 'Stopped sharing account', `${a!.name} with ${c.people.find(p => p.id === pid)?.name}`); });
    return view(u);
  });
  on('POST', '/api/entries', ({ uid, body }) => {
    const u = need(uid), c = store.core();
    const f: R.QuickForm = { type: oneOf(body, 'type', ['expense', 'income', 'transfer', 'contribution'] as const), amount: Number(body.amount), category: optStr(body, 'category', 40) || 'Other',
      fromId: str(body, 'fromId', 64), toId: optStr(body, 'toId', 64), memo: optStr(body, 'memo', 120), date: date(body, 'date') };
    if (f.date > today()) fail(400, 'The date cannot be in the future.');
    let e: R.Entry;
    try { e = R.buildEntry(c, f, u, randomUUID(), new Date().toISOString()); } catch (x) { return fail(400, (x as Error).message); }
    const fam = c.accounts.find(a => a.id === f.fromId)!.owner;
    const toFam = f.toId ? c.accounts.find(a => a.id === f.toId)?.owner : undefined;
    store.tx(() => { store.insertEntry(e); store.audit(u, fam.kind === 'family' ? fam.id : toFam?.kind === 'family' ? toFam.id : null, `Recorded ${f.type}`, `${e.memo}, ${R.fmt(f.amount, e.postings[0].currency)}`); });
    return view(u);
  });

  // tasks and calendar
  on('POST', '/api/tasks', ({ uid, body }) => {
    const u = need(uid), c = store.core(), fid = str(body, 'familyId', 64), assignee = str(body, 'assigneeId', 64);
    if (!R.canAddTask(c, u, fid)) fail(403, 'Your role can tick off tasks but not add them.');
    if (!R.roleIn(c, assignee, fid) || R.roleIn(c, assignee, fid) === 'extended') fail(400, 'Assign the task to someone in the household.');
    const title = str(body, 'title', 120), due = date(body, 'due');
    store.tx(() => { store.run('INSERT INTO tasks (id, family_id, title, assignee_id, due, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', randomUUID(), fid, title, assignee, due, u, new Date().toISOString()); store.audit(u, fid, 'Added task', title); });
    return view(u);
  });
  on('POST', '/api/tasks/:id/toggle', ({ uid, params: [tid] }) => {
    const u = need(uid), c = store.core(), t = c.tasks.find(x => x.id === tid);
    if (!t || !R.canSeeTask(c, u, t)) fail(404, 'Task not found.');
    if (!R.canCompleteTask(c, u, t!)) fail(403, 'Only the person it is assigned to, or a parent, can tick this.');
    store.tx(() => { store.run('UPDATE tasks SET done = ? WHERE id = ?', t!.done ? 0 : 1, tid); store.audit(u, t!.familyId, t!.done ? 'Reopened task' : 'Completed task', t!.title); });
    return view(u);
  });
  on('POST', '/api/events', ({ uid, body }) => {
    const u = need(uid), c = store.core(), share = str(body, 'share', 64), title = str(body, 'title', 120), d = date(body, 'date');
    const time = optStr(body, 'time', 5); if (time && !/^\d{2}:\d{2}$/.test(time)) fail(400, 'time must look like 09:30.');
    if (share !== 'me' && !R.canShareFamilyEvent(c, u, share)) fail(403, 'You cannot add events to that family.');
    store.tx(() => { store.run('INSERT INTO events (id, title, date, time, owner_kind, owner_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', randomUUID(), title, d, time || null, share === 'me' ? 'person' : 'family', share === 'me' ? u : share, u, new Date().toISOString());
      store.audit(u, share === 'me' ? null : share, 'Added event', `${title}${share === 'me' ? ' (private)' : ''}`); });
    return view(u);
  });

  // ---------- static files ----------
  const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon' };
  function serveStatic(path: string, res: ServerResponse) {
    const rel = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, '');
    let file = join(cfg.staticDir, rel);
    if (!file.startsWith(cfg.staticDir) || !rel || !existsSync(file) || !extname(file)) file = join(cfg.staticDir, 'index.html');
    if (!existsSync(file)) { res.writeHead(404); res.end('Not built yet. Run npm run build.'); return; }
    const isHtml = file.endsWith('.html');
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600' });
    res.end(readFileSync(file));
  }

  // ---------- request handling ----------
  const SEC_HEADERS = {
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    ...(cfg.secureCookies ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
  async function handle(req: IncomingMessage, res: ServerResponse) {
    for (const [k, v] of Object.entries(SEC_HEADERS)) res.setHeader(k, v);
    const url = new URL(req.url || '/', 'http://x'), method = req.method || 'GET';
    if (!url.pathname.startsWith('/api/')) { if (method !== 'GET' && method !== 'HEAD') { res.writeHead(405); res.end(); return; } serveStatic(url.pathname, res); return; }
    // Behind a proxy, the address the proxy itself saw is the LAST one in X-Forwarded-For; earlier ones are whatever the visitor sent, and could be made up.
    const ip = (cfg.trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop()!.trim() : '') || req.socket.remoteAddress || '?';
    try {
      if (method !== 'GET') {
        // Cross-site request protection: same origin only, plus a custom header a form cannot send.
        if (req.headers.origin !== origin) fail(403, 'Request blocked: wrong origin.');
        if (req.headers['x-lfe'] !== '1') fail(403, 'Request blocked: missing header.');
      }
      const route = routes.find(([m, re]) => m === method && re.test(url.pathname));
      if (!route) fail(404, 'Not found.');
      let body: Body = {};
      if ((method === 'POST' || method === 'PATCH') && !route![3]) {
        if (!String(req.headers['content-type'] || '').startsWith('application/json')) fail(415, 'Send JSON.');
        const chunks: Buffer[] = []; let size = 0;
        for await (const ch of req) { size += (ch as Buffer).length; if (size > 64 * 1024) fail(413, 'Request too large.'); chunks.push(ch as Buffer); }
        try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { fail(400, 'Malformed JSON.'); }
        if (typeof body !== 'object' || body === null || Array.isArray(body)) fail(400, 'Send a JSON object.');
      }
      const params = route![1].exec(url.pathname)!.slice(1);
      const out = await route![2]({ req, res, uid: userFrom(req), body, params, ip, query: url.searchParams });
      if (out === RESPONDED) return;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(new Date().toISOString(), method, url.pathname, e);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: status === 500 ? 'Something went wrong on the server.' : (e as Error).message }));
    }
  }
  const server = createServer((req, res) => { handle(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch { /* closed */ } }); });
  // clean up expired sessions every hour
  const sweep = setInterval(() => store.run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString()), 3600_000); sweep.unref();
  return { server, store, filesDir };
}