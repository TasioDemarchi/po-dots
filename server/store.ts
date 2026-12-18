import { mkdirSync, closeSync, fchmodSync, openSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { History, ProviderError, Turn } from '../shared/chat.ts';
import type { Completion } from './llm.ts';
import { buildContext, defaultContextPolicy, isMemoryCommand } from './context.ts';
import type { ContextPolicy, ContextTurn } from './context.ts';
import type { Operation } from './agenda.ts';
import { MemoryStore } from './memory.ts';
import type { PendingMemory } from './memory.ts';
import { ReminderStore } from './reminder-store.ts';
import { GmailStore } from './gmail-store.ts';
import type { GmailCapture } from '../shared/gmail.ts';

const PAGE = 25;
const columns = `id, request_id AS requestId, prompt, answer, status, error, created_at AS createdAt, answered_at AS answeredAt,
  (SELECT payload FROM operations WHERE turn_id = turns.id) AS operation,
  (SELECT payload FROM memory_proposals WHERE turn_id = turns.id) AS memoryOperation,
  (SELECT json_remove(json_set(payload, '$.ruleId', (SELECT id FROM gmail_rules
    WHERE account = json_extract(payload, '$.account') AND target = json_extract(payload, '$.target') AND revoked_at IS NULL)),
    '$.account', '$.target') FROM gmail_captures WHERE turn_id = turns.id) AS gmailCapture`;
type TurnRow = Turn & { operation: string | null; memoryOperation: string | null; gmailCapture: string | null };

function fromRow(row: TurnRow): Turn {
  const { operation, memoryOperation, gmailCapture, ...turn } = row;
  if (operation) turn.commitment = (JSON.parse(operation) as Operation).result;
  if (memoryOperation) turn.memory = (JSON.parse(memoryOperation) as PendingMemory).result;
  if (gmailCapture) {
    const capture = JSON.parse(gmailCapture) as GmailCapture & { ruleId: number | null };
    const { ruleId, ...details } = capture;
    turn.gmail = { ...details, ruleId: ruleId ?? undefined, attempted: Boolean(operation && (JSON.parse(operation) as Operation).attempted) };
  }
  return turn;
}

export class Store {
  private readonly db: DatabaseSync;
  readonly memory: MemoryStore;
  readonly reminders: ReminderStore;
  readonly gmail: GmailStore;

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
      CREATE TABLE IF NOT EXISTS operations (turn_id INTEGER PRIMARY KEY REFERENCES turns(id), payload TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS google_connection (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), refresh_token TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS operation_audit (turn_id INTEGER NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL) STRICT;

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

      CREATE TABLE IF NOT EXISTS llm_context_sessions (
        id INTEGER PRIMARY KEY, model TEXT NOT NULL, first_turn_id INTEGER NOT NULL REFERENCES turns(id),
        last_at INTEGER NOT NULL, calls INTEGER NOT NULL, reason TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS llm_context_sessions_model ON llm_context_sessions(model, id);
      CREATE TABLE IF NOT EXISTS llm_call_context (
        call_id INTEGER PRIMARY KEY REFERENCES llm_calls(id), session_id INTEGER NOT NULL REFERENCES llm_context_sessions(id),
        turn_id INTEGER NOT NULL REFERENCES turns(id), source_bytes INTEGER NOT NULL, input_bytes INTEGER NOT NULL,
        compacted INTEGER NOT NULL, build_ms REAL NOT NULL
      ) STRICT;
      COMMIT;
    `);
    this.memory = new MemoryStore(db);
    this.reminders = new ReminderStore(db);
    this.gmail = new GmailStore(db);
  }

  close() {
    this.db.close();
  }

  recover() {
    this.db.exec("UPDATE turns SET status = 'failed', error = 'interrupted' WHERE status = 'pending'");
    this.db.prepare(`UPDATE operations SET payload = json_set(payload, '$.result.state', 'error',
      '$.result.text', 'La solicitud se interrumpió. Reintentar verifica el resultado antes de escribir.', '$.result.retry', json('true'))
      WHERE json_extract(payload, '$.result.state') = 'processing'`).run();
  }

  history(before?: number): History {
    const rows = (before === undefined
      ? this.db.prepare(`SELECT ${columns} FROM turns ORDER BY id DESC LIMIT ?`).all(PAGE + 1)
      : this.db.prepare(`SELECT ${columns} FROM turns WHERE id < ? ORDER BY id DESC LIMIT ?`).all(before, PAGE + 1)
    ) as unknown as TurnRow[];
    return { turns: rows.slice(0, PAGE).reverse().map(fromRow), hasOlder: rows.length > PAGE };
  }

  find(id: number) {
    const row = this.db.prepare(`SELECT ${columns} FROM turns WHERE id = ?`).get(id) as unknown as TurnRow | undefined;
    return row && fromRow(row);
  }

  findRequest(requestId: string) {
    const row = this.db.prepare(`SELECT ${columns} FROM turns WHERE request_id = ?`).get(requestId) as unknown as TurnRow | undefined;
    return row && fromRow(row);
  }

  operation(id: number): Operation | undefined {
    const row = this.db.prepare('SELECT payload FROM operations WHERE turn_id = ?').get(id);
    return row ? JSON.parse(String(row.payload)) as Operation : undefined;
  }

  previousQuestion(id: number): Operation | undefined {
    const previous = this.db.prepare("SELECT max(id) AS id FROM turns WHERE id < ? AND prompt <> ''").get(id)?.id;
    const operation = typeof previous === 'number' ? this.operation(previous) : undefined;
    return operation && ['question', 'conflict'].includes(operation.result.state) ? operation : undefined;
  }

  previousPrompt(id: number) {
    const row = this.db.prepare("SELECT prompt FROM turns WHERE id < ? AND prompt <> '' ORDER BY id DESC LIMIT 1").get(id);
    return typeof row?.prompt === 'string' ? row.prompt : '';
  }

  hasProcessingOperation() {
    return Boolean(this.db.prepare("SELECT 1 FROM operations WHERE json_extract(payload, '$.result.state') = 'processing' LIMIT 1").get());
  }

  saveOperation(id: number, operation: Operation, finish = false) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare(`INSERT INTO operations (turn_id, payload) VALUES (?, ?)
        ON CONFLICT(turn_id) DO UPDATE SET payload = excluded.payload`).run(id, JSON.stringify(operation));
      this.db.prepare('INSERT INTO operation_audit (turn_id, state, at) VALUES (?, ?, ?)')
        .run(id, operation.result.state, Date.now());
      if (finish) this.answer(id, operation.result.text);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  googleToken() {
    const value = this.db.prepare('SELECT refresh_token FROM google_connection WHERE singleton = 1').get()?.refresh_token;
    return typeof value === 'string' ? value : null;
  }

  saveGoogleToken(value: string) {
    this.db.prepare(`INSERT INTO google_connection VALUES (1, ?)
      ON CONFLICT(singleton) DO UPDATE SET refresh_token = excluded.refresh_token`).run(value);
  }

  closeOldGoogleProposals() {
    this.db.exec(`UPDATE operations SET payload = json_set(payload, '$.result.state', 'dismissed',
      '$.result.text', 'La conexión cambió. Volvé a indicar el compromiso.', '$.result.retry', json('false'))
      WHERE json_extract(payload, '$.result.state') = 'proposal'
      OR (json_extract(payload, '$.result.state') = 'error' AND json_extract(payload, '$.attempted') = 1)`);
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

  startCall(turn: Turn, model: string, policy: ContextPolicy = defaultContextPolicy, now = Date.now()) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const session = this.db.prepare(`SELECT id, first_turn_id AS firstTurn, last_at AS lastAt, calls
        FROM llm_context_sessions WHERE model = ? ORDER BY id DESC LIMIT 1`).get(model) as
        { id: number; firstTurn: number; lastAt: number; calls: number } | undefined;
      const reason = !session ? 'initial' : now - session.lastAt >= policy.idleMinutes * 60_000 ? 'idle'
        : session.calls >= policy.sessionCalls ? 'volume' : null;
      const firstTurn = reason ? turn.id : session!.firstTurn;
      const sessionId = reason ? Number(this.db.prepare(`INSERT INTO llm_context_sessions (model, first_turn_id, last_at, calls, reason)
        VALUES (?, ?, ?, 0, ?)`).run(model, firstTurn, now, reason).lastInsertRowid) : session!.id;

      const started = performance.now();
      const prior = this.db.prepare(`SELECT id, prompt, answer FROM turns WHERE status = 'answered' AND prompt <> '' AND id < ?
        AND NOT EXISTS (SELECT 1 FROM gmail_private_turns WHERE turn_id = turns.id)
        AND NOT EXISTS (SELECT 1 FROM operations WHERE turn_id = turns.id)
        ORDER BY id DESC LIMIT 48`).all(turn.id) as unknown as ContextTurn[];
      const context = buildContext(turn.prompt, prior.filter((item) => !isMemoryCommand(item.prompt)), this.memory.settings(), firstTurn, policy.maxBytes);
      const buildMs = performance.now() - started;

      this.db.prepare('UPDATE llm_context_sessions SET last_at = ?, calls = calls + 1 WHERE id = ?').run(now, sessionId);
      const id = Number(this.db.prepare('INSERT INTO llm_calls (started_at, model) VALUES (?, ?)').run(now, model).lastInsertRowid);
      this.db.prepare('INSERT INTO llm_call_context VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, sessionId, turn.id, context.sourceBytes, context.inputBytes, Number(context.compacted), buildMs);
      this.db.exec('COMMIT');
      return { id, messages: context.messages };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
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
