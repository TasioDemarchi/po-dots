import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { buildApp } from '../server/app.ts';
import { buildContext } from '../server/context.ts';
import { Store } from '../server/store.ts';
import type { Turn } from '../shared/chat.ts';

const origin = 'http://localhost:3000';
const accessKey = 'fixture-context-test-key-not-used-outside-tests';

test('el chat reconstruye recuerdos vigentes y registra consumo sin enviar correcciones antiguas al modelo', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'po-dots-context-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'context.db');
  const sent: string[] = [];
  const app = await buildApp({ dbPath, accessKey, origin, adapter: {
    model: 'ficticio',
    async complete(messages) {
      sent.push(JSON.stringify(messages));
      return { text: 'Respuesta ficticia.', inputTokens: 123, outputTokens: 9, cachedTokens: 25 };
    },
  } });
  t.after(() => app.close());
  const login = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accessKey } });
  const headers = { origin, cookie: login.headers['set-cookie'] as string };
  async function say(text: string) {
    const response = await app.inject({ method: 'POST', url: '/api/chat', headers, payload: { text, requestId: randomUUID() } });
    assert.equal(response.statusCode, 200);
    return response.json<Turn>();
  }

  const original = await say('Recordá que café de la mañana es Combinación vieja ficticia');
  await say('Corregí café de la mañana: Descafeinado de prueba');
  await say('¿Qué recordás de café de la mañana?');
  const active = await say('¿Qué cafe de la manana prefiero?');
  assert.equal(active.answer, 'Respuesta ficticia.');
  assert.match(sent[0], /Descafeinado de prueba/);
  assert.doesNotMatch(sent[0], /Combinación vieja ficticia|Qué recordás/);

  const proposal = await say('Olvidá café de la mañana');
  const forgotten = await app.inject({ method: 'POST', url: `/api/chat/${proposal.id}/memory`, headers, payload: { confirm: true } });
  assert.equal(forgotten.json<Turn>().memory?.state, 'saved');
  await say('¿Qué cafe de la manana prefiero?');
  assert.doesNotMatch(sent[1], /Descafeinado de prueba|Combinación vieja ficticia/);

  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const logs = db.prepare(`SELECT input_tokens AS input, output_tokens AS output, cached_tokens AS cached, turn_id AS turn
      FROM llm_calls JOIN llm_call_context ON id = call_id ORDER BY id`).all();
    assert.equal(logs.length, 2);
    assert.deepEqual({ ...logs[0] }, { input: 123, output: 9, cached: 25, turn: active.id });
    assert.equal(db.prepare('SELECT prompt FROM turns WHERE id = ?').get(original.id)?.prompt, original.prompt);
  } finally { db.close(); }
});

test('las sesiones internas se conservan al reiniciar y rotan por inactividad y volumen', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'po-dots-context-sessions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'sessions.db');
  const policy = { idleMinutes: 1, sessionCalls: 2, maxBytes: 1024 };
  const start = 1_760_000_000_000;
  let store = new Store(dbPath);
  const invoke = (id: number, at: number) => {
    const turn = store.add(`session-${id}`, `Consulta ficticia ${id}`);
    store.startCall(turn, 'ficticio', policy, at);
    store.answer(turn.id, 'Respuesta ficticia.');
  };
  try {
    invoke(1, start);
    invoke(2, start + 30_000);
    invoke(3, start + 90_000);
    store.close();
    store = new Store(dbPath);
    invoke(4, start + 91_000);
    invoke(5, start + 92_000);
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const sessions = db.prepare('SELECT reason, calls FROM llm_context_sessions ORDER BY id').all();
      assert.deepEqual(sessions.map((row) => ({ ...row })), [
        { reason: 'initial', calls: 2 }, { reason: 'idle', calls: 2 }, { reason: 'volume', calls: 1 },
      ]);
      assert.equal(store.history().turns.length, 5);
    } finally { db.close(); }
  } finally { store.close(); }
});

test('el presupuesto de contexto conserva la consulta completa y las reglas vigentes', () => {
  const prompt = `${'🗓️'.repeat(410)} ¿Qué duración uso para la sesión de redes?`;
  const memory = { memories: [], rules: [{ id: 1, title: 'Sesión de Redes', minutes: 45, confirmedAt: 1, sourceId: 1 }] };
  const long = buildContext(prompt, [{ id: 1, prompt: 'Información antigua', answer: 'Texto previo'.repeat(80) }], memory, 1, 1024);
  assert.deepEqual(long.messages, [{ role: 'user', content: prompt }]);
  const short = buildContext('¿Qué duración uso para la sesion de redes?', [], memory, 2, 1024);
  assert.match(JSON.stringify(short.messages), /duracionMin/);
  assert.equal(short.compacted, false);
});
