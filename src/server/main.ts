// Entry point. All settings come from environment variables (see .env.example).
import { resolve } from 'node:path';
import { mkdirSync, existsSync, cpSync } from 'node:fs';
import { createApp } from './app';
import { makeMailer, smtpFromEnv } from './mail';
import { createResetCode, CODE_HOURS } from './reset';

const env = (k: string, d?: string) => { const v = process.env[k] ?? d; if (v === undefined) { console.error(`Missing setting ${k}`); process.exit(1); } return v; };
const publicOrigin = env('PUBLIC_ORIGIN', 'http://localhost:8080');
const cfg = {
  port: Number(env('PORT', '8080')),
  dbFile: resolve(env('DATA_DIR', './data'), 'app.db'),
  publicOrigin,
  staticDir: resolve(env('STATIC_DIR', resolve(__dirname, 'web'))),
  secureCookies: publicOrigin.startsWith('https://'),
  trustProxy: env('TRUST_PROXY', 'false') === 'true',
  mailer: makeMailer(smtpFromEnv(process.env)),
};

if (process.argv[2] === 'reset-password') {
  // For the server operator: a one-time code for someone who cannot use the email link. Check who they are before giving it.
  const email = process.argv[3];
  if (!email) { console.error('Usage: npm run reset-password -- someone@example.com'); process.exit(1); }
  const { store } = createApp(cfg);
  const r = createResetCode(store, email);
  if (!r) { console.error(`No account uses ${email}.`); process.exit(1); }
  console.log(`\nReset code for ${r.name} <${email}>: ${r.code}\nIt works once, for ${CODE_HOURS} hours (until ${new Date(r.expires).toLocaleString()}).\nThey can type it after "Forgot password?" > "I have a reset code", or open:\n${publicOrigin}/#reset=${r.code.replace('-', '')}\n\nGive it only to the person themselves, after checking who they are.\n`);
  process.exit(0);
}

if (process.argv[2] === 'backup') {
  // A consistent copy of the database plus every uploaded file, in one dated folder.
  const { store, filesDir } = createApp(cfg);
  const dir = resolve(env('DATA_DIR', './data'), 'backups', new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(dir, { recursive: true });
  store.backup(resolve(dir, 'app.db'));
  if (existsSync(filesDir)) cpSync(filesDir, resolve(dir, 'files'), { recursive: true });
  console.log(`Backup written to ${dir}`); process.exit(0);
}
if (process.argv[2] === 'seed') {
  // Fills an empty database with sample people and money, through the real API so every rule applies.
  const { server, store } = createApp({ ...cfg, publicOrigin: 'http://127.0.0.1' });
  // An empty database gets everything. A database with the sample people gets whichever later samples it lacks:
  // 0.2 (assets, documents, messages) and 0.3 (budgets, savings, loans, income).
  const hasData = !!store.get('SELECT 1 FROM users LIMIT 1'), sample = !!store.get("SELECT 1 FROM users WHERE email = 'aline@example.com'");
  const need02 = !hasData || (sample && !store.get('SELECT 1 FROM assets LIMIT 1')), need03 = !hasData || (sample && !store.get('SELECT 1 FROM budgets LIMIT 1'));
  if (hasData && !need02 && !need03) {
    console.log('The database already has its own data, or all the sample data. Seed only adds samples to an empty database or to the sample people.'); process.exit(1);
  }
  const extrasOnly = hasData;
  server.listen(0, '127.0.0.1', async () => {
    const port = (server.address() as { port: number }).port;
    const jar: Record<string, string> = {};
    const call = async (who: string, method: string, path: string, body?: unknown) => {
      const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1', 'x-lfe': '1', ...(jar[who] ? { cookie: jar[who] } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const c = r.headers.get('set-cookie'); if (c) jar[who] = c.split(';')[0];
      const data = await r.json(); if (!r.ok) throw new Error(`${path}: ${data.error}`); return data;
    };
    const PW = 'family demo 2026';
    if (!extrasOnly) await base();
    if (need02) await extras();
    if (need03) await plan();
    console.log(`Sample data added. Sign in as aline@, eric@, grace@ or josephine@example.com with the password: ${PW}`);
    server.close(() => process.exit(0));

    async function base() {
    const people = [['Aline', 'Aline Uwase'], ['Eric', 'Eric Uwase'], ['Grace', 'Grace Mukamana'], ['Josephine', 'Josephine Mugisha']];
    for (const [k, n] of people) await call(k, 'POST', '/api/auth/signup', { name: n, email: `${k.toLowerCase()}@example.com`, password: PW });
    let s = await call('Aline', 'POST', '/api/families', { name: 'Uwase family', kind: 'Our household' });
    const uwase = s.families[0].id;
    for (const [k, role] of [['Eric', 'adult'], ['Grace', 'helper']]) { const inv = await call('Aline', 'POST', `/api/families/${uwase}/invites`, { role }); await call(k, 'POST', '/api/invites/accept', { code: inv.code }); }
    s = await call('Josephine', 'POST', '/api/families', { name: 'Mugisha family', kind: "Aline's birth family" });
    const mugisha = s.families[0].id;
    const inv = await call('Josephine', 'POST', `/api/families/${mugisha}/invites`, { role: 'adult' }); await call('Aline', 'POST', '/api/invites/accept', { code: inv.code });
    const id = (st: any, n: string) => st.accounts.find((a: any) => a.name === n).id;
    const me = async (k: string) => (await call(k, 'GET', '/api/state'));
    const graceId = (await me('Grace')).me.id, ericId = (await me('Eric')).me.id;
    await call('Aline', 'POST', '/api/accounts', { name: 'Bank of Kigali', type: 'Current account', provider: 'Bank of Kigali', currency: 'RWF', owner: 'me', opening: 1200000 });
    await call('Aline', 'POST', '/api/accounts', { name: 'MTN MoMo', type: 'Mobile money', provider: 'MTN', currency: 'RWF', owner: 'me', opening: 150000 });
    await call('Eric', 'POST', '/api/accounts', { name: 'Equity Bank', type: 'Savings', provider: 'Equity Bank', currency: 'RWF', owner: 'me', opening: 800000 });
    await call('Eric', 'POST', '/api/accounts', { name: 'M-Pesa', type: 'Mobile money', provider: 'Safaricom', currency: 'KES', owner: 'me', opening: 1500000 });
    await call('Aline', 'POST', '/api/accounts', { name: 'Family pool', type: 'Mobile money', provider: 'MTN', currency: 'RWF', owner: uwase });
    s = await call('Aline', 'POST', '/api/accounts', { name: 'Household cash', type: 'Cash', currency: 'RWF', owner: uwase, custodianId: graceId });
    const A = await me('Aline'), E = await me('Eric'), d = A.today;
    const entry = (k: string, b: object) => call(k, 'POST', '/api/entries', { date: d, ...b });
    await entry('Aline', { type: 'contribution', amount: 200000, fromId: id(A, 'Bank of Kigali'), toId: id(A, 'Family pool') });
    await entry('Eric', { type: 'contribution', amount: 150000, fromId: id(E, 'Equity Bank'), toId: id(A, 'Family pool') });
    await entry('Aline', { type: 'transfer', amount: 30000, fromId: id(A, 'Family pool'), toId: id(A, 'Household cash'), memo: 'Cash for the week' });
    await entry('Aline', { type: 'expense', amount: 96000, category: 'Food', fromId: id(A, 'Family pool'), memo: 'Groceries, Simba' });
    await entry('Grace', { type: 'expense', amount: 12500, category: 'Food', fromId: id(A, 'Household cash'), memo: 'Vegetables, Kimironko market' });
    await entry('Aline', { type: 'income', amount: 950000, category: 'Salary', fromId: id(A, 'Bank of Kigali'), memo: 'Salary' });
    await entry('Aline', { type: 'expense', amount: 20000, category: 'Transport', fromId: id(A, 'MTN MoMo'), memo: 'Moto and bus fares' });
    await entry('Eric', { type: 'expense', amount: 35000, category: 'Transport', fromId: id(E, 'Equity Bank'), memo: 'Fuel' });
    await call('Eric', 'POST', `/api/accounts/${id(E, 'Equity Bank')}/share`, { personId: A.me.id });
    const due = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
    await call('Aline', 'POST', '/api/tasks', { familyId: uwase, title: 'Buy maize flour', assigneeId: ericId, due: due(-1) });
    await call('Aline', 'POST', '/api/tasks', { familyId: uwase, title: 'Clean the water tank', assigneeId: graceId, due: due(1) });
    await call('Aline', 'POST', '/api/events', { title: "Parents' meeting", date: due(7), time: '09:00', share: uwase });
    await call('Aline', 'POST', '/api/events', { title: 'Doctor appointment', date: due(4), time: '14:30', share: 'me' });
    await call('Josephine', 'POST', '/api/events', { title: "Grandma's 70th birthday", date: due(5), share: mugisha });
    }

    async function plan() {
      for (const k of ['Aline', 'Eric', 'Grace', 'Josephine']) if (!jar[k]) await call(k, 'POST', '/api/auth/login', { email: `${k.toLowerCase()}@example.com`, password: PW });
      const A = await call('Aline', 'GET', '/api/state'), E = await call('Eric', 'GET', '/api/state');
      const uwase = A.families.find((f: any) => f.name === 'Uwase family').id, month = new Date().toISOString().slice(0, 7), today = new Date().toISOString().slice(0, 10);
      const acc = (st: any, n: string) => st.accounts.find((a: any) => a.name === n)?.id;
      const later = (m: number) => { const d = new Date(); d.setMonth(d.getMonth() + m); return d.toISOString().slice(0, 10); };
      // budgets
      await call('Aline', 'POST', '/api/budgets', { owner: uwase, name: 'Food for the house', category: 'Food', period: 'monthly', start: `${month}-01`, planned: 150000, currency: 'RWF', priority: 'high', responsibleId: E.people.find((p: any) => p.name.startsWith('Grace'))?.id || A.me.id, source: 'Family pool' });
      await call('Aline', 'POST', '/api/budgets', { owner: uwase, name: 'Transport', category: 'Transport', period: 'monthly', start: `${month}-01`, planned: 60000, currency: 'RWF', priority: 'medium' });
      await call('Aline', 'POST', '/api/budgets', { owner: 'me', name: 'My monthly spending', category: 'All spending', period: 'monthly', start: `${month}-01`, planned: 200000, currency: 'RWF', priority: 'medium' });
      const s1 = await call('Aline', 'GET', '/api/state'), food = s1.budgets.find((b: any) => b.name === 'Food for the house');
      await call('Aline', 'POST', `/api/budgets/${food.id}/revise`, { planned: 130000, reason: 'Harvest season, prices lower' });
      // savings goals
      const g1 = (await call('Aline', 'POST', '/api/goals', { owner: 'me', name: 'Emergency fund', kind: 'Emergency fund', target: 900000, currency: 'RWF', accountId: acc(A, 'MTN MoMo'), frequency: 'monthly', targetDate: later(10) })).goals.find((g: any) => g.name === 'Emergency fund');
      await call('Aline', 'POST', `/api/goals/${g1.id}/deposit`, { amount: 150000, date: today, note: 'Already saved' });
      const g2 = (await call('Aline', 'POST', '/api/goals', { owner: uwase, name: 'School fees, next term', kind: "Children's education", target: 450000, currency: 'RWF', frequency: 'monthly', targetDate: later(4) })).goals.find((g: any) => g.name === 'School fees, next term');
      await call('Eric', 'POST', `/api/goals/${g2.id}/deposit`, { amount: 100000, date: today, fromId: acc(E, 'Equity Bank'), note: 'Ikimina share' });
      // loans
      await call('Aline', 'POST', '/api/debts', { owner: 'me', direction: 'borrowed', counterparty: 'Umwalimu SACCO', purpose: 'Roof repairs', principal: 1200000, currency: 'RWF', rate: 13, start: today, due: later(12), installment: 110000, collateral: 'Salary' });
      await call('Eric', 'POST', '/api/debts', { owner: 'me', direction: 'lent', counterparty: 'Cousin Jean', purpose: 'Moto repair', principal: 80000, currency: 'RWF', start: today, due: later(2) });
      // income sources
      const inc = (await call('Aline', 'POST', '/api/income', { name: 'Salary, hospital', type: 'Salary', payer: 'King Faisal Hospital', amount: 650000, currency: 'RWF', frequency: 'monthly', nextDate: today, reliability: 'high', verification: 'documented' })).income[0];
      await call('Aline', 'POST', `/api/income/${inc.id}/receive`, { amount: 650000, date: today, accountId: acc(A, 'Bank of Kigali') });
      await call('Aline', 'POST', '/api/income', { name: 'Avocado harvest', type: 'Agriculture', payer: 'Market buyers', amount: 300000, currency: 'RWF', frequency: 'quarterly', nextDate: later(2), variable: true, reliability: 'medium', verification: 'unverified' });
    }

    async function extras() {
      for (const k of ['Aline', 'Eric', 'Grace', 'Josephine']) if (!jar[k]) await call(k, 'POST', '/api/auth/login', { email: `${k.toLowerCase()}@example.com`, password: PW });
      const A = await call('Aline', 'GET', '/api/state'), E = await call('Eric', 'GET', '/api/state');
      const fam = (n: string) => A.families.find((f: any) => f.name === n).id, uwase = fam('Uwase family'), mugisha = fam('Mugisha family');
      const pid = (n: string) => A.people.find((p: any) => p.name.startsWith(n)).id;
      const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
      // assets
      let s = await call('Aline', 'POST', '/api/assets', { name: 'Plot in Kacyiru', category: 'Land', currency: 'RWF', acquiredDate: '2019-01-15', acquiredPrice: 15000000, acquiredMethod: 'Purchase',
        details: { Province: 'Kigali City', District: 'Gasabo', Sector: 'Kacyiru', 'Parcel number (UPI)': '1/02/03/04/5678', 'Size (m²)': '600', Use: 'Residential' },
        owners: [{ kind: 'person', id: A.me.id, pct: 60 }, { kind: 'person', id: E.me.id, pct: 40 }] });
      const plot = s.assets.find((a: any) => a.name === 'Plot in Kacyiru');
      await call('Eric', 'POST', `/api/assets/${plot.id}/valuations`, { date: ago(40), value: 24000000, method: 'Professional valuation', source: 'Licensed valuer, Kigali', status: 'estimate' });
      await call('Aline', 'POST', `/api/assets/${plot.id}/events`, { date: ago(20), title: 'Boundary marks replaced', detail: 'Sector land officer visited' });
      s = await call('Aline', 'POST', '/api/assets', { name: 'Toyota RAV4', category: 'Vehicle', currency: 'RWF', acquiredDate: '2022-06-01', acquiredPrice: 18000000, value: 14500000,
        details: { 'Make and model': 'Toyota RAV4', Year: '2016', Registration: 'RAD 123 A', 'Mileage (km)': '98000' }, owners: [{ kind: 'family', id: uwase, pct: 100 }] });
      const car = s.assets.find((a: any) => a.name === 'Toyota RAV4');
      await call('Aline', 'POST', '/api/assets', { name: 'Dairy cows (3)', category: 'Livestock', currency: 'RWF', value: 2400000, details: { Animal: 'Cows', 'How many': '3', Breed: 'Friesian', 'Kept at': 'Bugesera' }, owners: [{ kind: 'family', id: uwase, pct: 100 }] });
      await call('Josephine', 'POST', '/api/assets', { name: 'Family house, Huye', category: 'House', currency: 'RWF', value: 45000000, details: { Province: 'Southern', District: 'Huye', Rooms: '5', Use: 'Family home' }, owners: [{ kind: 'family', id: mugisha, pct: 100 }] });
      // documents, each with a small sample PDF
      const doc = async (who: string, meta: object, title: string) => {
        const { id } = await call(who, 'POST', '/api/documents', { title, ...meta });
        const r = await fetch(`http://127.0.0.1:${port}/api/documents/${id}/versions`, { method: 'POST', body: samplePdf(title), headers: { 'content-type': 'application/pdf', 'x-file-name': encodeURIComponent(`${title}.pdf`), origin: 'http://127.0.0.1', 'x-lfe': '1', cookie: jar[who] } });
        if (!r.ok) throw new Error(`upload ${title}: ${(await r.json()).error}`); return id;
      };
      const soon = new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10);
      const idDoc = await doc('Aline', { category: 'Identity', owner: 'me', personId: A.me.id, issued: '2018-03-01', expires: soon }, 'National ID (Aline)');
      await doc('Aline', { category: 'Land and property', owner: uwase, assetId: plot.id, issued: '2019-02-10', notes: 'Original kept in the metal box at home' }, 'Land title, Kacyiru plot');
      await doc('Eric', { category: 'Vehicle', owner: uwase, assetId: car.id, expires: new Date(Date.now() + 200 * 864e5).toISOString().slice(0, 10) }, 'Car insurance, RAV4');
      await doc('Aline', { category: 'Birth and marriage', owner: uwase }, 'Marriage certificate');
      await call('Aline', 'POST', `/api/documents/${idDoc}/share`, { personId: E.me.id, download: false });
      // messages
      const conv = async (who: string) => (await call(who, 'GET', '/api/conversations')) as any[];
      const fc = (await conv('Aline')).find(c => c.kind === 'family' && c.title === 'Uwase family').id;
      const say = (who: string, c: string, body: string, docId?: string) => call(who, 'POST', `/api/conversations/${c}/messages`, { body, docId });
      await say('Aline', fc, 'Muraho! Reminder: parents\' meeting next week at 9.');
      await say('Eric', fc, 'Noted. I will take the car for its inspection on Saturday.');
      await say('Grace', fc, 'Water tank cleaning is planned for tomorrow morning.');
      await say('Aline', fc, 'Thank you Grace. Land title is in the library now.');
      const mc = (await conv('Josephine')).find(c => c.kind === 'family').id;
      await say('Josephine', mc, "Don't forget Grandma's birthday! Bring photos.");
      const dm = (await call('Eric', 'POST', '/api/conversations/direct', { personId: pid('Aline') })).id;
      await say('Eric', dm, 'Can you send me your ID for the school form?');
      await say('Aline', dm, 'Here it is. You can view it but not download it.', idDoc);
      void mugisha;
    }
  });
} else {
const { server } = createApp(cfg);
server.listen(cfg.port, () => console.log(`Life & Family listening on port ${cfg.port} for ${cfg.publicOrigin}`));
const stop = () => server.close(() => process.exit(0));
process.on('SIGTERM', stop); process.on('SIGINT', stop);
}

/** A one-page PDF saying it is sample data, so seeded documents open in the browser. */
function samplePdf(title: string) {
  const t = title.replace(/[()\\]/g, '');
  const text = `BT /F1 20 Tf 60 760 Td (${t}) Tj 0 -32 Td /F1 12 Tf (Sample document created by the Life & Family demo data.) Tj 0 -18 Td (It is not a real document.) Tj ET`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}