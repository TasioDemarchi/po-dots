import assert from 'node:assert/strict';
import { createPublicKey, randomUUID, verify } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { buildApp } from '../server/app.ts';
import { defaultZone } from '../server/agenda-intent.ts';
import type { CalendarTasks } from '../server/google.ts';
import { pushEndpoint, webPush } from '../server/push.ts';
import { scheduler } from '../server/reminders.ts';
import { Store } from '../server/store.ts';

const endpoint = 'https://fcm.googleapis.com/fcm/send/test-only';
const local = (time: string) => Date.parse(`2026-12-17T${time}:00-03:00`);

function fakeGoogle(): CalendarTasks {
  const unused = async () => { throw new Error('El scheduler no escribe en Google.'); };
  return {
    async events() { return [{ id: 'class', kind: 'event', title: 'Clase ficticia', start: '2026-12-17T08:20:00-03:00' }]; },
    async tasks() { return [
      { id: 'paper', kind: 'task', title: 'Entrega ficticia', date: '2026-12-17' },
      { id: 'finished', kind: 'task', title: 'Terminada', completed: true, date: '2026-12-17' },
    ]; },
    nextEvent: unused, busy: unused, event: unused, addEvent: unused, moveEvent: unused, task: unused, addTask: unused, changeTask: unused,
  };
}

test('scheduler respeta silencio y anticipación, recupera vencimientos al reiniciar y deduplica', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'po-dots-reminders-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'reminders.db');
  const first = new Store(path);
  first.reminders.configure({ enabled: true, from: '08:00', until: '22:00', lead: 15 });
  first.reminders.saveHabit({ key: 'leer', title: 'Leer', time: '07:30' });
  first.reminders.saveHabit({ key: 'trotar', title: 'Trotar', time: '07:30' });
  first.reminders.checkIn('trotar', '2026-12-17', true, local('07:36'), 1);
  let now = local('07:50');
  await scheduler(first, fakeGoogle(), () => true, defaultZone, undefined, () => now).tick();
  assert.deepEqual(first.history().turns, []);
  first.close();

  const store = new Store(path);
  t.after(() => store.close());
  const proactive = scheduler(store, fakeGoogle(), () => true, defaultZone, undefined, () => now);
  now = local('08:01');
  await proactive.tick();
  assert.deepEqual(store.history().turns.map((turn) => turn.answer?.split('\n')[0]),
    ['¿Cómo te fue hoy con «Leer»?', 'Vence hoy: Entrega ficticia']);
  now = local('08:06');
  await Promise.all([proactive.tick(), proactive.tick()]);
  await scheduler(store, fakeGoogle(), () => true, defaultZone, undefined, () => now).tick();
  assert.equal(store.history().turns.length, 3);
  assert.match(store.history().turns.at(-1)!.answer!, /Clase ficticia\n.+08:20/);
  assert.ok(store.history().turns.every((turn) => turn.prompt === ''));
});

test('Web Push conserva la identidad, valida destinos y firma una solicitud sin contenido privado', async (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  const fakeFetch = async (target: string | URL | Request, request?: RequestInit) => {
    assert.equal(String(target), endpoint);
    assert.equal(request?.redirect, 'error');
    assert.equal(request?.method, 'POST');
    assert.equal((request?.body as Buffer).length, 0);
    const headers = new Headers(request?.headers);
    assert.equal(headers.get('ttl'), '0');
    const [, jwt, encodedKey] = headers.get('authorization')!.match(/^vapid t=([^,]+), k=(.+)$/)!;
    const [header, claims, signature] = jwt.split('.');
    assert.equal(JSON.parse(Buffer.from(claims, 'base64url').toString()).aud, 'https://fcm.googleapis.com');
    const raw = Buffer.from(encodedKey, 'base64url');
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'),
      y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
    assert.ok(verify('sha256', Buffer.from(`${header}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
    return new Response(null, { status: 201 });
  };
  const transport = webPush(store.reminders, undefined, fakeFetch);
  assert.equal(transport.publicKey, webPush(store.reminders).publicKey);
  assert.equal(await transport.send(endpoint), 201);
  for (const url of ['http://fcm.googleapis.com/fcm/send/test', 'https://127.0.0.1/push', 'https://fcm.googleapis.com@internal.test/push']) {
    assert.equal(pushEndpoint(url), null);
    assert.equal(await transport.send(url), 410);
  }
});

test('el trabajo push se recupera, tiene reintentos acotados y elimina destinos expirados', async (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.reminders.configure({ enabled: true, from: '21:00', until: '06:00', lead: 30 });
  store.reminders.saveHabit({ key: 'read', title: 'Leer', time: '00:01' });
  store.reminders.addDevice(endpoint, 'fictional-session');
  let now = local('00:10');
  let calls = 0;
  const transport = { publicKey: 'fake', async send() { return ++calls === 1 ? 503 : 410; } };
  await scheduler(store, undefined, () => false, defaultZone, transport, () => now).tick();
  assert.equal(calls, 1);
  now = local('00:11');
  await scheduler(store, undefined, () => false, defaultZone, transport, () => now).tick();
  assert.equal(calls, 2);
  assert.equal(store.reminders.hasDevice(endpoint), false);
  assert.equal(store.history().turns.length, 1);
  const other = `${endpoint}-other`;
  store.reminders.addDevice(other, 'fictional-session');
  store.reminders.publish([{ key: 'test', text: 'Aviso ficticio', expires: now + 10 * 60_000 }], now, true);
  let attempts = 0;
  const unavailable = { publicKey: 'fake', async send() { attempts++; return 503; } };
  for (let i = 0; i < 5; i++) {
    await scheduler(store, undefined, () => false, defaultZone, unavailable, () => now).tick();
    now += 60_000;
  }
  assert.equal(attempts, 3);
});

test('configuración y hábitos por chat funcionan sin un modelo, con API privada', async (t) => {
  const origin = 'http://localhost:3000';
  const accessKey = 'clave-ficticia-de-uso-exclusivo-en-tests';
  const app = await buildApp({ dbPath: ':memory:', accessKey, origin, webRoot: resolve('public'), reminders: { interval: 60_000 } });
  t.after(() => app.close());
  assert.equal((await app.inject('/api/reminders')).statusCode, 401);
  const login = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accessKey } });
  const headers = { origin, cookie: login.headers['set-cookie'] as string };
  async function say(text: string) {
    const response = await app.inject({ method: 'POST', url: '/api/chat', headers, payload: { requestId: randomUUID(), text } });
    assert.equal(response.statusCode, 200);
    return response.json<{ answer: string }>().answer;
  }
  assert.match(await say('Activá los avisos'), /Avisos activos/);
  assert.match(await say('Horario de avisos de 20:00 a 07:00'), /20:00–07:00/);
  assert.match(await say('Avisame 45 minutos antes'), /45 min/);
  assert.match(await say('Seguimiento diario de "Prueba ficticia" a las 20:30'), /Guardé el seguimiento/);
  assert.match(await say('Registrá "Prueba ficticia" como no hecho'), /como no hecho/);
  assert.match(await say('Dejá de seguir "Prueba ficticia"'), /Desactivé/);
  assert.match(await say('Registrá "Prueba ficticia" como hecho'), /No encontré/);
  assert.match(await say('Silenciá los avisos'), /Avisos silenciados/);
  const { publicKey, ...settings } = (await app.inject({ url: '/api/reminders', headers })).json();
  assert.equal(Buffer.from(publicKey, 'base64url').length, 65);
  assert.deepEqual(settings, { enabled: false, from: '20:00', until: '07:00', lead: 45 });

  const addDevice = { method: 'POST' as const, url: '/api/reminders/device', headers, payload: { endpoint } };
  assert.equal((await app.inject({ ...addDevice, headers: { ...headers, origin: 'https://foreign.example' } })).statusCode, 403);
  assert.equal((await app.inject({ ...addDevice, payload: { endpoint: 'https://localhost/push' } })).statusCode, 400);
  assert.equal((await app.inject(addDevice)).statusCode, 204);
  const status = { ...addDevice, url: '/api/reminders/device/status' };
  assert.deepEqual((await app.inject(status)).json(), { active: true });
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/session', headers, payload: { endpoint } })).statusCode, 204);
  const nextSession = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accessKey } });
  const deviceAfterLogout = await app.inject({ ...status, headers: { origin, cookie: nextSession.headers['set-cookie'] as string } });
  assert.deepEqual(deviceAfterLogout.json(), { active: false });
});

test('la campana conserva avisos no vistos tras reiniciar y marca solo los avisos seleccionados', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'po-dots-reminder-inbox-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'inbox.db');
  const store = new Store(dbPath);
  const now = Date.now();
  const chat = store.add(randomUUID(), 'Mensaje ficticio');
  store.answer(chat.id, 'Respuesta ficticia');
  store.reminders.publish([{ key: 'first', text: 'Primer aviso ficticio', expires: now + 60_000 }], now, false);
  const original = store.history().turns.at(-1)!;
  store.close();

  const origin = 'http://localhost:3000';
  const accessKey = 'clave-ficticia-de-uso-exclusivo-en-tests';
  const options = { dbPath, origin, accessKey };
  const app = await buildApp(options);
  const login = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accessKey } });
  const headers = { origin, cookie: login.headers['set-cookie'] as string };
  const inbox = { url: '/api/reminders/inbox', headers };
  const seen = { method: 'POST' as const, url: '/api/reminders/inbox/seen', headers, payload: { ids: [original.id, chat.id] } };
  try {
    assert.equal((await app.inject(inbox.url)).statusCode, 401);
    assert.deepEqual((await app.inject(inbox)).json(), { count: 1, items: [{ id: original.id, text: original.answer, createdAt: now }] });
    assert.deepEqual((await app.inject({ ...inbox, url: `${inbox.url}?summary=true` })).json(), { count: 1 });

    const scheduler = new Store(dbPath);
    try {
      scheduler.reminders.publish([{ key: 'second', text: 'Segundo aviso ficticio', expires: now + 60_000 }], now, false);
    } finally {
      scheduler.close();
    }
    assert.equal((await app.inject({ ...seen, headers: { ...headers, origin: 'https://foreign.example' } })).statusCode, 403);
    assert.equal((await app.inject(seen)).statusCode, 204);
    assert.equal((await app.inject(seen)).statusCode, 204);
  } finally {
    await app.close();
  }

  const restarted = await buildApp(options);
  t.after(() => restarted.close());
  const result = (await restarted.inject(inbox)).json();
  assert.equal(result.count, 1);
  assert.equal(result.items[0].text, 'Segundo aviso ficticio');
  const history = (await restarted.inject({ ...inbox, url: '/api/chat' })).json();
  assert.equal(history.turns.length, 3);
  assert.ok(history.turns.some((turn: { id: number }) => turn.id === original.id));
});
