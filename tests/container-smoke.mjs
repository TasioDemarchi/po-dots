import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';

const image = process.argv[2] ?? 'po-dots:production-local';
const name = `po-dots-smoke-${randomUUID()}`;
const volume = `${name}-data`;
const origin = 'https://dots.po-lab.dev';
const accessKey = randomBytes(32).toString('hex');
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
let running = false;
let base;

async function start() {
  docker('run', '-d', '--name', name, '--cpus', '1', '--memory', '512m', '--memory-swap', '768m',
    '-p', '127.0.0.1::3000', '-v', `${volume}:/app/data`,
    '-e', `PO_DOTS_ACCESS_KEY=${accessKey}`, '-e', `PO_DOTS_ORIGIN=${origin}`,
    '-e', 'GOOGLE_CLIENT_ID=fake-client', '-e', 'GOOGLE_CLIENT_SECRET=fake-secret', image);
  running = true;
  base = `http://${docker('port', name, '3000/tcp')}`;
  for (let attempt = 0; attempt < 120; attempt++) {
    const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
    if (response?.status === 200) return;
    if (docker('inspect', '-f', '{{.State.Running}}', name) !== 'true') break;
    await wait(250);
  }
  throw new Error('El contenedor no respondió al health check.');
}

function stop() {
  docker('stop', '-t', '60', name);
  assert.equal(docker('inspect', '-f', '{{.State.ExitCode}}', name), '0');
  docker('rm', name);
  running = false;
}

function request(path, method = 'GET', headers = {}, body) {
  return fetch(base + path, { method, redirect: 'manual', headers: {
    ...headers, ...(body ? { 'content-type': 'application/json' } : {}),
  }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000) });
}

try {
  docker('volume', 'create', volume);
  const imageEnv = JSON.parse(docker('image', 'inspect', '-f', '{{json .Config.Env}}', image));
  assert.ok(!imageEnv.some((value) => /^(PO_DOTS_ACCESS_KEY|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|NAN_API_KEY)=/.test(value)));
  assert.throws(() => docker('run', '--rm', '--network', 'none', image), { status: 1 });
  assert.throws(() => docker('run', '--rm', '--network', 'none', '-e', `PO_DOTS_ACCESS_KEY=${accessKey}`,
    '-e', 'PO_DOTS_ORIGIN=http://localhost:3000', image), { status: 1 });
  await start();
  assert.equal(docker('exec', name, 'id', '-u'), '1000');
  assert.equal(docker('exec', name, 'stat', '-c', '%a', '/app/data/po-dots.db'), '600');
  docker('exec', name, 'sh', '-ec', 'test ! -e /app/.env && test ! -e /app/.data && test ! -e /app/.git && test ! -e /app/server && test ! -e /app/node_modules/vite');
  const health = await request('/health');
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal(health.headers.get('strict-transport-security'), 'max-age=31536000');
  for (const path of ['/', '/sw.js', '/app.webmanifest']) assert.equal((await request(path)).status, 200);
  assert.equal((await request('/api/chat')).status, 401);
  assert.equal((await request('/api/session', 'POST', { origin: 'https://foreign.example' }, { accessKey })).status, 403);
  const login = await request('/api/session', 'POST', { origin }, { accessKey });
  assert.equal(login.status, 204);
  const session = login.headers.get('set-cookie');
  assert.match(session, /; Secure/i);
  assert.match(session, /; HttpOnly/i);
  assert.match(session, /; SameSite=Strict/i);
  const headers = { cookie: session.split(';')[0], origin };
  for (const [integration, callback] of [['google', '/callback'], ['gmail', '/callback/gmail']]) {
    const oauth = await request(`/api/${integration}/connect`, 'POST', headers);
    assert.equal(oauth.status, 200);
    assert.equal(new URL((await oauth.json()).url).searchParams.get('redirect_uri'), origin + callback);
    assert.equal((await request(`${callback}?state=invalid&code=invalid`)).status, 303);
  }
  const message = { requestId: randomUUID(), text: 'Recordá que mi sala es Laboratorio ficticio' };
  const turn = await request('/api/chat', 'POST', headers, message);
  assert.equal(turn.status, 200);
  assert.equal((await turn.json()).status, 'answered');
  const key = (await (await request('/api/reminders', 'GET', headers)).json()).publicKey;
  assert.ok(key);
  // Check Docker executes its own health probe, not only the host's HTTP request.
  for (let attempt = 0; attempt < 90 && docker('inspect', '-f', '{{.State.Health.Status}}', name) === 'starting'; attempt++) await wait(500);
  assert.equal(docker('inspect', '-f', '{{.State.Health.Status}}', name), 'healthy');
  console.log('Imagen (bytes):', docker('image', 'inspect', '-f', '{{.Size}}', image));
  console.log('Versión Node:', docker('exec', name, 'node', '-v'));
  console.log('Consumo en reposo:', docker('stats', '--no-stream', '--format', '{{.MemUsage}}; CPU {{.CPUPerc}}', name));
  stop();
  await start();
  assert.equal((await request('/api/chat')).status, 401);
  const history = await request('/api/chat', 'GET', headers);
  assert.equal(history.status, 200);
  assert.ok((await history.json()).turns.some((turn) => turn.prompt === message.text));
  assert.equal((await (await request('/api/memory', 'GET', headers)).json()).memories[0].value, 'Laboratorio ficticio');
  assert.equal((await (await request('/api/reminders', 'GET', headers)).json()).publicKey, key);
  assert.equal((await request('/api/session', 'DELETE', headers)).status, 204);
  assert.equal((await request('/api/chat', 'GET', headers)).status, 401);
  stop();
  console.log('Smoke test Docker aprobado: HTTPS lógico, OAuth, sesión, persistencia y parada limpia.');
} finally {
  if (running) docker('rm', '-f', name);
  docker('volume', 'rm', volume);
}
