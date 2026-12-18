import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildApp } from '../server/app.ts';
import { googleOAuth } from '../server/google-auth.ts';
import { nanAdapter } from '../server/llm.ts';
import { Store } from '../server/store.ts';
import type { History, Turn } from '../shared/chat.ts';

const origin = 'http://localhost:3000';
const accessKey = 'example-test-key-never-used-outside-fixtures';
const options = { accessKey, origin, dbPath: ':memory:' };
type App = Awaited<ReturnType<typeof buildApp>>;

async function login(app: App) {
  const result = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accessKey } });
  assert.equal(result.statusCode, 204);
  const cookie = result.cookies[0];
  assert.ok(cookie.httpOnly);
  assert.equal(cookie.sameSite, 'Strict');
  return { origin, cookie: `${cookie.name}=${cookie.value}` };
}

test('la API privada rechaza acceso y origen ajenos; el cierre revoca el token', async (t) => {
  const app = await buildApp(options);
  t.after(() => app.close());
  const privateResult = await app.inject('/api/chat');
  assert.equal(privateResult.statusCode, 401);
  assert.equal(privateResult.headers['cache-control'], 'no-store');
  assert.equal((await app.inject({
    method: 'POST', url: '/api/session', headers: { origin: 'https://foreign.example' }, payload: { accessKey },
  })).statusCode, 403);

  const headers = await login(app);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/session', headers: { cookie: headers.cookie } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/session', headers })).statusCode, 204);
  assert.equal((await app.inject({ url: '/api/chat', headers })).statusCode, 401);

  for (let attempt = 0; attempt < 5; attempt++) {
    const wrong = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accessKey: 'incorrecta' } });
    assert.equal(wrong.statusCode, 401);
  }
  const locked = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accessKey } });
  assert.equal(locked.statusCode, 429);
  assert.ok(locked.headers['retry-after']);
});

test('el origen HTTPS protege la sesión y OAuth; health es público y mínimo', async (t) => {
  const httpsOrigin = 'https://dots.po-lab.dev';
  const credentials = { clientId: 'fake-client', secret: 'fake-secret' };
  const app = await buildApp({ ...options, origin: httpsOrigin, google: credentials, gmail: credentials });
  t.after(() => app.close());
  const health = await app.inject('/health');
  assert.equal(health.statusCode, 200);
  assert.deepEqual(health.json(), { status: 'ok' });
  assert.equal(health.headers['cache-control'], 'no-store');
  assert.equal(health.headers['strict-transport-security'], 'max-age=31536000');
  for (const url of ['/api/chat', '/api/gmail', '/api/memory', '/api/reminders']) {
    assert.equal((await app.inject(url)).statusCode, 401);
  }
  const session = await app.inject({ method: 'POST', url: '/api/session', headers: { origin: httpsOrigin }, payload: { accessKey } });
  assert.equal(session.statusCode, 204);
  const cookie = session.cookies[0];
  assert.ok(cookie.secure && cookie.httpOnly);
  assert.equal(cookie.sameSite, 'Strict');
  const headers = { origin: httpsOrigin, cookie: `${cookie.name}=${cookie.value}` };
  for (const [integration, callback] of [['google', '/callback'], ['gmail', '/callback/gmail']]) {
    const url = `/api/${integration}/connect`;
    assert.equal((await app.inject({ method: 'POST', url, headers: { ...headers, origin } })).statusCode, 403);
    assert.equal((await app.inject({ method: 'POST', url, headers: { origin: httpsOrigin } })).statusCode, 401);
    const connected = await app.inject({ method: 'POST', url, headers });
    assert.equal(connected.statusCode, 200);
    const authorization = new URL(connected.json().url);
    assert.equal(authorization.searchParams.get('redirect_uri'), httpsOrigin + callback);
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(connected.cookies[0].secure && connected.cookies[0].httpOnly);
    assert.equal(connected.cookies[0].sameSite, 'Lax');
    const invalid = await app.inject(`${callback}?state=invalid&code=invalid`);
    assert.equal(invalid.statusCode, 303);
    assert.match(String(invalid.headers.location), /error$/);
  }
});

test('los refresh tokens cifrados de Calendar/Tasks y Gmail sobreviven la reapertura de SQLite', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'po-dots-oauth-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const dbPath = join(directory, 'oauth.db');
  const credentials = { clientId: 'fake-client', secret: 'fake-secret' };
  for (const integration of ['google', 'gmail']) {
    const gmail = integration === 'gmail';
    const scopes = (gmail ? ['gmail.readonly'] : ['calendar.events.owned', 'calendar.events.freebusy', 'tasks'])
      .map((scope) => `https://www.googleapis.com/auth/${scope}`);
    const refreshToken = `fake-refresh-${integration}`;
    const authFor = (store: Store, key = accessKey) => googleOAuth(credentials,
      `https://dots.po-lab.dev/callback${gmail ? '/gmail' : ''}`, key, scopes, `po-dots/${integration}-refresh/v1`, {
        read: () => gmail ? store.gmail.token() : store.googleToken(),
        write: (token) => gmail ? store.gmail.saveToken(token) : store.saveGoogleToken(token),
      }, (session) => store.hasSession(session), async (_url, options) => {
        const body = options?.body as URLSearchParams;
        if (body.get('grant_type') === 'refresh_token') {
          assert.equal(body.get('refresh_token'), refreshToken);
          return Response.json({ access_token: 'fake-renewed', expires_in: 3600 });
        }
        return Response.json({ access_token: 'fake-access', refresh_token: refreshToken, expires_in: 3600, scope: scopes.join(' ') });
      });
    const initial = new Store(dbPath);
    try {
      initial.createSession(integration, Date.now() + 60_000);
      const auth = authFor(initial);
      const flow = auth.start(integration);
      const state = new URL(flow.url).searchParams.get('state')!;
      assert.ok(await auth.callback(flow.browser, state, 'fake-code'));
      const encrypted = gmail ? initial.gmail.token() : initial.googleToken();
      assert.ok(encrypted && !encrypted.includes(refreshToken));
    } finally { initial.close(); }
    const reopened = new Store(dbPath);
    try {
      const restored = authFor(reopened);
      assert.ok(restored.connected());
      assert.equal(await restored.accessToken(), 'fake-renewed');
      assert.equal(authFor(reopened, 'another-fake-key').connected(), false);
    } finally { reopened.close(); }
  }
});

test('un hilo y su sesión sobreviven reinicios y el historial pagina en orden', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'po-dots-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbPath = join(dir, 'thread.db');
  const seed = new Store(dbPath);
  for (let i = 1; i <= 28; i++) {
    const turn = seed.add(randomUUID(), `Turno ficticio ${i}`);
    seed.answer(turn.id, 'Respuesta ficticia.');
  }
  const interrupted = seed.add(randomUUID(), 'Quedó pendiente.');
  seed.close();
  const app = await buildApp({ ...options, dbPath });
  const headers = await login(app);
  const recent = (await app.inject({ url: '/api/chat', headers })).json<History>();
  assert.equal(recent.turns.length, 25);
  assert.equal(recent.hasOlder, true);
  assert.equal(recent.turns.at(-1)?.error, 'interrupted');
  assert.equal(recent.turns.at(-1)?.id, interrupted.id);
  await app.close();

  const restarted = await buildApp({ ...options, dbPath });
  t.after(() => restarted.close());
  const restored = await restarted.inject({ url: '/api/chat', headers });
  assert.equal(restored.statusCode, 200);
  assert.equal(restored.json<History>().turns.at(-1)?.prompt, 'Quedó pendiente.');
  const older = (await restarted.inject({ url: `/api/chat?before=${recent.turns[0].id}`, headers })).json<History>();
  assert.deepEqual(older.turns.map((turn) => turn.id), [1, 2, 3, 4]);
  assert.equal(older.hasOlder, false);
});

test('un fallo se guarda, la repetición es idempotente y el adaptador responde sin configurar un límite diario', async (t) => {
  let calls = 0;
  const app = await buildApp({
    ...options,
    adapter: {
      model: 'mock',
      async complete(messages) {
        calls++;
        assert.equal(messages.at(-1)?.content, 'Mensaje ficticio.');
        if (calls === 1) throw new Error('Detalle privado del proveedor');
        return { text: 'Respuesta ficticia.', inputTokens: 120, outputTokens: 9, cachedTokens: 30 };
      },
    },
  });
  t.after(() => app.close());
  const headers = await login(app);
  const payload = { requestId: randomUUID(), text: 'Mensaje ficticio.' };
  const post = { method: 'POST' as const, url: '/api/chat', headers, payload };
  const failed = (await app.inject(post)).json<Turn>();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'provider');
  assert.equal(failed.answer, null);
  assert.deepEqual((await app.inject(post)).json<Turn>(), failed);
  assert.equal((await app.inject({ ...post, payload: { ...payload, text: 'Otro mensaje.' } })).statusCode, 409);

  const route = { method: 'POST' as const, url: `/api/chat/${failed.id}/retry`, headers };
  const answered = (await app.inject(route)).json<Turn>();
  assert.equal(answered.id, failed.id);
  assert.equal(answered.answer, 'Respuesta ficticia.');
  assert.equal((await app.inject(route)).json<Turn>().status, 'answered');
  const next = (await app.inject({ ...post, payload: { ...payload, requestId: randomUUID() } })).json<Turn>();
  assert.equal(next.status, 'answered');
  assert.equal(next.answer, 'Respuesta ficticia.');
  assert.equal(calls, 3);
  assert.equal((await app.inject({ url: '/api/chat', headers })).json<History>().turns.length, 2);
});

test('solo una solicitud puede estar en curso y el turno pendiente ya está en el historial', async (t) => {
  const finish = Promise.withResolvers<{ text: string }>();
  const entered = Promise.withResolvers<void>();
  const app = await buildApp({
    ...options,
    adapter: { model: 'mock', complete: async () => { entered.resolve(); return finish.promise; } },
  });
  t.after(() => app.close());
  const headers = await login(app);
  const payload = { requestId: randomUUID(), text: 'Mensaje en curso.' };
  const post = { method: 'POST' as const, url: '/api/chat', headers, payload };
  const inflight = app.inject(post).then((reply) => reply.json<Turn>());
  await entered.promise;
  try {
    const repeat = (await app.inject(post)).json<Turn>();
    assert.equal(repeat.status, 'pending');
    const history = (await app.inject({ url: '/api/chat', headers })).json<History>();
    assert.equal(history.turns[0].status, 'pending');
    assert.equal((await app.inject({ ...post, payload: { ...payload, requestId: randomUUID() } })).statusCode, 409);
  } finally {
    finish.resolve({ text: 'Completado.' });
  }
  assert.equal((await inflight).status, 'answered');
});

test('el adaptador NaN usa autenticación interna y solo acepta un texto completo', async () => {
  const adapter = nanAdapter('mock', async (url, options) => {
    assert.equal(url, 'https://api.nan.builders/v1/chat/completions');
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer mock');
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, 'deepseek-v4-flash');
    assert.equal(body.messages.at(-1).content, 'Prueba.');
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '{"answer":"Respuesta.","action":null}' } }],
      usage: { prompt_tokens: 120, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 0 } },
    });
  });
  assert.deepEqual(await adapter.complete([{ role: 'user', content: 'Prueba.' }]),
    { text: 'Respuesta.', inputTokens: 120, outputTokens: 4, cachedTokens: 0 });
  const truncated = nanAdapter('mock', async () => Response.json({
    choices: [{ finish_reason: 'length', message: { content: 'Texto parcial' } }],
  }));
  await assert.rejects(truncated.complete([]), /incompleta/);
});
