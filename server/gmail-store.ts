import type { DatabaseSync } from 'node:sqlite';
import type { GmailCapture, GmailRule } from '../shared/gmail.ts';

interface SyncState {
  account: string;
  cursor: string;
  page: string | null;
  recovery: string | null;
  lastSync: number;
}

type Capture = GmailCapture & { account: string; target: string };

export class GmailStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS gmail_token (id INTEGER PRIMARY KEY CHECK (id = 1), token TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS gmail_sync (
        id INTEGER PRIMARY KEY CHECK (id = 1), account TEXT NOT NULL, cursor TEXT NOT NULL,
        page TEXT, recovery TEXT, last_sync INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS gmail_seen (account TEXT NOT NULL, message TEXT NOT NULL, PRIMARY KEY (account, message)) STRICT;
      CREATE TABLE IF NOT EXISTS gmail_captures (turn_id INTEGER PRIMARY KEY REFERENCES turns(id), payload TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS gmail_private_turns (turn_id INTEGER PRIMARY KEY REFERENCES turns(id)) STRICT;
      CREATE TABLE IF NOT EXISTS gmail_rules (
        id INTEGER PRIMARY KEY, account TEXT NOT NULL, target TEXT NOT NULL, course TEXT NOT NULL, sender TEXT NOT NULL,
        source_turn INTEGER NOT NULL REFERENCES turns(id), created_at INTEGER NOT NULL, revoked_at INTEGER
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS gmail_active_target ON gmail_rules(account, target) WHERE revoked_at IS NULL;
    `);
  }

  token() {
    return this.db.prepare('SELECT token FROM gmail_token WHERE id = 1').get()?.token as string | undefined ?? null;
  }

  saveToken(token: string) {
    this.db.prepare('INSERT OR REPLACE INTO gmail_token VALUES (1, ?)').run(token);
  }

  disconnect() {
    this.db.prepare('DELETE FROM gmail_token').run();
    this.db.prepare('DELETE FROM gmail_sync').run();
    this.clearRules();
  }

  cursor() {
    return this.db.prepare(`SELECT account, cursor, page, recovery, last_sync AS lastSync FROM gmail_sync WHERE id = 1`)
      .get() as unknown as SyncState | undefined;
  }

  saveCursor(state: SyncState) {
    this.db.prepare('INSERT OR REPLACE INTO gmail_sync VALUES (1, ?, ?, ?, ?, ?)')
      .run(state.account, state.cursor, state.page, state.recovery, state.lastSync);
  }

  handled(account: string, id: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM gmail_seen WHERE account = ? AND message = ?').get(account, id));
  }

  ignore(account: string, id: string) {
    this.db.prepare('INSERT OR IGNORE INTO gmail_seen VALUES (?, ?)').run(account, id);
  }

  capture(id: number): Capture | undefined {
    const row = this.db.prepare('SELECT payload FROM gmail_captures WHERE turn_id = ?').get(id);
    return row ? JSON.parse(String(row.payload)) as Capture : undefined;
  }

  markPrivate(id: number) {
    this.db.prepare('INSERT OR IGNORE INTO gmail_private_turns VALUES (?)').run(id);
  }

  create(account: string, id: string, capture: Capture, now: number) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const seen = this.db.prepare('INSERT OR IGNORE INTO gmail_seen VALUES (?, ?)').run(account, id).changes;
      let turnId: number | null = null;
      if (seen) {
        const result = this.db.prepare(`INSERT INTO turns (request_id, prompt, answer, status, created_at, answered_at)
          VALUES (?, '', ?, 'answered', ?, ?)`).run(`gmail:${account}:${id}`, 'Detecté un compromiso en Gmail.', now, now);
        turnId = Number(result.lastInsertRowid);
        this.db.prepare('INSERT INTO gmail_captures VALUES (?, ?)').run(turnId, JSON.stringify(capture));
      }
      this.db.exec('COMMIT');
      return turnId;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  rules(): GmailRule[] {
    return this.db.prepare('SELECT id, course, sender FROM gmail_rules WHERE revoked_at IS NULL ORDER BY course')
      .all() as unknown as GmailRule[];
  }

  allows(capture: Capture) {
    return capture.authenticated && Boolean(this.db.prepare('SELECT 1 FROM gmail_rules WHERE account = ? AND target = ? AND revoked_at IS NULL')
      .get(capture.account, capture.target));
  }

  confirmRule(id: number, capture: Capture) {
    this.db.prepare(`INSERT INTO gmail_rules (account, target, course, sender, source_turn, created_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`).run(capture.account, capture.target, capture.course, capture.sender, id, Date.now());
    return this.db.prepare('SELECT id FROM gmail_rules WHERE account = ? AND target = ? AND revoked_at IS NULL')
      .get(capture.account, capture.target)!.id as number;
  }

  revoke(id: number) {
    this.db.prepare('UPDATE gmail_rules SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(Date.now(), id);
  }

  clearRules() {
    this.db.prepare('UPDATE gmail_rules SET revoked_at = ? WHERE revoked_at IS NULL').run(Date.now());
  }
}
