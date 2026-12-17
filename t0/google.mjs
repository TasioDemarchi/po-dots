import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

const redirect = 'http://localhost:8765/callback';
const scopePrefix = 'https://www.googleapis.com/auth/';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const scopes = ['calendar.events.owned', 'calendar.events.freebusy', 'tasks'].map((scope) => scopePrefix + scope);

function authorization(clientId, state, verifier) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirect, response_type: 'code',
    scope: scopes.join(' '), access_type: 'offline', prompt: 'consent', state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  });
  return url;
}

function verifyCallback(url, state) {
  if (url.searchParams.get('state') !== state) throw new Error('Google: state inválido.');
  const code = url.searchParams.get('code');
  if (!code || url.searchParams.has('error')) throw new Error('Google: autorización no concedida.');
  return code;
}

function waitForConsent(clientId, state, verifier) {
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url, redirect);
      response.setHeader('cache-control', 'no-store');
      response.setHeader('referrer-policy', 'no-referrer');
      if (url.pathname === '/') {
        response.writeHead(302, { location: authorization(clientId, state, verifier).href }).end();
        return;
      }
      if (url.pathname !== '/callback') {
        response.writeHead(404).end();
        return;
      }
      try {
        const code = verifyCallback(url, state);
        response.end('Código recibido. El resultado de la prueba se informa en la terminal.');
        resolve(code);
      } catch (error) {
        response.writeHead(400).end('No se pudo completar la autorización.');
        reject(error);
      }
      server.close();
    });
    const timeout = setTimeout(() => {
      server.close();
      reject(new Error('Google: tiempo agotado para el consentimiento.'));
    }, 180_000);
    server.once('error', (error) => {
      clearTimeout(timeout);
      reject(new Error(`Google: no se pudo abrir el puerto local (${error.code}).`));
    });
    server.once('close', () => clearTimeout(timeout));
    server.listen(8765, 'localhost', () => console.log('Consentimiento de la cuenta de prueba: http://localhost:8765/'));
  });
}

async function checkGoogle(request, clientId, secret, code, verifier) {
  async function call(label, url, options) {
    const response = await request(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(12_000) });
    if (!response.ok) throw new Error(`Google ${label}: HTTP ${response.status}.`);
    return response.json();
  }
  function token(label, params) {
    return call(label, tokenUrl, {
      method: 'POST', body: new URLSearchParams({ client_id: clientId, client_secret: secret, ...params }),
    });
  }

  const granted = await token('canje', { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier });
  const grantedScopes = new Set(granted.scope?.split(' '));
  if (!scopes.every((scope) => grantedScopes.has(scope))) throw new Error('Google: faltan permisos solicitados.');
  if (!granted.refresh_token) throw new Error('Google: falta el token de renovación.');
  const refreshed = await token('renovación', { grant_type: 'refresh_token', refresh_token: granted.refresh_token });
  if (!refreshed.access_token) throw new Error('Google: falta el token de acceso renovado.');
  const headers = { authorization: `Bearer ${refreshed.access_token}` };

  await call('Calendar eventos', 'https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1&fields=kind', { headers });
  const now = Date.now();
  const freeBusy = await call('Calendar disponibilidad', 'https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ timeMin: new Date(now), timeMax: new Date(now + 60_000), items: [{ id: 'primary' }] }),
  });
  if (!Array.isArray(freeBusy.calendars?.primary?.busy) || freeBusy.calendars.primary.errors?.length) {
    throw new Error('Google Calendar: disponibilidad no confirmada.');
  }
  await call('Tasks listas', 'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=1&fields=kind', { headers });
}

async function mock() {
  const url = authorization('test-client', 'test-state', 'test-verifier');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('redirect_uri'), redirect);
  assert.deepEqual(url.searchParams.get('scope').split(' '), scopes);
  assert.throws(() => verifyCallback(new URL(`${redirect}?code=fake&state=wrong`), 'test-state'), /state inválido/);
  const code = verifyCallback(new URL(`${redirect}?code=fake&state=test-state`), 'test-state');
  const steps = [];
  await checkGoogle(async (target, options) => {
    const path = new URL(target).pathname;
    steps.push(path);
    if (options.body instanceof URLSearchParams) {
      if (options.body.get('grant_type') === 'authorization_code') {
        assert.equal(options.body.get('code'), 'fake');
        assert.equal(options.body.get('code_verifier'), 'test-verifier');
        return Response.json({ scope: scopes.join(' '), refresh_token: 'mock-refresh' });
      }
      assert.equal(options.body.get('refresh_token'), 'mock-refresh');
      return Response.json({ access_token: 'mock-access' });
    }
    assert.equal(options.headers.authorization, 'Bearer mock-access');
    return Response.json(path.endsWith('/freeBusy') ? { calendars: { primary: { busy: [] } } } : {});
  }, 'test-client', 'mock', code, 'test-verifier');
  assert.deepEqual(steps, ['/token', '/token', '/calendar/v3/calendars/primary/events', '/calendar/v3/freeBusy', '/tasks/v1/users/@me/lists']);
  console.log('Google mock: URL OAuth, rechazo de state incorrecto y secuencia de llamadas verificados.');
}

try {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (process.argv[2] === '--mock') {
    await mock();
  } else if (process.argv[2] === '--live' && clientId && secret) {
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const code = await waitForConsent(clientId, state, verifier);
    await checkGoogle(fetch, clientId, secret, code, verifier);
    console.log('Google: canje, permisos, renovación y consultas de Calendar y Tasks verificados.');
  } else {
    throw new Error('Usá --mock o --live con el cliente OAuth web cargado en el entorno.');
  }
} catch (error) {
  console.error(error.constructor === Error ? error.message : `Google: ${error.name}.`);
  process.exitCode = 1;
}
