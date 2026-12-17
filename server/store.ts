import { mkdirSync, closeSync, fchmodSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { History, ProviderError, Turn } from '../shared/chat.ts';
import type { Completion, Message } from './llm.ts';

const PAGE = 25;
const columns = 'id, request_id AS requestId, prompt, answer, status, error, created_at AS createdAt, answered_at AS answeredAt';

export class Store {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const file = openSync(path, 'a', 0o600);
      try {
        fchmodSync(file, 0o600);
      } finally {
        closeSync(file);
      }
    }
    const db = new DatabaseSync(path);
    this.db = db;
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    db.exec(`
      BEGIN;
      CREATE TABLE IF NOT EXISTS turns (
        id INTEGER PRIMARY KEY,
        request_id TEXT NOT NULL UNIQUE,
        prompt TEXT NOT NULL,
        answer TEXT,
        status TEXT NOT NULL CHECK (status IN ('pending', 'answered', 'failed')),
        error TEXT,
        created_at INTEGER NOT NULL,
        answered_at INTEGER
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS one_pending_turn ON turns(status) WHERE status = 'pending';

      CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL) STRICT;

      CREATE TABLE IF NOT EXISTS llm_calls (
        id INTEGER PRIMARY KEY,
        started_at INTEGER NOT NULL,
        model TEXT NOT NULL,
        duration_ms INTEGER,
        input_tokens INTEGER,
        output_tokens INTEGER,
        cached_tokens INTEGER
      ) STRICT;
      CREATE INDEX IF NOT EXISTS llm_calls_model_started ON llm_calls(model, started_at);
      COMMIT;
    `);
  }

  close() {
    this.db.close();
  }

  recover() {
    this.db.exec("UPDATE turns SET status = 'failed', error = 'interrupted' WHERE status = 'pending'");
  }

  history(before?: number): History {
    const rows = (before === undefined
      ? this.db.prepare(`SELECT ${columns} FROM turns ORDER BY id DESC LIMIT ?`).all(PAGE + 1)
      : this.db.prepare(`SELECT ${columns} FROM turns WHERE id < ? ORDER BY id DESC LIMIT ?`).all(before, PAGE + 1)
    ) as unknown as Turn[];
    return { turns: rows.slice(0, PAGE).reverse(), hasOlder: rows.length > PAGE };
  }

  find(id: number) {
    return this.db.prepare(`SELECT ${columns} FROM turns WHERE id = ?`).get(id) as unknown as Turn | undefined;
  }

  findRequest(requestId: string) {
    return this.db.prepare(`SELECT ${columns} FROM turns WHERE request_id = ?`).get(requestId) as unknown as Turn | undefined;
  }

  hasPending() {
    return Boolean(this.db.prepare("SELECT 1 FROM turns WHERE status = 'pending'").get());
  }

  add(requestId: string, prompt: string) {
    this.db.prepare("INSERT INTO turns (request_id, prompt, status, created_at) VALUES (?, ?, 'pending', ?)")
      .run(requestId, prompt, Date.now());
    return this.findRequest(requestId)!;
  }

  retry(id: number) {
    this.db.prepare("UPDATE turns SET status = 'pending', error = NULL WHERE id = ? AND status = 'failed'").run(id);
  }

  fail(id: number, error: ProviderError) {
    this.db.prepare("UPDATE turns SET status = 'failed', error = ? WHERE id = ?").run(error, id);
  }

  answer(id: number, reply: string) {
    this.db.prepare("UPDATE turns SET status = 'answered', answer = ?, answered_at = ? WHERE id = ?")
      .run(reply, Date.now(), id);
  }

  context(turn: Turn): Message[] {
    const prior = this.db.prepare("SELECT prompt, answer FROM turns WHERE status = 'answered' AND id < ? ORDER BY id DESC LIMIT 4")
      .all(turn.id) as { prompt: string; answer: string }[];
    return [
      ...prior.reverse().flatMap(({ prompt, answer }): Message[] => [
        { role: 'user', content: prompt.slice(-800) },
        { role: 'assistant', content: answer.slice(-800) },
      ]),
      { role: 'user', content: turn.prompt },
    ];
  }

  reserveCall(model: string, limit: number) {
    const started = Date.now();
    const row = this.db.prepare(`
      INSERT INTO llm_calls (started_at, model)
      SELECT ?, ? WHERE (SELECT count(*) FROM llm_calls WHERE model = ? AND started_at >= ?) < ?
      RETURNING id
    `).get(started, model, model, started - 86_400_000, limit);
    return row ? Number(row.id) : null;
  }

  recordCall(id: number, duration: number, completion?: Completion) {
    this.db.prepare('UPDATE llm_calls SET duration_ms = ?, input_tokens = ?, output_tokens = ?, cached_tokens = ? WHERE id = ?')
      .run(duration, completion?.inputTokens ?? null, completion?.outputTokens ?? null, completion?.cachedTokens ?? null, id);
  }

  createSession(digest: string, expiresAt: number) {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());
    this.db.prepare('INSERT INTO sessions (digest, expires_at) VALUES (?, ?)').run(digest, expiresAt);
  }

  hasSession(digest: string) {
    return Boolean(this.db.prepare('SELECT 1 FROM sessions WHERE digest = ? AND expires_at > ?').get(digest, Date.now()));
  }

  deleteSession(digest: string) {
    this.db.prepare('DELETE FROM sessions WHERE digest = ?').run(digest);
  }
}
