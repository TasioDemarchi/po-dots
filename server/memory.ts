import type { DatabaseSync } from 'node:sqlite';
import type { DurationRule, Memory, MemoryResult, MemorySettings } from '../shared/memory.ts';
import type { Turn } from '../shared/chat.ts';

export const memoryKey = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('es');
const unquote = (value: string) => value.trim().replace(/^["“«]|["”»]$/gu, '').trim();
type Proposal = { kind: 'duration'; title: string; minutes: number } |
  { kind: 'forget'; id: number; updatedAt: number };
export interface PendingMemory {
  proposal: Proposal;
  result: MemoryResult;
}

export class MemoryStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, label TEXT NOT NULL, value TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, source_id INTEGER
      ) STRICT;
      CREATE TABLE IF NOT EXISTS duration_rules (
        id INTEGER PRIMARY KEY, target TEXT NOT NULL, title TEXT NOT NULL, minutes INTEGER NOT NULL CHECK(minutes BETWEEN 5 AND 720),
        confirmed_at INTEGER NOT NULL, source_id INTEGER NOT NULL, revoked_at INTEGER
      ) STRICT;
      CREATE UNIQUE INDEX IF NOT EXISTS active_duration_target ON duration_rules(target) WHERE revoked_at IS NULL;
      CREATE TABLE IF NOT EXISTS memory_proposals (
        turn_id INTEGER PRIMARY KEY REFERENCES turns(id), payload TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS memory_audit (
        entity TEXT NOT NULL, entity_id INTEGER NOT NULL, action TEXT NOT NULL, source_id INTEGER, at INTEGER NOT NULL
      ) STRICT;
    `);
  }

  private atomic<T>(work: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private audit(entity: 'memory' | 'rule', id: number, action: string, sourceId: number | null) {
    this.db.prepare('INSERT INTO memory_audit (entity, entity_id, action, source_id, at) VALUES (?, ?, ?, ?, ?)')
      .run(entity, id, action, sourceId, Date.now());
  }

  settings(): MemorySettings {
    return {
      memories: this.db.prepare('SELECT id, label, value, updated_at AS updatedAt, source_id AS sourceId FROM memories ORDER BY label')
        .all() as unknown as Memory[],
      rules: this.db.prepare('SELECT id, title, minutes, confirmed_at AS confirmedAt, source_id AS sourceId FROM duration_rules WHERE revoked_at IS NULL ORDER BY title')
        .all() as unknown as DurationRule[],
    };
  }

  find(label: string) {
    return this.db.prepare('SELECT id, label, value, updated_at AS updatedAt, source_id AS sourceId FROM memories WHERE key = ?')
      .get(memoryKey(label)) as unknown as Memory | undefined;
  }

  store(label: string, value: string, source: number) {
    this.atomic(() => {
      const previous = this.find(label);
      const now = Date.now();
      const { id } = this.db.prepare(`
        INSERT INTO memories (key, label, value, created_at, updated_at, source_id) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET label = excluded.label, value = excluded.value,
          updated_at = max(memories.updated_at + 1, excluded.updated_at), source_id = excluded.source_id
        RETURNING id
      `).get(memoryKey(label), label, value, now, now, source)!;
      this.audit('memory', Number(id), previous ? 'corrected' : 'saved', source);
    });
  }

  edit(id: number, value: string) {
    return this.atomic(() => {
      const changed = this.db.prepare('UPDATE memories SET value = ?, updated_at = max(updated_at + 1, ?), source_id = NULL WHERE id = ?')
        .run(value, Date.now(), id).changes > 0;
      if (changed) this.audit('memory', id, 'corrected', null);
      return changed;
    });
  }

  remove(id: number, expected?: number) {
    return this.atomic(() => this.removeMemory(id, expected, null));
  }

  private removeMemory(id: number, expected: number | undefined, source: number | null) {
    const changed = (expected === undefined
      ? this.db.prepare('DELETE FROM memories WHERE id = ?').run(id)
      : this.db.prepare('DELETE FROM memories WHERE id = ? AND updated_at = ?').run(id, expected)).changes > 0;
    if (changed) this.audit('memory', id, 'deleted', source);
    return changed;
  }

  revoke(id: number, source: number | null = null) {
    return this.atomic(() => {
      const changed = this.db.prepare('UPDATE duration_rules SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
        .run(Date.now(), id).changes > 0;
      if (changed) this.audit('rule', id, 'revoked', source);
      return changed;
    });
  }

  duration(title: string) {
    const result = this.db.prepare('SELECT minutes FROM duration_rules WHERE target = ? AND revoked_at IS NULL').get(memoryKey(title));
    return typeof result?.minutes === 'number' ? result.minutes : null;
  }

  relevant(prompt: string) {
    const text = ` ${memoryKey(prompt).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    return this.settings().memories.filter((item) =>
      text.includes(` ${memoryKey(item.label).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `))
      .slice(0, 4).map(({ label, value }) => ({ label, value }));
  }

  propose(turn: Turn, proposal: Proposal, text: string) {
    this.atomic(() => this.writeProposal(turn.id, { proposal, result: { state: 'proposal', text } }));
    return text;
  }

  private writeProposal(id: number, pending: PendingMemory) {
    this.db.prepare(`INSERT INTO memory_proposals VALUES (?, ?) ON CONFLICT(turn_id)
      DO UPDATE SET payload = excluded.payload`).run(id, JSON.stringify(pending));
    this.db.prepare("UPDATE turns SET status = 'answered', answer = ?, answered_at = ? WHERE id = ?")
      .run(pending.result.text, Date.now(), id);
  }

  decide(turnId: number, confirm: boolean) {
    return this.atomic(() => {
      const row = this.db.prepare('SELECT payload FROM memory_proposals WHERE turn_id = ?').get(turnId);
      if (!row) return false;
      const pending = JSON.parse(String(row.payload)) as PendingMemory;
      if (pending.result.state !== 'proposal') return true;
      const proposal = pending.proposal;
      let result: MemoryResult = { state: 'discarded', text: 'Propuesta descartada.' };
      if (confirm && proposal.kind === 'forget') {
        result = this.removeMemory(proposal.id, proposal.updatedAt, turnId)
          ? { state: 'saved', text: 'El recuerdo se eliminó de la memoria.' }
          : { state: 'error', text: 'El recuerdo cambió. Volvé a pedir que lo elimine.' };
      }
      if (confirm && proposal.kind === 'duration') {
        const target = memoryKey(proposal.title);
        const now = Date.now();
        const previous = this.db.prepare('UPDATE duration_rules SET revoked_at = ? WHERE target = ? AND revoked_at IS NULL RETURNING id')
          .get(now, target)?.id;
        if (typeof previous === 'number') this.audit('rule', previous, 'replaced', turnId);
        const { id } = this.db.prepare(`
          INSERT INTO duration_rules (target, title, minutes, confirmed_at, source_id) VALUES (?, ?, ?, ?, ?) RETURNING id
        `).get(target, proposal.title, proposal.minutes, now, turnId)!;
        this.audit('rule', Number(id), 'confirmed', turnId);
        result = { state: 'saved', text: `Recordé que «${proposal.title}» dura ${proposal.minutes} minutos por defecto.` };
      }
      this.writeProposal(turnId, { ...pending, result });
      return true;
    });
  }
}

export function handleMemory(turn: Turn, store: MemoryStore) {
  const prompt = turn.prompt.replace(/^¿/, '').trim();
  const remember = prompt.match(/^(record[aá]|correg[ií])\s+(?:que\s+)?(.+?)(?:\s*:\s*|\s+es\s+)(.+)$/iu);
  if (remember) {
    const label = unquote(remember[2]);
    const value = remember[3].trim();
    if (label.length < 2 || label.length > 80 || value.length > 500 || !/[\p{L}\p{N}]/u.test(label)) {
      return 'Indicame un nombre de hasta 80 caracteres y un dato de hasta 500.';
    }
    const previous = store.find(label);
    if (!previous && /^correg/iu.test(remember[1])) return `Todavía no tengo un recuerdo llamado «${label}».`;
    store.store(label, value, turn.id);
    return previous ? `Actualicé «${label}».` : `Guardé «${label}» en la memoria.`;
  }
  const rememberQuery = prompt.match(/^qu[eé] record[aá]s(?: de\s+(.+?))?\??$/iu);
  if (rememberQuery) {
    const label = rememberQuery[1] ? unquote(rememberQuery[1]) : undefined;
    if (label) {
      const item = store.find(label);
      return item ? `${item.label}: ${item.value}` : `No tengo un recuerdo llamado «${label}».`;
    }
    const items = store.settings().memories;
    return items.length ? items.slice(0, 10).map(({ label, value }) => `${label}: ${value}`).join('\n')
      : 'Todavía no guardaste recuerdos.';
  }
  const forget = prompt.match(/^olvid[aá]\s+(.+)$/iu);
  if (forget) {
    const name = unquote(forget[1]);
    const previous = store.find(name);
    if (!previous) return `No tengo un recuerdo llamado «${name}».`;
    return store.propose(turn, { kind: 'forget', id: previous.id, updatedAt: previous.updatedAt },
      `¿Confirmás que elimine de la memoria «${previous.label}»?`);
  }
  const rule = prompt.match(/^(?:prefer[ií]|us[aá])\s+(\d{1,3})\s+minutos?\s+(?:por defecto\s+)?para\s+(.+)$/iu);
  if (rule) {
    const minutes = Number(rule[1]);
    const title = unquote(rule[2]);
    if (!title || title.length > 500 || minutes < 5 || minutes > 720) return 'Indicame el título exacto y una duración de 5 a 720 minutos.';
    return store.propose(turn, { kind: 'duration', title, minutes },
      `¿Confirmás la duración predeterminada de ${minutes} minutos para el evento «${title}»?`);
  }
  const revoke = prompt.match(/^revoc[aá]\s+(?:la\s+)?regla\s+(?:para\s+)?(.+)$/iu);
  if (revoke) {
    const title = unquote(revoke[1]);
    const match = store.settings().rules.find((item) => memoryKey(item.title) === memoryKey(title));
    return match && store.revoke(match.id, turn.id) ? `Revoqué la regla para «${match.title}».` : `No hay una regla activa para «${title}».`;
  }
  return null;
}
