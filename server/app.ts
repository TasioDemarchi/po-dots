import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { MAX_MESSAGE } from '../shared/chat.ts';
import type { Turn } from '../shared/chat.ts';
import { clockPattern, REMINDER_INBOX_PAGE } from '../shared/reminders.ts';
import type { CommitmentDecision } from '../shared/commitments.ts';
import type { Adapter, Completion } from './llm.ts';
import type { ContextPolicy } from './context.ts';
import { Store } from './store.ts';
import { agenda } from './agenda.ts';
import { dayAt, defaultZone, validateModelIntent } from './agenda-intent.ts';
import { googleAuth, googleOAuth } from './google-auth.ts';
import type { GoogleCredentials } from './google-auth.ts';
import type { CalendarTasks } from './google.ts';
import { handleMemory } from './memory.ts';
import { reminderReply, scheduler } from './reminders.ts';
import { pushEndpoint, webPush } from './push.ts';
import { asksLatestMail, GmailApiError, gmailClient, isGmailInquiry } from './gmail.ts';
import type { GmailClient } from './gmail.ts';
import { gmailSync } from './gmail-sync.ts';
import { gmailProblemText } from '../shared/gmail.ts';
import type { GmailDetails, GmailSettings } from '../shared/gmail.ts';

interface Options {
  dbPath: string;
  accessKey: string;
  origin: string;
  webRoot?: string;
  adapter?: Adapter;
  contextPolicy?: ContextPolicy;
  mock?: boolean;
  google?: GoogleCredentials;
  googleClient?: CalendarTasks;
  gmail?: GoogleCredentials;
  gmailClient?: GmailClient;
  zone?: string;
  reminders?: { interval: number; pushSubject?: string };
}

const sessionCookie = 'po_dots_session';
const sessionSeconds = 7 * 24 * 60 * 60;
const idSchema = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const hash = (value: string) => createHash('sha256').update(value).digest();

export async function buildApp(options: Options) {
  const app = Fastify({ bodyLimit: 16 * 1024, requestTimeout: 30_000, logger: false });
  const store = new Store(options.dbPath);
  store.recover();
  await app.register(cookie);

  const { accessKey, origin, adapter } = options;
  const accessDigest = hash(accessKey);
  const digest = (token: string) => createHmac('sha256', accessKey).update(token).digest('hex');
  const cookieOptions = {
    httpOnly: true, secure: origin.startsWith('https:'), sameSite: 'strict' as const, path: '/',
  };
  const sessionToken = (token: string | undefined) => token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  const auth = options.google ? googleAuth(options.google, store, origin, accessKey) : undefined;
  const gmailAuth = options.gmail ? googleOAuth(options.gmail, origin + '/callback/gmail', accessKey,
    ['https://www.googleapis.com/auth/gmail.readonly'], 'po-dots/gmail-refresh/v1', {
      read: () => store.gmail.token(), write: (token) => store.gmail.saveToken(token), grant: () => gmail?.invalidate(),
    }, (session) => store.hasSession(session)) : undefined;
  const zone = options.zone ?? defaultZone;
  const connected = () => Boolean(options.googleClient || auth?.connected());
  const google = options.googleClient ?? auth?.client;
  const schedule = agenda(store, google, connected, zone);
  const push = options.reminders && options.webRoot ? webPush(store.reminders, options.reminders.pushSubject) : undefined;
  const listeners = new Map<ServerResponse, string>();
  function broadcast(event: string) {
    for (const [response, session] of listeners) {
      if (!store.hasSession(session) || !response.write(event)) response.end();
    }
  }
  const mail = options.gmailClient ?? (gmailAuth && gmailClient(gmailAuth.accessToken));
  const gmailConnected = () => Boolean(options.gmailClient || gmailAuth?.connected());
  const gmail = mail && gmailSync(store, mail, gmailConnected, schedule, zone, () => broadcast('data: reminders\n\n'),
    () => broadcast('data: gmail-status\n\n'));
  const gmailSettings = (): GmailSettings => ({ configured: Boolean(gmailAuth || options.gmailClient), connected: gmailConnected(),
    lastSync: store.gmail.cursor()?.lastSync ?? null, ...(gmail?.status() ?? { error: null, syncing: false }), rules: store.gmail.rules() });
  const proactive = scheduler(store, google, connected, zone, push, Date.now, () => {
    const devices = push ? store.reminders.deviceCount() : 0;
    console.log(`[Avisos] Aviso guardado en la campana. Dispositivos suscritos para el envío: ${devices}.`);
    broadcast('data: reminders\n\n');
  }, (component, status) => {
    if (component === 'Web Push' && status && status >= 200 && status < 300) {
      console.log(`[Avisos] Solicitud aceptada por el proveedor Web Push (HTTP ${status}). Entrega al dispositivo sin confirmar.`);
    } else if (component === 'Web Push' && (status === 404 || status === 410)) {
      console.warn(`[Avisos] Suscripción Web Push expirada y retirada (HTTP ${status}).`);
    } else {
      console.warn(`[Avisos] Falló el aviso de ${component}${status ? ` (HTTP ${status})` : ''}.`);
    }
  });
  let timer: ReturnType<typeof setInterval> | undefined;
  let gmailTimer: ReturnType<typeof setInterval> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  app.addHook('onListen', async () => {
    if (gmail) {
      gmailTimer = setInterval(() => void gmail.tick(), 120_000);
      gmailTimer.unref();
      void gmail.tick();
    }
    if (!options.reminders) return;
    const settings = store.reminders.settings();
    const devices = push ? store.reminders.deviceCount() : 0;
    console.log(`[Avisos] Scheduler iniciado. Avisos ${settings.enabled ? 'activos' : 'silenciados'} de ${settings.from} a ${settings.until} (${zone}). Dispositivos suscritos: ${devices}.`);
    const tick = () => { void proactive.tick().catch(() => console.error('Falló el ciclo de avisos.')); };
    timer = setInterval(tick, options.reminders.interval);
    timer.unref();
    heartbeat = setInterval(() => broadcast(': heartbeat\n\n'), 25_000);
    heartbeat.unref();
    tick();
  });
  app.addHook('preClose', async () => {
    clearInterval(timer);
    clearInterval(heartbeat);
    clearInterval(gmailTimer);
    for (const response of listeners.keys()) response.end();
  });
  app.addHook('onClose', async () => {
    try { await Promise.allSettled([proactive.drain(), gmail?.drain()]); } finally { store.close(); }
  });
  let failures = 0;
  let nextAttemptWindow = 0;

  app.addHook('onRequest', async (req, res) => {
    res.header('x-content-type-options', 'nosniff').header('referrer-policy', 'no-referrer');
    if (origin.startsWith('https:')) res.header('strict-transport-security', 'max-age=31536000');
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

  // The proxy can check readiness after SQLite has opened and migrations have run.
  app.get('/health', async (_req, res) => res.header('cache-control', 'no-store').send({ status: 'ok' }));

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

  app.delete<{ Body?: { endpoint?: string } }>('/api/session', async (req, res) => {
    const token = sessionToken(req.cookies[sessionCookie]);
    if (token) {
      const session = digest(token);
      const endpoint = req.body?.endpoint;
      if (typeof endpoint === 'string' && endpoint.length <= 4096) store.reminders.removeDevice(endpoint);
      store.reminders.removeSession(session);
      store.deleteSession(session);
    }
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

  app.post('/api/gmail/connect', async (req, res) => {
    const token = sessionToken(req.cookies[sessionCookie]);
    if (!gmailAuth || !token) return res.code(409).send({ error: 'gmail_unconfigured' });
    const start = gmailAuth.start(digest(token));
    res.setCookie('po_dots_gmail', start.browser, { ...cookieOptions, sameSite: 'lax', path: '/callback/gmail', maxAge: 300 });
    return { url: start.url };
  });

  app.get<{ Querystring: { state?: string; code?: string } }>('/callback/gmail', async (req, res) => {
    const valid = await gmailAuth?.callback(req.cookies.po_dots_gmail, req.query.state, req.query.code);
    res.header('cache-control', 'no-store').clearCookie('po_dots_gmail', { ...cookieOptions, sameSite: 'lax', path: '/callback/gmail' });
    if (valid) void gmail?.tick();
    return res.redirect(valid ? '/?gmail=connected' : '/?gmail=error', 303);
  });

  app.get('/api/gmail', async () => gmailSettings());
  app.post('/api/gmail/sync', async (_req, res) => {
    if (!gmailConnected()) return res.code(409).send({ error: 'gmail_disconnected' });
    void gmail?.tick();
    return res.code(202).send({ started: true });
  });
  app.delete('/api/gmail', async (_req, res) => {
    gmail?.invalidate();
    gmailAuth?.reset();
    store.gmail.disconnect();
    broadcast('data: gmail-status\n\n');
    return res.code(204).send();
  });

  app.get<{ Querystring: { before?: number } }>('/api/chat', {
    schema: { querystring: { type: 'object', properties: { before: idSchema }, additionalProperties: false } },
  }, async (req) => ({ ...store.history(req.query.before), mode: options.mock ? 'mock' : adapter ? 'live' : 'disabled',
    google: { configured: Boolean(auth), connected: connected() }, zone }));

  app.get('/api/reminders', async () => ({ ...store.reminders.settings(), publicKey: push?.publicKey ?? null }));

  app.get<{ Querystring: { summary?: boolean } }>('/api/reminders/inbox', {
    schema: { querystring: { type: 'object', additionalProperties: false, properties: { summary: { type: 'boolean' } } } },
  }, async (req) => store.reminders.inbox(req.query.summary ?? false));

  app.post<{ Body: { ids: number[] } }>('/api/reminders/inbox/seen', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['ids'],
      properties: { ids: { type: 'array', items: idSchema, minItems: 1, maxItems: REMINDER_INBOX_PAGE } } } },
  }, async (req, res) => {
    if (store.reminders.markSeen(req.body.ids, Date.now())) broadcast('data: inbox\n\n');
    return res.code(204).send();
  });

  app.get('/api/reminders/stream', async (req, res) => {
    const token = sessionToken(req.cookies[sessionCookie]);
    if (!options.reminders || !token) return res.code(404).send();
    if (listeners.size >= 16) return res.code(503).send();
    const response = res.hijack().raw;
    listeners.set(response, digest(token));
    response.once('close', () => listeners.delete(response));
    for (const [name, value] of Object.entries(res.getHeaders())) {
      if (value !== undefined) response.setHeader(name, value);
    }
    response.writeHead(200, { 'content-type': 'text/event-stream', 'x-accel-buffering': 'no' });
    response.write('retry: 5000\ndata: ready\n\n');
  });

  const device = { schema: { body: { type: 'object', required: ['endpoint'], additionalProperties: false,
    properties: { endpoint: { type: 'string', minLength: 1, maxLength: 4096 } } } } };
  app.post<{ Body: { endpoint: string } }>('/api/reminders/device/status', device,
    async (req) => ({ active: store.reminders.hasDevice(req.body.endpoint) }));
  app.post<{ Body: { endpoint: string } }>('/api/reminders/device', device, async (req, res) => {
    const endpoint = pushEndpoint(req.body.endpoint);
    const token = sessionToken(req.cookies[sessionCookie]);
    if (!push || !endpoint || endpoint.href !== req.body.endpoint || !token) return res.code(400).send({ error: 'push_unavailable' });
    if (!store.reminders.addDevice(endpoint.href, digest(token))) return res.code(409).send({ error: 'push_limit' });
    console.log(`[Avisos] Dispositivo registrado para Web Push. Dispositivos suscritos: ${store.reminders.deviceCount()}.`);
    return res.code(204).send();
  });
  app.delete<{ Body: { endpoint: string } }>('/api/reminders/device', device, async (req, res) => {
    store.reminders.removeDevice(req.body.endpoint);
    return res.code(204).send();
  });

  async function answer(turn: Turn) {
    const reminder = reminderReply(turn, store, zone);
    if (reminder !== null) {
      store.answer(turn.id, reminder);
      return store.find(turn.id)!;
    }
    const memory = handleMemory(turn, store.memory);
    if (memory !== null) {
      if (store.find(turn.id)?.status !== 'answered') store.answer(turn.id, memory);
      return store.find(turn.id)!;
    }
    const commitment = schedule.maybeAnswer(turn);
    if (commitment) return commitment;
    const previous = /^(?:¿\s*)?(?:y\s+)?(?:ahora|ya funciona|ya pod[eé]s)\s*[?.!]?$/iu.test(turn.prompt)
      ? store.previousPrompt(turn.id) : '';
    if (asksLatestMail(turn.prompt) || asksLatestMail(previous)) {
      let reply = 'Gmail está desconectado. Podés conectarlo desde Ajustes → Gmail.';
      if (mail && gmailConnected()) {
        try {
          const latest = await mail.latestReceived();
          if (gmailConnected()) {
            reply = latest ? `Último correo recibido en Gmail\n${latest.subject || '(Sin asunto)'}\nDe: ${latest.sender || 'Remitente sin identificar'}\n${new Intl.DateTimeFormat('es-AR', {
              dateStyle: 'medium', timeStyle: 'short', timeZone: zone,
            }).format(latest.received)}` : 'Gmail no devolvió correos recibidos.';
          }
        } catch (error) {
          reply = gmailProblemText[error instanceof GmailApiError ? error.problem : gmailConnected() ? 'unavailable' : 'credentials'];
        }
      }
      store.gmail.markPrivate(turn.id);
      store.answer(turn.id, reply);
      return store.find(turn.id)!;
    }
    const gmailFollowUp = isGmailInquiry(previous);
    if (isGmailInquiry(turn.prompt) || gmailFollowUp) {
      const status = gmailSettings();
      const answer = status.error ? gmailProblemText[status.error] : !status.configured ? 'Gmail todavía requiere configuración en Ajustes.'
        : !status.connected ? 'Gmail está desconectado. Podés conectarlo desde Ajustes → Gmail.'
          : status.syncing ? 'Gmail está autorizado y la consulta está en curso.'
            : status.lastSync ? 'Gmail está conectado en modo solo lectura. Los compromisos detectados en correos nuevos aparecen como propuestas en este chat.'
              : 'Gmail está autorizado. La primera consulta sigue pendiente. Podés iniciarla desde Ajustes → Gmail.';
      store.answer(turn.id, answer);
      return store.find(turn.id)!;
    }
    if (!adapter) {
      store.fail(turn.id, 'disabled');
      return store.find(turn.id)!;
    }
    let completion: Completion | undefined;
    let call: ReturnType<Store['startCall']> | undefined;
    let started = 0;
    try {
      call = store.startCall(turn, adapter.model, options.contextPolicy);
      started = performance.now();
      completion = await adapter.complete(call.messages, dayAt(turn.createdAt, zone));
    } catch {
      store.fail(turn.id, 'provider');
    } finally {
      if (call) store.recordCall(call.id, Math.round(performance.now() - started), completion);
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
  app.post<{ Params: { id: number }; Body: GmailDetails }>('/api/chat/:id/gmail', {
    schema: { params, body: { type: 'object', required: ['date', 'hour', 'minutes'], additionalProperties: false,
      properties: { date: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }, hour: { type: 'string', pattern: clockPattern },
        minutes: { type: 'integer', minimum: 5, maximum: 720 } } } },
  }, async (req, res) => {
    const turn = store.find(req.params.id);
    if (!turn?.gmail) return res.code(404).send({ error: 'missing' });
    const operation = store.operation(turn.id);
    if (operation?.attempted || ['confirmed', 'dismissed', 'listed'].includes(turn.commitment?.state ?? '')) return turn;
    if (store.hasPending() || store.hasProcessingOperation()) return res.code(409).send({ error: 'busy' });
    return schedule.fromGmail(turn, turn.gmail.title, req.body);
  });
  app.delete<{ Params: { id: number } }>('/api/chat/:id/gmail', { schema: { params } }, async (req, res) => {
    const turn = store.find(req.params.id);
    if (!turn?.gmail) return res.code(404).send({ error: 'missing' });
    const operation = store.operation(turn.id);
    if (operation?.attempted || ['confirmed', 'processing', 'listed'].includes(turn.commitment?.state ?? '')) return turn;
    return schedule.dismissGmail(turn, turn.gmail.title, turn.gmail);
  });
  app.post<{ Params: { id: number } }>('/api/chat/:id/gmail-rule', { schema: { params } }, async (req, res) => {
    const capture = store.gmail.capture(req.params.id);
    const turn = store.find(req.params.id);
    if (!gmailConnected() || !capture?.authenticated || capture.account !== store.gmail.cursor()?.account ||
      turn?.commitment?.state !== 'confirmed') return res.code(409).send({ error: 'gmail_rule_unavailable' });
    const id = store.gmail.confirmRule(req.params.id, capture);
    broadcast('data: reminders\n\n');
    return { id };
  });
  app.delete<{ Params: { id: number } }>('/api/gmail/rules/:id', { schema: { params } }, async (req, res) => {
    store.gmail.revoke(req.params.id);
    broadcast('data: reminders\n\n');
    return res.code(204).send();
  });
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
