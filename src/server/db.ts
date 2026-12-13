// All storage lives in this file. SQLite (built into Node 22) for the first release;
// moving to PostgreSQL later means rewriting this module only.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Core, Account, Entry, Role, Currency, Trust, EntryType } from '../shared/rules';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, user_agent TEXT);
CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memberships (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  role TEXT NOT NULL, joined_at TEXT NOT NULL, PRIMARY KEY (user_id, family_id));
CREATE TABLE IF NOT EXISTS invites (
  code_hash TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE, role TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_by TEXT, used_at TEXT);
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL DEFAULT '', type TEXT NOT NULL, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL,
  currency TEXT NOT NULL, trust TEXT NOT NULL DEFAULT 'recorded', trust_note TEXT, custodian_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY, date TEXT NOT NULL, type TEXT NOT NULL, memo TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS postings (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE RESTRICT, line TEXT NOT NULL, amount INTEGER NOT NULL, currency TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS postings_line ON postings(line);
CREATE TABLE IF NOT EXISTS grants (
  resource TEXT NOT NULL, grantee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, level TEXT NOT NULL, granted_by TEXT NOT NULL,
  created_at TEXT NOT NULL, PRIMARY KEY (resource, grantee_id));
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE, title TEXT NOT NULL, assignee_id TEXT NOT NULL,
  due TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, date TEXT NOT NULL, time TEXT, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor_id TEXT NOT NULL, family_id TEXT, action TEXT NOT NULL, detail TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- release 0.2: assets
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL, currency TEXT NOT NULL, details TEXT NOT NULL DEFAULT '{}',
  acquired_date TEXT, acquired_price INTEGER, acquired_method TEXT, status TEXT NOT NULL DEFAULT 'active', created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS asset_shares (
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, pct INTEGER NOT NULL,
  PRIMARY KEY (asset_id, owner_kind, owner_id));
CREATE TABLE IF NOT EXISTS asset_valuations (
  id TEXT PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets(id), date TEXT NOT NULL, value INTEGER NOT NULL, method TEXT NOT NULL,
  source TEXT NOT NULL, status TEXT NOT NULL, by_id TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS asset_events (
  id TEXT PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets(id), date TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL,
  corrects TEXT, by_id TEXT NOT NULL, at TEXT NOT NULL);
-- release 0.2: messages
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, family_id TEXT REFERENCES families(id) ON DELETE CASCADE, a_id TEXT, b_id TEXT, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS conv_family ON conversations(family_id) WHERE kind = 'family';
CREATE UNIQUE INDEX IF NOT EXISTS conv_direct ON conversations(a_id, b_id) WHERE kind = 'direct';
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, conv_id TEXT NOT NULL REFERENCES conversations(id), sender_id TEXT NOT NULL, body TEXT NOT NULL,
  doc_id TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(conv_id, id);
CREATE TABLE IF NOT EXISTS reads (user_id TEXT NOT NULL, conv_id TEXT NOT NULL, last_id INTEGER NOT NULL, PRIMARY KEY (user_id, conv_id));
-- release 0.2: document library
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, person_id TEXT, asset_id TEXT,
  issued TEXT, expires TEXT, notes TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL, archived_at TEXT);
CREATE TABLE IF NOT EXISTS doc_versions (
  id TEXT PRIMARY KEY, doc_id TEXT NOT NULL REFERENCES documents(id), v INTEGER NOT NULL, file_name TEXT NOT NULL, size INTEGER NOT NULL,
  mime TEXT NOT NULL, sha256 TEXT NOT NULL, uploaded_by TEXT NOT NULL, uploaded_at TEXT NOT NULL, UNIQUE (doc_id, v));
CREATE TABLE IF NOT EXISTS doc_grants (
  doc_id TEXT NOT NULL REFERENCES documents(id), grantee_id TEXT NOT NULL, download INTEGER NOT NULL DEFAULT 0, granted_by TEXT NOT NULL,
  created_at TEXT NOT NULL, PRIMARY KEY (doc_id, grantee_id));
CREATE TABLE IF NOT EXISTS doc_access (id INTEGER PRIMARY KEY AUTOINCREMENT, doc_id TEXT NOT NULL, by_id TEXT NOT NULL, action TEXT NOT NULL, at TEXT NOT NULL);
-- release 0.3: planning (budgets, savings goals, debts and loans, income sources)
CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, name TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT '', category TEXT NOT NULL,
  period TEXT NOT NULL, start TEXT NOT NULL, end TEXT, planned INTEGER NOT NULL, currency TEXT NOT NULL, responsible_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT 'medium', status TEXT NOT NULL DEFAULT 'active', created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS budget_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, budget_id TEXT NOT NULL REFERENCES budgets(id), old_planned INTEGER, new_planned INTEGER NOT NULL,
  reason TEXT NOT NULL, by_id TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, target INTEGER NOT NULL,
  currency TEXT NOT NULL, target_date TEXT, account_id TEXT, frequency TEXT NOT NULL DEFAULT 'monthly', responsible_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS goal_moves (
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL REFERENCES goals(id), kind TEXT NOT NULL, amount INTEGER NOT NULL, date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', entry_id TEXT, by_id TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS debts (
  id TEXT PRIMARY KEY, owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, direction TEXT NOT NULL, counterparty TEXT NOT NULL, purpose TEXT NOT NULL DEFAULT '',
  principal INTEGER NOT NULL, currency TEXT NOT NULL, rate REAL, start TEXT NOT NULL, due TEXT, installment INTEGER, collateral TEXT NOT NULL DEFAULT '',
  doc_id TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS debt_moves (
  id TEXT PRIMARY KEY, debt_id TEXT NOT NULL REFERENCES debts(id), kind TEXT NOT NULL, amount INTEGER NOT NULL, date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', entry_id TEXT, by_id TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS income_sources (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, payer TEXT NOT NULL DEFAULT '', amount INTEGER NOT NULL,
  currency TEXT NOT NULL, frequency TEXT NOT NULL, next_date TEXT, variable INTEGER NOT NULL DEFAULT 0, reliability TEXT NOT NULL DEFAULT 'medium',
  verification TEXT NOT NULL DEFAULT 'unverified', doc_id TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
-- release 0.5: forgotten passwords. Only a hash of each link or code is kept.
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), kind TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS income_receipts (
  id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES income_sources(id), entry_id TEXT NOT NULL, date TEXT NOT NULL, amount INTEGER NOT NULL, at TEXT NOT NULL);
`;
// Ledger rows are append-only: corrections are new entries, never edits.
const TRIGGERS = `
CREATE TRIGGER IF NOT EXISTS no_update_postings BEFORE UPDATE ON postings BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_postings BEFORE DELETE ON postings BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_entries BEFORE UPDATE ON entries BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_entries BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_audit BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_audit BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_asset_valuations BEFORE UPDATE ON asset_valuations BEGIN SELECT RAISE(ABORT, 'asset_valuations is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_asset_valuations BEFORE DELETE ON asset_valuations BEGIN SELECT RAISE(ABORT, 'asset_valuations is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_asset_events BEFORE UPDATE ON asset_events BEGIN SELECT RAISE(ABORT, 'asset_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_asset_events BEFORE DELETE ON asset_events BEGIN SELECT RAISE(ABORT, 'asset_events is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_messages BEFORE UPDATE ON messages BEGIN SELECT RAISE(ABORT, 'messages is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_messages BEFORE DELETE ON messages BEGIN SELECT RAISE(ABORT, 'messages is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_doc_versions BEFORE UPDATE ON doc_versions BEGIN SELECT RAISE(ABORT, 'doc_versions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_doc_versions BEFORE DELETE ON doc_versions BEGIN SELECT RAISE(ABORT, 'doc_versions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_doc_access BEFORE UPDATE ON doc_access BEGIN SELECT RAISE(ABORT, 'doc_access is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_doc_access BEFORE DELETE ON doc_access BEGIN SELECT RAISE(ABORT, 'doc_access is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_budget_revisions BEFORE UPDATE ON budget_revisions BEGIN SELECT RAISE(ABORT, 'budget_revisions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_budget_revisions BEFORE DELETE ON budget_revisions BEGIN SELECT RAISE(ABORT, 'budget_revisions is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_goal_moves BEFORE UPDATE ON goal_moves BEGIN SELECT RAISE(ABORT, 'goal_moves is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_goal_moves BEFORE DELETE ON goal_moves BEGIN SELECT RAISE(ABORT, 'goal_moves is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_debt_moves BEFORE UPDATE ON debt_moves BEGIN SELECT RAISE(ABORT, 'debt_moves is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_debt_moves BEFORE DELETE ON debt_moves BEGIN SELECT RAISE(ABORT, 'debt_moves is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_update_income_receipts BEFORE UPDATE ON income_receipts BEGIN SELECT RAISE(ABORT, 'income_receipts is append-only'); END;
CREATE TRIGGER IF NOT EXISTS no_delete_income_receipts BEFORE DELETE ON income_receipts BEGIN SELECT RAISE(ABORT, 'income_receipts is append-only'); END;
`;

type Row = Record<string, unknown>;
export class Store {
  db: DatabaseSync;
  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(SCHEMA); this.db.exec(TRIGGERS);
    // release 0.4: each person's language (en, rw, fr)
    if (!(this.db.prepare('PRAGMA table_info(users)').all() as Row[]).some(c => c.name === 'lang')) this.db.exec("ALTER TABLE users ADD COLUMN lang TEXT NOT NULL DEFAULT 'en'");
    // release 0.6: a deleted family is kept (its audit lines still name it) but hidden everywhere
    if (!(this.db.prepare('PRAGMA table_info(families)').all() as Row[]).some(c => c.name === 'deleted_at')) this.db.exec('ALTER TABLE families ADD COLUMN deleted_at TEXT');
    this.db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', '6')").run();
    this.db.prepare("UPDATE meta SET value = '6' WHERE key = 'schema_version' AND value IN ('1', '2', '3', '4', '5')").run();
  }
  all(sql: string, ...p: (string | number | null)[]): Row[] { return this.db.prepare(sql).all(...p) as Row[]; }
  get(sql: string, ...p: (string | number | null)[]): Row | undefined { return this.db.prepare(sql).get(...p) as Row | undefined; }
  run(sql: string, ...p: (string | number | null)[]) { return this.db.prepare(sql).run(...p); }
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; } catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  audit(actor: string, familyId: string | null, action: string, detail: string) {
    this.run('INSERT INTO audit (at, actor_id, family_id, action, detail) VALUES (?, ?, ?, ?, ?)', new Date().toISOString(), actor, familyId, action, detail.slice(0, 300));
  }

  /** Loads what the rules need. Fine for one family server; replace with targeted queries as data grows. */
  core(): Core {
    const people = this.all('SELECT id, name FROM users').map(r => ({ id: String(r.id), name: String(r.name) }));
    const families = this.all('SELECT id, name, kind FROM families WHERE deleted_at IS NULL').map(r => ({ id: String(r.id), name: String(r.name), kind: String(r.kind) }));
    const memberships = this.all('SELECT user_id, family_id, role FROM memberships').map(r => ({ personId: String(r.user_id), familyId: String(r.family_id), role: r.role as Role }));
    const accounts: Account[] = this.all('SELECT * FROM accounts ORDER BY created_at').map(r => ({
      id: String(r.id), name: String(r.name), provider: String(r.provider), type: String(r.type), owner: { kind: r.owner_kind as 'person' | 'family', id: String(r.owner_id) },
      currency: r.currency as Currency, trust: r.trust as Trust, trustNote: (r.trust_note as string) ?? undefined, custodianId: (r.custodian_id as string) ?? undefined }));
    const posts = new Map<string, Entry['postings']>();
    for (const p of this.all('SELECT entry_id, line, amount, currency FROM postings')) {
      const k = String(p.entry_id); if (!posts.has(k)) posts.set(k, []);
      posts.get(k)!.push({ line: String(p.line), amount: Number(p.amount), currency: p.currency as Currency });
    }
    const entries: Entry[] = this.all('SELECT * FROM entries ORDER BY date, created_at').map(r => ({
      id: String(r.id), date: String(r.date), type: r.type as EntryType, memo: String(r.memo), createdBy: String(r.created_by), createdAt: String(r.created_at), postings: posts.get(String(r.id)) || [] }));
    const grants = this.all('SELECT resource, grantee_id, granted_by FROM grants').map(r => ({ resource: String(r.resource), granteeId: String(r.grantee_id), level: 'view' as const, grantedBy: String(r.granted_by) }));
    const tasks = this.all('SELECT * FROM tasks ORDER BY due').map(r => ({ id: String(r.id), familyId: String(r.family_id), title: String(r.title), assigneeId: String(r.assignee_id), due: String(r.due), done: !!r.done, createdBy: String(r.created_by) }));
    const events = this.all('SELECT * FROM events ORDER BY date').map(r => ({ id: String(r.id), title: String(r.title), date: String(r.date), time: (r.time as string) || undefined, owner: { kind: r.owner_kind as 'person' | 'family', id: String(r.owner_id) } }));
    return { people, families, memberships, accounts, entries, grants, tasks, events };
  }
  insertEntry(e: Entry) {
    this.run('INSERT INTO entries (id, date, type, memo, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', e.id, e.date, e.type, e.memo, e.createdBy, e.createdAt);
    for (const p of e.postings) this.run('INSERT INTO postings (entry_id, line, amount, currency) VALUES (?, ?, ?, ?)', e.id, p.line, p.amount, p.currency);
  }
  /** Copies the live database to a file while the app keeps running. */
  backup(to: string) { this.db.exec(`VACUUM INTO '${to.replace(/'/g, "''")}'`); }
}