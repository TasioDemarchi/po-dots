import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../server/store.ts';
import { defaultContextPolicy } from '../server/context.ts';
import { nanAdapter } from '../server/llm.ts';
import type { Message } from '../server/llm.ts';
import { filler, preferences } from './context-fixture.ts';

const live = process.argv.includes('--live');
const directory = mkdtempSync(join(tmpdir(), 'po-dots-context-eval-'));
const dbPath = join(directory, 'context.db');
let store = new Store(dbPath);
const history: Message[] = [];
function append(id: string, prompt: string, answer: string) {
  const turn = store.add(id, prompt);
  store.answer(turn.id, answer);
  history.push({ role: 'user', content: prompt }, { role: 'assistant', content: answer });
  return turn.id;
}

function allHistory(before?: number) {
  const turns = [];
  let page = store.history(before);
  for (;;) {
    turns.unshift(...page.turns);
    if (!page.hasOlder) return turns;
    page = store.history(page.turns[0].id);
  }
}

try {
  for (const [index, [label, value]] of preferences.entries()) {
    const id = append(`fact-${index}`, `Recordá que ${label} es ${value}`, 'Guardé el recuerdo.');
    store.memory.store(label, value, id);
  }
  const protocol = 'prisma violeta';
  append('protocol', 'Revisamos el protocolo del faro polar y la frase de confirmación.', `La frase ficticia es ${protocol}.`);
  for (let i = 0; i < 14; i++) append(`filler-${i}`, `${filler} ${i}`, filler);

  const commitments = ['Clase ficticia del sábado', 'Tarea ficticia del domingo'].map((title, index) => {
    const turn = store.add(`calendar-${index}`, `Registrá ${title}`);
    const date = `2026-12-${26 + index}`;
    store.saveOperation(turn.id, { intent: { kind: 'createTask', title, date },
      result: { state: 'confirmed', text: 'Confirmado en Google simulado.', items: [{ kind: 'task', title, date }] } }, true);
    return { id: turn.id, title };
  });
  const originalHistory = allHistory();
  const questions = preferences.map(([, value, prompt]) => {
    const turn = store.add(`question-${prompt}`, prompt);
    store.fail(turn.id, 'disabled');
    return { value, turn };
  });
  const followUp = store.add('context-follow-up', '¿Cuál era la frase del protocolo del faro polar?');
  store.fail(followUp.id, 'disabled');
  const checks = [...questions, { value: protocol, turn: followUp }];
  const sample = 1;
  const modes = [
    { label: 'Original', budget: null },
    { label: 'Reconstruido', budget: Infinity },
    { label: 'Compactación 1', budget: defaultContextPolicy.maxBytes },
    { label: 'Compactación 2', budget: 3000 },
    { label: 'Compactación 3', budget: 2048 },
  ];
  const outputs: { mode: string; messages: Message[] }[] = [];
  const rows = [];
  for (const { label, budget } of modes) {
    store.close();
    store = new Store(dbPath);
    let recovered = 0;
    let olderFound = false;
    let inputBytes = 0;
    for (const [index, { value, turn }] of checks.entries()) {
      const messages: Message[] = budget === null ? [...history, { role: 'user', content: turn.prompt }]
        : store.startCall(turn, label, { ...defaultContextPolicy, sessionCalls: 4, maxBytes: budget }).messages;
      const found = messages.some(({ content }) => content.includes(value));
      if (index < questions.length) recovered += Number(found);
      else olderFound = found;
      inputBytes += Buffer.byteLength(JSON.stringify(messages), 'utf8');
      if (index === sample) outputs.push({ mode: label, messages });
    }
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const metrics = db.prepare(`SELECT round(sum(c.build_ms), 2) AS ms, sum(c.compacted) AS compacted
      FROM llm_calls JOIN llm_call_context c ON c.call_id = llm_calls.id WHERE llm_calls.model = ?`).get(label);
    db.close();
    rows.push({ variante: label, preferencias: `${recovered}/${questions.length}`, datoAnterior: olderFound ? 'sí' : 'no', bytes: inputBytes,
      armadoMs: metrics?.ms ?? '—', compactaciones: metrics?.compacted ?? '—' });
    if (budget !== null) {
      assert.ok(recovered / questions.length >= 0.95, `${label} perdió demasiadas preferencias`);
      assert.ok(olderFound, `${label} perdió el dato conversacional anterior`);
    }
    assert.deepEqual(allHistory(questions[0].turn.id), originalHistory);
    for (const item of commitments) assert.equal(store.find(item.id)?.commitment?.items?.[0].title, item.title);
  }
  const original = rows[0];
  for (const row of rows.slice(1)) {
    assert.ok(row.bytes < original.bytes, `${row.variante} no redujo el tamaño frente al original`);
    assert.ok((Number(original.preferencias.split('/')[0]) - Number(row.preferencias.split('/')[0])) / questions.length <= 0.05,
      `${row.variante} perdió más de cinco puntos de recuperación`);
  }
  assert.ok(rows[2].bytes < rows[1].bytes, 'La compactación debe reducir el tamaño frente a la reconstrucción');
  console.table(rows);
  console.log(`Historial intacto. Compromisos conservados: ${commitments.length}/${commitments.length}.`);
  console.log('La evaluación local comprueba datos disponibles en el contexto. Los bytes corresponden al JSON de mensajes.');

  if (live) {
    if (!process.env.NAN_API_KEY) process.loadEnvFile('.env');
    const key = process.env.NAN_API_KEY?.trim();
    if (!key) throw new Error('NAN_API_KEY es necesaria para la evaluación con el proveedor.');
    const adapter = nanAdapter(key);
    const liveRows = [];
    try {
      for (const { mode, messages } of outputs) {
        const started = performance.now();
        const result = await adapter.complete(messages, '2026-12-17');
        const uncached = result.cachedTokens !== undefined && result.inputTokens !== undefined && result.cachedTokens <= result.inputTokens
          ? result.inputTokens - result.cachedTokens : 'sin dato';
        liveRows.push({ variante: mode, acertó: result.text.toLowerCase().includes(questions[sample].value.toLowerCase()),
          entrada: result.inputTokens ?? 'sin dato', salida: result.outputTokens ?? 'sin dato', caché: result.cachedTokens ?? 'sin dato',
          sinCaché: uncached, latenciaMs: Math.round(performance.now() - started) });
      }
    } finally {
      if (liveRows.length) console.table(liveRows);
    }
  }
} finally {
  store.close();
  rmSync(directory, { recursive: true, force: true });
}
