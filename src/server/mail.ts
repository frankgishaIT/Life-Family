// Sends email over SMTP with Node's own network modules (no extra packages).
// Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM and SMTP_SECURE in the environment.
// Without SMTP_HOST, nothing is sent: the message is printed in the terminal instead, for testing on a computer.
import { connect as tcp, Socket } from 'node:net';
import { connect as tlsConnect, TLSSocket } from 'node:tls';
import { randomUUID } from 'node:crypto';

export interface Mail { to: string; subject: string; text: string }
export type Mailer = (m: Mail) => Promise<void>;
export interface SmtpConfig { host: string; port: number; user?: string; pass?: string; from: string; secure: 'ssl' | 'starttls' | 'none' }

export function smtpFromEnv(env: NodeJS.ProcessEnv): SmtpConfig | null {
  if (!env.SMTP_HOST) return null;
  const secure = (env.SMTP_SECURE || (env.SMTP_PORT === '465' ? 'ssl' : 'starttls')) as SmtpConfig['secure'];
  if (!['ssl', 'starttls', 'none'].includes(secure)) throw new Error('SMTP_SECURE must be ssl, starttls or none.');
  if (!env.MAIL_FROM) throw new Error('Set MAIL_FROM, the address emails come from, for example "Life & Family <no-reply@your-domain.rw>".');
  return { host: env.SMTP_HOST, port: Number(env.SMTP_PORT || (secure === 'ssl' ? 465 : 587)), user: env.SMTP_USER, pass: env.SMTP_PASS, from: env.MAIL_FROM, secure };
}

/** The mailer the app uses: real SMTP when configured, otherwise the terminal. */
export function makeMailer(smtp: SmtpConfig | null, log: (s: string) => void = console.log): Mailer {
  if (!smtp) return async m => { log(`\n--- Email not sent (no SMTP set up). To: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n---\n`); };
  return m => sendSmtp(smtp, m);
}

const header = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
const addr = (from: string) => (/<([^>]+)>/.exec(from)?.[1] || from).trim();
const clean = (s: string) => s.replace(/[\r\n]/g, ' ');

export async function sendSmtp(c: SmtpConfig, m: Mail): Promise<void> {
  let sock: Socket | TLSSocket = c.secure === 'ssl' ? tlsConnect({ host: c.host, port: c.port, servername: c.host }) : tcp({ host: c.host, port: c.port });
  sock.setTimeout(20_000);
  // replies arrive line by line; a reply ends with a line whose code is followed by a space ("250 OK", not "250-…")
  let buf = '', lines: string[] = [];
  const pending: string[] = [], waiters: ((reply: string) => void)[] = [];
  const deliver = (r: string) => { const w = waiters.shift(); if (w) w(r); else pending.push(r); };
  const onData = (d: Buffer) => {
    buf += d.toString('utf8');
    let i: number;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2); lines.push(line);
      if (/^\d{3}( |$)/.test(line)) { deliver(lines.join('\r\n')); lines = []; }
    }
  };
  const fail = (e: Error) => { deliver(`ERR ${e.message}`); while (waiters.length) waiters.shift()!(`ERR ${e.message}`); };
  const attach = (s: Socket | TLSSocket) => { s.on('data', onData); s.on('error', fail); s.on('timeout', () => { fail(new Error('timed out')); s.destroy(); }); };
  attach(sock);
  const read = () => new Promise<string>(r => { const p = pending.shift(); if (p !== undefined) r(p); else waiters.push(r); });
  const expect = async (code: number, what: string) => { const r = await read(); if (!r.startsWith(String(code))) throw new Error(`Email server refused ${what}: ${r.trim().split('\r\n').pop()}`); return r; };
  const send = (line: string) => sock.write(line + '\r\n');
  try {
    if (c.secure === 'ssl') await new Promise<void>((res, rej) => { (sock as TLSSocket).once('secureConnect', () => res()); sock.once('error', rej); });
    await expect(220, 'the connection');
    send(`EHLO ${addr(c.from).split('@')[1] || 'localhost'}`); await expect(250, 'EHLO');
    if (c.secure === 'starttls') {
      send('STARTTLS'); await expect(220, 'STARTTLS');
      sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('timeout');
      sock = tlsConnect({ socket: sock as Socket, servername: c.host });
      await new Promise<void>((res, rej) => { (sock as TLSSocket).once('secureConnect', () => res()); sock.once('error', rej); });
      attach(sock);
      send(`EHLO ${addr(c.from).split('@')[1] || 'localhost'}`); await expect(250, 'EHLO');
    }
    if (c.user) {
      send(`AUTH PLAIN ${Buffer.from(`\0${c.user}\0${c.pass || ''}`).toString('base64')}`); await expect(235, 'the username or password');
    }
    send(`MAIL FROM:<${addr(c.from)}>`); await expect(250, 'the sender');
    send(`RCPT TO:<${clean(m.to)}>`); await expect(250, 'the recipient');
    send('DATA'); await expect(354, 'the message');
    const body = Buffer.from(m.text, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
    const msg = [`From: ${clean(c.from)}`, `To: ${clean(m.to)}`, `Subject: ${header(clean(m.subject))}`, `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${randomUUID()}@${addr(c.from).split('@')[1] || 'localhost'}>`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body, '.'].join('\r\n');
    send(msg); await expect(250, 'the message');
    send('QUIT');
  } finally { sock.end(); }
}