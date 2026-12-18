import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../server/app.ts';
import { dayAt, defaultZone, localIso, shiftDay } from '../server/agenda-intent.ts';
import type { CalendarTasks, GoogleEvent, GoogleTask } from '../server/google.ts';
import { GoogleError, googleClient } from '../server/google.ts';
import { googleAuth } from '../server/google-auth.ts';
import { Store } from '../server/store.ts';
import type { Turn } from '../shared/chat.ts';

const origin = 'http://localhost:8765';
const key = 'fixture-access-key-used-only-in-tests';
const tomorrow = shiftDay(dayAt(Date.now(), defaultZone), 1);
const future = shiftDay(tomorrow, 1);

function fixture() {
  const events: GoogleEvent[] = [];
  const tasks: GoogleTask[] = [];
  let taskInsertions = 0;
  let lostTaskReply = false;
  let deniedEvent = false;
  const select = (start: string, end: string) => events.filter((item) =>
    Date.parse(item.start!) < Date.parse(end) && Date.parse(item.end!) > Date.parse(start));
  const client: CalendarTasks = {
    async events({ start, end, title }) {
      return start && end ? select(start, end) : events.filter((event) => title === event.title);
    },
    async nextEvent() { return null; },
    async busy(start, end) { return select(start, end).map((event) => ({ start: event.start!, end: event.end! })); },
    async event(id) { return events.find((event) => event.id === id) ?? null; },
    async addEvent(event) {
      if (deniedEvent) throw new GoogleError(429);
      const saved = { ...event, etag: 'v1' };
      events.push(saved);
      return saved;
    },
    async moveEvent(id, start, end, etag) {
      const event = events.find((item) => item.id === id);
      assert.equal(event?.etag, etag);
      Object.assign(event!, { start, end, etag: 'v2' });
      return event!;
    },
    async tasks(query) { return query?.day ? tasks.filter((item) => item.date === query.day) : tasks; },
    async task(id) { return tasks.find((task) => task.id === id) ?? null; },
    async addTask(title, date, notes) {
      taskInsertions++;
      const saved: GoogleTask = { kind: 'task', id: randomUUID(), title, date, notes };
      tasks.push(saved);
      if (lostTaskReply) throw new Error('Respuesta perdida');
      return saved;
    },
    async changeTask(id, change) {
      const found = tasks.find((item) => item.id === id)!;
      Object.assign(found, change);
      return found;
    },
  };
  return { events, tasks, client, count: () => taskInsertions,
    loseTaskReply: () => { lostTaskReply = true; }, denyEvent: () => { deniedEvent = true; }, allowEvent: () => { deniedEvent = false; } };
}

async function api(client: CalendarTasks) {
  const app = await buildApp({ dbPath: ':memory:', origin, accessKey: key, googleClient: client });
  const login = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accessKey: key } });
  assert.equal(login.statusCode, 204);
  const headers = { origin, cookie: login.cookies.map(({ name, value }) => `${name}=${value}`).join('; ') };
  return {
    app,
    async send(text: string) {
      const res = await app.inject({ method: 'POST', url: '/api/chat', headers, payload: { requestId: randomUUID(), text } });
      assert.equal(res.statusCode, 200);
      return res.json<Turn>();
    },
    async decision(id: number, decision: 'confirm' | 'retry' | 'dismiss') {
      const res = await app.inject({ method: 'POST', url: `/api/chat/${id}/commitment`, headers, payload: { decision } });
      assert.equal(res.statusCode, 200);
      return res.json<Turn>();
    },
  };
}

test('Calendar interpreta fecha relativa, consulta duración y protege conflictos en dos momentos', async (t) => {
  const fake = fixture();
  const chat = await api(fake.client);
  t.after(() => chat.app.close());
  const title = 'Planificación ficticia para el ensayo de una reunión con título largo';
  const ambiguous = await chat.send(`Agendá "${title}" mañana a las 15`);
  assert.equal(ambiguous.commitment?.state, 'question');
  assert.match(ambiguous.commitment.text, /Cuánto tiempo/);
  const proposed = await chat.send('45 minutos');
  assert.equal(proposed.commitment?.state, 'proposal');
  assert.equal(proposed.commitment.items?.[0].title, title);
  const start = localIso(tomorrow, '15:00', defaultZone)!;
  const end = localIso(tomorrow, '15:45', defaultZone)!;
  assert.deepEqual(proposed.commitment.items?.[0], { kind: 'event', title, start, end });
  assert.equal(fake.events.length, 0);

  fake.events.push({ kind: 'event', id: 'block', title: 'Bloqueo ficticio', start, end, etag: 'v1' });
  assert.equal((await chat.decision(proposed.id, 'confirm')).commitment?.state, 'conflict');
  assert.equal((await chat.send('Disponibilidad mañana a las 15 durante 45 minutos')).commitment?.items?.length, 1);
  const second = await chat.send(`Agendá "${title}" mañana a las 17 durante 45 minutos`);
  assert.equal((await chat.decision(second.id, 'confirm')).commitment?.state, 'confirmed');
  assert.equal((await chat.decision(second.id, 'confirm')).commitment?.state, 'confirmed');
  assert.equal(fake.events.length, 2);
  const agenda = await chat.send('¿Qué tengo mañana?');
  assert.equal(agenda.commitment?.items?.length, 2);

  const move = await chat.send(`Mové el evento "${title}" pasado mañana a las 16`);
  assert.equal(move.commitment?.state, 'proposal');
  assert.equal((await chat.decision(move.id, 'confirm')).commitment?.state, 'confirmed');
  assert.equal(fake.events.at(-1)?.start, localIso(future, '16:00', defaultZone));
});

test('las preguntas del calendario se resuelven con Google y la consulta de mañana excluye Tasks', async (t) => {
  const fake = fixture();
  const start = localIso(tomorrow, '08:00', defaultZone)!;
  const end = localIso(tomorrow, '09:00', defaultZone)!;
  fake.events.push({ kind: 'event', id: 'meeting', title: 'Clase ficticia', start, end });
  fake.tasks.push({ kind: 'task', id: 'todo', title: 'Tarea ficticia', date: tomorrow });
  const chat = await api(fake.client);
  t.after(() => chat.app.close());
  const calendar = await chat.send('Tengo algo en el calendario mañana ?');
  assert.equal(calendar.commitment?.state, 'listed');
  assert.deepEqual(calendar.commitment.items?.map(({ title }) => title), ['Clase ficticia']);
  const general = await chat.send('¿Qué tengo mañana?');
  assert.deepEqual(general.commitment?.items?.map(({ title }) => title), ['Clase ficticia', 'Tarea ficticia']);
  fake.events.length = 0;
  const empty = await chat.send('¿Hay algo en mi calendario mañana?');
  assert.match(empty.commitment?.text ?? '', /No hay eventos/);
});

test('el próximo evento omite los ya iniciados y consulta páginas de Calendar hasta encontrarlo', async (t) => {
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  const calls: URL[] = [];
  let rejectNext = false;
  const client = googleClient(async () => 'example', async (target) => {
    const url = new URL(String(target));
    calls.push(url);
    assert.equal(url.pathname, '/calendar/v3/calendars/primary/events');
    assert.equal(url.searchParams.get('singleEvents'), 'true');
    assert.equal(url.searchParams.get('orderBy'), 'startTime');
    assert.ok(Date.parse(url.searchParams.get('timeMin')!) >= now);
    if (rejectNext) return new Response(null, { status: 503 });
    if (!url.searchParams.has('pageToken')) return Response.json({ nextPageToken: 'page-2', items: [
      { id: 'running', start: { dateTime: iso(now - 60_000) }, end: { dateTime: iso(now + 120_000) } },
      { id: 'deleted', status: 'cancelled' },
    ] });
    assert.equal(url.searchParams.get('pageToken'), 'page-2');
    return Response.json({ nextPageToken: 'unused', timeZone: defaultZone, items: [
      { id: 'next', summary: 'Feriado ficticio', start: { date: tomorrow }, end: { date: future } },
    ] });
  });
  const chat = await api(client);
  t.after(() => chat.app.close());
  const next = await chat.send('Cual es el proximo evento cargado en el calendario ?');
  assert.equal(next.commitment?.state, 'listed');
  assert.deepEqual(next.commitment.items, [{ kind: 'event', title: 'Feriado ficticio', date: tomorrow }]);
  assert.equal(calls.length, 2);
  rejectNext = true;
  const failed = await chat.send('¿Cuándo es mi próximo evento?');
  assert.equal(failed.commitment?.state, 'error');
  rejectNext = false;
  assert.equal((await chat.decision(failed.id, 'retry')).commitment?.items?.[0].title, 'Feriado ficticio');
});

test('una escritura rechazada queda como error y exige confirmar otra vez', async (t) => {
  const fake = fixture();
  const chat = await api(fake.client);
  t.after(() => chat.app.close());
  const proposed = await chat.send('Agendá Ensayo mañana a las 10 durante 25 minutos');
  fake.denyEvent();
  const refused = await chat.decision(proposed.id, 'confirm');
  assert.equal(refused.commitment?.state, 'error');
  assert.equal(fake.events.length, 0);
  fake.allowEvent();
  assert.equal((await chat.decision(proposed.id, 'retry')).commitment?.state, 'proposal');
  assert.equal(fake.events.length, 0);
  assert.equal((await chat.decision(proposed.id, 'confirm')).commitment?.state, 'confirmed');
});

test('Tasks recupera la respuesta perdida sin insertar dos veces y permite modificar y completar', async (t) => {
  const fake = fixture();
  const chat = await api(fake.client);
  t.after(() => chat.app.close());
  const proposed = await chat.send('Creá la tarea "Ensayo de Tasks" para mañana');
  assert.equal(proposed.commitment?.state, 'proposal');
  fake.loseTaskReply();
  assert.equal((await chat.decision(proposed.id, 'confirm')).commitment?.state, 'error');
  assert.equal((await chat.decision(proposed.id, 'retry')).commitment?.state, 'confirmed');
  assert.equal((await chat.decision(proposed.id, 'confirm')).commitment?.state, 'confirmed');
  assert.equal(fake.count(), 1);
  assert.equal(fake.tasks[0].date, tomorrow);
  const moved = await chat.send('Mové la tarea "Ensayo de Tasks" para pasado mañana');
  assert.equal((await chat.decision(moved.id, 'confirm')).commitment?.state, 'confirmed');
  assert.equal(fake.tasks[0].date, future);
  const complete = await chat.send('Completá la tarea "Ensayo de Tasks"');
  assert.equal((await chat.decision(complete.id, 'confirm')).commitment?.state, 'confirmed');
  assert.equal(fake.tasks[0].completed, true);
});

test('Tasks consulta hasta el inicio del día siguiente y devuelve solo la fecha pedida', async () => {
  const day = '2026-12-31';
  const sameDay = { id: 'target-task', title: 'Tarea ficticia', due: `${day}T00:00:00.000Z` };
  const nextDay = { id: 'adjacent-task', title: 'Otra tarea ficticia', due: '2027-01-01T00:00:00.000Z' };
  const client = googleClient(async () => 'fixture', async (input) => {
    const { searchParams } = new URL(String(input));
    assert.equal(searchParams.get('dueMin'), `${day}T00:00:00Z`);
    assert.equal(searchParams.get('dueMax'), '2027-01-01T00:00:00Z');
    return Response.json({ items: [sameDay, nextDay] });
  });
  assert.deepEqual((await client.tasks({ day })).map(({ id }) => id), [sameDay.id]);
});

test('OAuth exige sesión vigente, estado y navegador; conserva el refresh cifrado', async () => {
  const store = new Store(':memory:');
  try {
    const scopes = ['calendar.events.owned', 'calendar.events.freebusy', 'tasks']
      .map((scope) => 'https://www.googleapis.com/auth/' + scope).join(' ');
    let exchanges = 0;
    const auth = googleAuth({ secret: 'mock-secret', clientId: 'mock-client' }, store, origin, key,
      async (_url, params) => {
        exchanges++;
        assert.equal((params!.body as URLSearchParams).get('redirect_uri'), origin + '/callback');
        assert.ok((params!.body as URLSearchParams).get('code_verifier'));
        return Response.json({ access_token: 'mock-access', refresh_token: 'mock-refresh', expires_in: 3600, scope: scopes });
      });
    const session = 'mock-session-digest';
    store.createSession(session, Date.now() + 10_000);
    const start = auth.start(session);
    const url = new URL(start.url);
    const state = url.searchParams.get('state')!;
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(await auth.callback('wrong', state, 'mock-code'), false);
    assert.equal(await auth.callback(start.browser, 'wrong', 'mock-code'), false);
    assert.equal(await auth.callback(start.browser, state, 'mock-code'), true);
    assert.equal(await auth.callback(start.browser, state, 'mock-code'), false);
    assert.equal(auth.connected(), true);
    assert.equal(exchanges, 1);
    assert.ok(store.googleToken());
    assert.ok(!store.googleToken()!.includes('mock-refresh'));
  } finally { store.close(); }
});
