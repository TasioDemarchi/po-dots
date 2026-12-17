import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { MAX_MESSAGE } from '../shared/chat.ts';
import type { Turn } from '../shared/chat.ts';
import type { CommitmentDecision } from '../shared/commitments.ts';
import type { Adapter, Completion } from './llm.ts';
import { Store } from './store.ts';
import { agenda } from './agenda.ts';
import { dayAt, defaultZone, validateModelIntent } from './agenda-intent.ts';
import { googleAuth } from './google-auth.ts';
import type { GoogleCredentials } from './google-auth.ts';
import type { CalendarTasks } from './google.ts';
import { handleMemory } from './memory.ts';

interface Options {
  dbPath: string;
  accessKey: string;
  origin: string;
  webRoot?: string;
  adapter?: Adapter;
  dailyLimit?: number;
  mock?: boolean;
  google?: GoogleCredentials;
  googleClient?: CalendarTasks;
  zone?: string;
}

const sessionCookie = 'po_dots_session';
const sessionSeconds = 7 * 24 * 60 * 60;
const idSchema = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const hash = (value: string) => createHash('sha256').update(value).digest();

export async function buildApp(options: Options) {
  const app = Fastify({ bodyLimit: 16 * 1024, requestTimeout: 30_000, logger: false });
  const store = new Store(options.dbPath);
  store.recover();
  app.addHook('onClose', () => store.close());
  await app.register(cookie);

  const { accessKey, origin, adapter } = options;
  const accessDigest = hash(accessKey);
  const digest = (token: string) => createHmac('sha256', accessKey).update(token).digest('hex');
  const cookieOptions = {
    httpOnly: true, secure: origin.startsWith('https:'), sameSite: 'strict' as const, path: '/',
  };
  const sessionToken = (token: string | undefined) => token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  const auth = options.google ? googleAuth(options.google, store, origin, accessKey) : undefined;
  const zone = options.zone ?? defaultZone;
  const connected = () => Boolean(options.googleClient || auth?.connected());
  const schedule = agenda(store, options.googleClient ?? auth?.client, connected, zone);
  let failures = 0;
  let nextAttemptWindow = 0;

  app.addHook('onRequest', async (req, res) => {
    res.header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer');
    if (options.webRoot) {
      res.header('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    }
    const path = req.url.split('?')[0];
    if (path !== '/api' && !path.startsWith('/api/')) return;
    res.header('cache-control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.origin !== origin) {
      return res.code(403).send({ error: 'origin' });
    }
    if (req.method === 'POST' && path === '/api/session') return;
    const token = sessionToken(req.cookies[sessionCookie]);
    if (!token || !store.hasSession(digest(token))) return res.code(401).send({ error: 'session' });
  });

  app.post<{ Body: { accessKey: string } }>('/api/session', {
    schema: { body: { type: 'object', required: ['accessKey'], additionalProperties: false,
      properties: { accessKey: { type: 'string', minLength: 1, maxLength: 256 } } } },
  }, async (req, res) => {
    const now = Date.now();
    if (now >= nextAttemptWindow) {
      failures = 0;
      nextAttemptWindow = now + 15 * 60 * 1000;
    }
    if (failures >= 5) return res.header('retry-after', Math.ceil((nextAttemptWindow - now) / 1000))
      .code(429).send({ error: 'login_limit' });
    if (!timingSafeEqual(accessDigest, hash(req.body.accessKey))) {
      failures += 1;
      return res.code(401).send({ error: 'invalid_key' });
    }
    failures = 0;
    const old = sessionToken(req.cookies[sessionCookie]);
    if (old) store.deleteSession(digest(old));
    const token = randomBytes(32).toString('base64url');
    store.createSession(digest(token), now + sessionSeconds * 1000);
    res.setCookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionSeconds });
    return res.code(204).send();
  });

  app.delete('/api/session', async (req, res) => {
    const token = sessionToken(req.cookies[sessionCookie]);
    if (token) store.deleteSession(digest(token));
    return res.clearCookie(sessionCookie, cookieOptions).code(204).send();
  });

  app.post('/api/google/connect', async (req, res) => {
    const token = sessionToken(req.cookies[sessionCookie]);
    if (!auth || !token) return res.code(409).send({ error: 'google_unconfigured' });
    const start = auth.start(digest(token));
    res.setCookie('po_dots_google', start.browser, { ...cookieOptions, sameSite: 'lax', path: '/callback', maxAge: 300 });
    return { url: start.url };
  });

  app.get<{ Querystring: { state?: string; code?: string } }>('/callback', async (req, res) => {
    const valid = await auth?.callback(req.cookies.po_dots_google, req.query.state, req.query.code);
    res.header('cache-control', 'no-store').clearCookie('po_dots_google', { ...cookieOptions, sameSite: 'lax', path: '/callback' });
    return res.redirect(valid ? '/?google=connected' : '/?google=error', 303);
  });

  app.get<{ Querystring: { before?: number } }>('/api/chat', {
    schema: { querystring: { type: 'object', properties: { before: idSchema }, additionalProperties: false } },
  }, async (req) => ({ ...store.history(req.query.before), mode: options.mock ? 'mock' : adapter ? 'live' : 'disabled',
    google: { configured: Boolean(auth), connected: connected() }, zone }));

  async function answer(turn: Turn) {
    const memory = handleMemory(turn, store.memory);
    if (memory !== null) {
      if (store.find(turn.id)?.status !== 'answered') store.answer(turn.id, memory);
      return store.find(turn.id)!;
    }
    const commitment = schedule.maybeAnswer(turn);
    if (commitment) return commitment;
    if (!adapter) {
      store.fail(turn.id, 'disabled');
      return store.find(turn.id)!;
    }
    const call = store.reserveCall(adapter.model, options.dailyLimit ?? 0);
    if (call === null) {
      store.fail(turn.id, 'limit');
      return store.find(turn.id)!;
    }
    const started = performance.now();
    let completion: Completion | undefined;
    try {
      completion = await adapter.complete(store.context(turn), dayAt(turn.createdAt, zone));
    } catch {
      store.fail(turn.id, 'provider');
    } finally {
      store.recordCall(call, Math.round(performance.now() - started), completion);
    }
    if (completion) {
      if (completion.proposal !== undefined) {
        const proposal = validateModelIntent(completion.proposal, zone);
        if (proposal) return schedule.fromModel(turn, proposal);
        store.answer(turn.id, 'No pude interpretar la propuesta con seguridad. Indicame el título y los datos del compromiso.');
      } else store.answer(turn.id, completion.text);
    }
    return store.find(turn.id)!;
  }

  app.post<{ Body: { requestId: string; text: string } }>('/api/chat', {
    schema: { body: {
      type: 'object', required: ['requestId', 'text'], additionalProperties: false,
      properties: {
        requestId: { type: 'string', pattern: '^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$' },
        text: { type: 'string', minLength: 1, maxLength: MAX_MESSAGE },
      },
    } },
  }, async (req, res) => {
    const { requestId, text } = req.body;
    const prompt = text.trim();
    if (!prompt) return res.code(400).send({ error: 'invalid_text' });
    const existing = store.findRequest(requestId);
    if (existing) {
      if (existing.prompt !== prompt) return res.code(409).send({ error: 'request_conflict' });
      return existing;
    }
    if (store.hasPending()) return res.code(409).send({ error: 'busy' });
    return answer(store.add(requestId, prompt));
  });

  app.post<{ Params: { id: number } }>('/api/chat/:id/retry', {
    schema: { params: { type: 'object', required: ['id'], properties: { id: idSchema } } },
  }, async (req, res) => {
    const turn = store.find(req.params.id);
    if (!turn) return res.code(404).send({ error: 'missing' });
    if (turn.status !== 'failed') return turn;
    if (store.hasPending()) return res.code(409).send({ error: 'busy' });
    store.retry(turn.id);
    return answer(turn);
  });

  app.post<{ Params: { id: number }; Body: { decision: CommitmentDecision } }>('/api/chat/:id/commitment', {
    schema: { params: { type: 'object', required: ['id'], properties: { id: idSchema } },
      body: { type: 'object', required: ['decision'], additionalProperties: false,
        properties: { decision: { type: 'string', enum: ['confirm', 'retry', 'dismiss'] } } } },
  }, async (req, res) => {
    const turn = store.find(req.params.id);
    const operation = store.operation(req.params.id);
    if (!turn || !operation) return res.code(404).send({ error: 'missing' });
    if (operation.result.state !== 'processing' && store.hasProcessingOperation()) return res.code(409).send({ error: 'busy' });
    return schedule.change(turn, operation, req.body.decision);
  });

  const params = { type: 'object', required: ['id'], properties: { id: idSchema } };
  app.get('/api/memory', async () => store.memory.settings());

  app.post<{ Params: { id: number }; Body: { confirm: boolean } }>('/api/chat/:id/memory', {
    schema: { params, body: { type: 'object', required: ['confirm'], additionalProperties: false, properties: { confirm: { type: 'boolean' } } } },
  }, async (req, res) => store.memory.decide(req.params.id, req.body.confirm)
    ? store.find(req.params.id)! : res.code(404).send({ error: 'missing' }));

  app.patch<{ Params: { id: number }; Body: { value: string } }>('/api/memory/:id', {
    schema: { params, body: { type: 'object', required: ['value'], additionalProperties: false,
      properties: { value: { type: 'string', minLength: 1, maxLength: 500 } } } },
  }, async (req, res) => {
    const value = req.body.value.trim();
    if (!value) return res.code(400).send({ error: 'invalid_text' });
    if (!store.memory.edit(req.params.id, value)) return res.code(404).send({ error: 'missing' });
    return res.code(204).send();
  });

  app.delete<{ Params: { id: number }; Body: { updatedAt: number } }>('/api/memory/:id', {
    schema: { params, body: { type: 'object', required: ['updatedAt'], additionalProperties: false,
      properties: { updatedAt: idSchema } } },
  }, async (req, res) => store.memory.remove(req.params.id, req.body.updatedAt)
    ? res.code(204).send() : res.code(409).send({ error: 'changed_memory' }));

  app.delete<{ Params: { id: number } }>('/api/rules/:id', { schema: { params } }, async (req, res) => {
    store.memory.revoke(req.params.id);
    return res.code(204).send();
  });

  app.setErrorHandler((error, _req, res) => {
    const candidate = error instanceof Error && 'statusCode' in error ? error.statusCode : undefined;
    const status = typeof candidate === 'number' && candidate >= 400 && candidate < 500 ? candidate : 500;
    return res.code(status).send({ error: status === 500 ? 'server' : 'invalid_request' });
  });
  if (options.webRoot) {
    await app.register(fastifyStatic, { root: options.webRoot, cacheControl: false });
  }
  return app;
}
