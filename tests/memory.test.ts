import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildApp } from '../server/app.ts';
import type { Turn } from '../shared/chat.ts';
import type { MemorySettings } from '../shared/memory.ts';

const origin = 'http://localhost:3000';
const key = 'fixture-memory-access-key-no-production';
const googleClient = {
  busy: async () => [],
  addEvent: async () => { throw new Error('La prueba de memoria no autoriza escrituras en Google.'); },
} as unknown as NonNullable<Parameters<typeof buildApp>[0]['googleClient']>;

async function session(dbPath: string, restore?: string) {
  const app = await buildApp({ dbPath, origin, accessKey: key, googleClient });
  const result = restore ? null : await app.inject({ url: '/api/session', method: 'POST', headers: { origin }, payload: { accessKey: key } });
  if (result) assert.equal(result.statusCode, 204);
  const cookie = restore ?? result!.cookies.map(({ name, value }) => `${name}=${value}`).join('; ');
  const headers = { cookie, origin };
  return {
    app, cookie,
    async send(text: string) {
      return (await app.inject({ url: '/api/chat', method: 'POST', headers, payload: { requestId: randomUUID(), text } })).json<Turn>();
    },
    async choose(id: number, confirm: boolean) {
      return (await app.inject({ url: `/api/chat/${id}/memory`, method: 'POST', headers, payload: { confirm } })).json<Turn>();
    },
    async settings() { return (await app.inject({ url: '/api/memory', headers })).json<MemorySettings>(); },
    async edit(id: number, value: string) {
      return (await app.inject({ url: `/api/memory/${id}`, method: 'PATCH', headers, payload: { value } })).statusCode;
    },
    async revoke(id: number) {
      return (await app.inject({ url: `/api/rules/${id}`, method: 'DELETE', headers })).statusCode;
    },
  };
}

test('memoria: guardar y consultar por chat, corregir en ajustes y confirmar la eliminación', async () => {
  const chat = await session(':memory:');
  try {
    assert.equal((await chat.app.inject('/api/memory')).statusCode, 401);
    const created = await chat.send('Recordá que mi sala es Laboratorio ficticio');
    let current = (await chat.settings()).memories[0];
    assert.equal(current.value, 'Laboratorio ficticio');
    assert.equal(current.sourceId, created.id);
    assert.match((await chat.send('¿Qué recordás de mi sala?')).answer!, /Laboratorio ficticio/);
    await chat.send('Corregí mi sala: Taller ficticio');
    assert.equal((await chat.settings()).memories[0].value, 'Taller ficticio');
    assert.equal(await chat.edit(current.id, 'Biblioteca ficticia'), 204);
    assert.match((await chat.send('¿Qué recordás de mi sala?')).answer!, /Biblioteca ficticia/);
    const stale = await chat.send('Olvidá mi sala');
    assert.equal(stale.memory?.state, 'proposal');
    await chat.edit(current.id, 'Aula ficticia');
    assert.equal((await chat.choose(stale.id, true)).memory?.state, 'error');
    current = (await chat.settings()).memories[0];
    assert.equal(current.value, 'Aula ficticia');
    const remove = await chat.send('Olvidá mi sala');
    assert.equal((await chat.choose(remove.id, true)).memory?.state, 'saved');
    assert.equal((await chat.settings()).memories.length, 0);
    assert.match((await chat.send('¿Qué recordás de mi sala?')).answer!, /No tengo/);
  } finally { await chat.app.close(); }
});

test('solo la regla confirmada completa la duración exacta; persiste y su revocación hace que se vuelva a consultar', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'po-dots-rules-'));
  const path = join(directory, 'test.db');
  let chat = await session(path);
  try {
    const rule = await chat.send('Preferí 45 minutos para "Taller ficticio"');
    assert.equal(rule.memory?.state, 'proposal');
    assert.equal((await chat.settings()).rules.length, 0);
    const before = await chat.send('Agendá Taller ficticio mañana a las 16');
    assert.equal(before.commitment?.state, 'question');
    assert.equal((await chat.choose(rule.id, true)).memory?.state, 'saved');
    const proposed = await chat.send('Agendá Taller ficticio mañana a las 16');
    assert.equal(proposed.commitment?.state, 'proposal');
    const item = proposed.commitment.items![0];
    assert.equal((Date.parse(item.end!) - Date.parse(item.start!)) / 60000, 45);
    assert.equal((await chat.send('Agendá Otro taller mañana a las 16')).commitment?.state, 'question');
    const cookie = chat.cookie;
    await chat.app.close();
    chat = await session(path, cookie);
    const active = (await chat.settings()).rules[0];
    assert.equal(active.minutes, 45);
    assert.equal(await chat.revoke(active.id), 204);
    assert.deepEqual((await chat.settings()).rules, []);
    assert.equal((await chat.send('Agendá Taller ficticio mañana a las 16')).commitment?.state, 'question');
  } finally {
    await chat.app.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
