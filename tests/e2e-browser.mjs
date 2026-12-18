import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { buildApp } from '../dist/server/app.js';
import { dayAt, defaultZone, shiftDay } from '../dist/server/agenda-intent.js';
import { GoogleError } from '../dist/server/google.js';
import { Store } from '../dist/server/store.js';

const directory = mkdtempSync(join(tmpdir(), 'po-dots-e2e-'));
const accessKey = randomUUID() + randomUUID();
const executablePath = process.env.PO_DOTS_BROWSER || '/usr/bin/chromium';
const day = shiftDay(dayAt(Date.now(), defaultZone), 2);
let browser;
let app;

async function localPort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((done, reject) => server.close((error) => error ? reject(error) : done()));
  return port;
}

async function installSmoke(origin) {
  const config = join(directory, 'config');
  const desktop = join(directory, 'desktop');
  mkdirSync(config);
  mkdirSync(desktop);
  writeFileSync(join(config, 'user-dirs.dirs'), `XDG_DESKTOP_DIR="${desktop}"\n`);
  const context = await chromium.launchPersistentContext(join(directory, 'pwa-profile'), {
    executablePath, headless: true,
    env: { ...process.env, XDG_CONFIG_HOME: config, XDG_DATA_HOME: join(directory, 'data'), XDG_CACHE_HOME: join(directory, 'cache') },
  });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    await page.goto(origin);
    await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active));
    const cdp = await context.newCDPSession(page);
    assert.deepEqual((await cdp.send('Page.getInstallabilityErrors')).installabilityErrors, []);
    const manifestId = `${origin}/`;
    await cdp.send('PWA.install', { manifestId });
    try {
      await cdp.send('PWA.changeAppUserSettings', { manifestId, displayMode: 'standalone' });
      const [window] = await Promise.all([context.waitForEvent('page', { timeout: 8000 }), cdp.send('PWA.launch', { manifestId })]);
      await window.getByLabel('Clave de acceso').fill(accessKey);
      await window.getByRole('button', { name: 'Ingresar', exact: true }).click();
      await window.getByRole('textbox', { name: 'Mensaje', exact: true }).waitFor();
      assert.ok(await window.evaluate(() => matchMedia('(display-mode: standalone)').matches));
      console.log('PWA instalada y abierta en modo autónomo en un perfil temporal de Chromium Linux.');
    } finally { await cdp.send('PWA.uninstall', { manifestId }); }
  } finally { await context.close(); }
}

async function productionSmoke() {
  const port = await localPort();
  const origin = `http://127.0.0.1:${port}`;
  const env = { PATH: process.env.PATH, PO_DOTS_ACCESS_KEY: accessKey, PO_DOTS_DB: join(directory, 'production.db'),
    PO_DOTS_PORT: String(port), PO_DOTS_ORIGIN: origin, LANG: 'C.UTF-8' };
  const migrate = spawnSync(process.execPath, ['server/migrate.ts'], { env, encoding: 'utf8' });
  assert.equal(migrate.status, 0, migrate.stderr);
  assert.match(migrate.stdout, /SQLite listo/);
  if (process.platform !== 'win32') assert.equal(statSync(env.PO_DOTS_DB).mode & 0o777, 0o600);
  const started = performance.now();
  const child = spawn(process.execPath, ['dist/server/main.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  try {
    let response;
    for (let attempt = 0; attempt < 80; attempt++) {
      response = await fetch(origin, { signal: AbortSignal.timeout(500) }).catch(() => null);
      if (response?.ok) break;
      assert.equal(child.exitCode, null);
      await delay(25);
    }
    assert.ok(response?.ok, 'El servicio compilado no arrancó');
    const bootMs = Math.round(performance.now() - started);
    assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    const privateResponse = await fetch(`${origin}/api/chat`);
    assert.equal(privateResponse.status, 401);
    assert.equal(privateResponse.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(`${origin}/sw.js`)).status, 200);
    const manifest = await fetch(`${origin}/app.webmanifest`).then((result) => result.json());
    assert.equal(manifest.display, 'standalone');
    for (const icon of manifest.icons) assert.equal((await fetch(`${origin}${icon.src}`)).status, 200);
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(origin);
      await page.getByLabel('Clave de acceso').fill(accessKey);
      await page.getByRole('button', { name: 'Ingresar', exact: true }).click();
      await page.getByText('Google desconectado', { exact: true }).waitFor();
      await page.getByText('Proveedor de respuestas desconectado', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Ajustes', exact: true }).click();
      await page.getByRole('dialog', { name: 'Ajustes' }).getByText('Gmail desconectado.', { exact: true }).waitFor();
      const cdp = await context.newCDPSession(page);
      const manifestErrors = await cdp.send('Page.getInstallabilityErrors');
      assert.deepEqual(manifestErrors.installabilityErrors.filter(({ errorId }) => errorId !== 'in-incognito'), []);
    } finally { await context.close(); }
    if (process.env.PO_DOTS_TEST_INSTALL === '1') await installSmoke(origin);
    console.log(`Migración y arranque compilado en loopback: HTTP 200 en ${bootMs} ms, API privada HTTP 401.`);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await exited;
  }
}

const events = [];
let calendarFails = false;
let lostResponse = false;
let phase = 0;
const delayed = [];
const unavailable = async () => { throw new Error('Operación fuera de la prueba de navegador'); };
const calendar = {
  async events({ start, end }) {
    if (calendarFails) throw new GoogleError(503);
    return events.filter((event) => Date.parse(event.start) < Date.parse(end) && Date.parse(event.end) > Date.parse(start));
  },
  async busy(start, end) { return (await this.events({ start, end })).map((event) => ({ start: event.start, end: event.end })); },
  async tasks() { return []; },
  async addEvent(event) {
    events.push(event);
    if (lostResponse) { lostResponse = false; throw new Error('Respuesta perdida en el proveedor ficticio'); }
    return event;
  },
  async event(id) { return events.find((event) => event.id === id) ?? null; },
  nextEvent: unavailable, moveEvent: unavailable, task: unavailable, addTask: unavailable, changeTask: unavailable,
};
const gmailClient = {
  async profile() { return { account: 'ficticio-e2e', cursor: phase ? '20' : '10' }; },
  async changes(cursor) { return { cursor: phase ? '20' : '10', ids: phase && cursor === '10' ? ['class1', 'class2'] : [], next: null }; },
  async message(id) { return { subject: id === 'class1' ? 'Clase de Redes Ficticia T8' : 'Clase de Cocina Ficticia T8', sender: 'clases@example.test',
    received: Date.now(), authenticated: true, body: id === 'class1' ? `La clase será el ${day} a las 16:00. Duración: 45 minutos.` : `La clase será el ${day}.` }; },
  recent: unavailable, latestReceived: unavailable,
};

try {
  browser = await chromium.launch({ executablePath, headless: true });
  await productionSmoke();
  const dbPath = join(directory, 'browser.db');
  const seed = new Store(dbPath);
  for (let i = 1; i <= 45; i++) {
    const turn = seed.add(randomUUID(), `Mensaje ficticio ${i}`);
    seed.answer(turn.id, `Respuesta ficticia ${i}. `.repeat(14));
  }
  seed.close();
  const port = await localPort();
  const origin = `http://127.0.0.1:${port}`;
  const options = { origin, accessKey, dbPath, webRoot: resolve('dist/web'), googleClient: calendar, gmailClient,
    reminders: { interval: 250 }, adapter: { model: 'ficticio', async complete() {
      const started = performance.now();
      await delay(350);
      delayed.push(performance.now() - started);
      return { text: 'Respuesta del modelo simulado.', inputTokens: 120, outputTokens: 10, cachedTokens: 0 };
    } } };
  app = await buildApp(options);
  await app.listen({ host: '127.0.0.1', port });
  const login = await app.inject({ method: 'POST', url: '/api/session', headers: { origin }, payload: { accessKey } });
  assert.equal(login.statusCode, 204);
  const cookie = login.cookies[0];
  assert.ok(cookie.httpOnly);
  assert.equal(cookie.sameSite, 'Strict');
  const headers = { origin, cookie: `${cookie.name}=${cookie.value}` };
  for (const url of ['/api/chat', '/api/gmail', '/api/memory', '/api/reminders/inbox']) {
    const response = await app.inject(url);
    assert.equal(response.statusCode, 401);
    assert.equal(response.headers['cache-control'], 'no-store');
  }
  const disallowed = await app.inject({ method: 'POST', url: '/api/gmail/sync', headers: { ...headers, origin: 'https://external.example' } });
  assert.equal(disallowed.statusCode, 403);
  const oauth = await app.inject({ method: 'POST', url: '/api/chat', headers,
    payload: { requestId: randomUUID(), text: 'Horario de avisos de 00:00 a 23:59' } });
  assert.match(oauth.json().answer, /23:59/);

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: cookie.name, value: cookie.value, url: origin, httpOnly: true, sameSite: 'Strict' }]);
  let page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  const composer = () => page.getByRole('textbox', { name: 'Mensaje', exact: true });
  async function say(text) {
    await composer().fill(text);
    await composer().press('Enter');
    await page.waitForFunction(() => document.querySelector('#draft').value === '');
  }
  const chat = page.getByRole('region', { name: 'Conversación', exact: true }).or(page.getByLabel('Conversación', { exact: true }));
  await page.getByText('Mensaje ficticio 45', { exact: true }).waitFor();
  assert.equal(await page.getByText('Mensaje ficticio 1', { exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Ver mensajes anteriores' }).click();
  await page.getByText('Mensaje ficticio 1', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Ajustes', exact: true }).focus();
  await page.keyboard.press('Tab');
  assert.equal(await chat.evaluate((node) => node.matches(':focus-visible') && getComputedStyle(node).outlineStyle !== 'none'), true);
  await composer().fill('Primera línea');
  await composer().press('Shift+Enter');
  assert.equal(await composer().inputValue(), 'Primera línea\n');
  await composer().fill('Consulta ficticia de la interfaz');
  await composer().press('Enter');
  await page.getByText('Respuesta del modelo simulado.', { exact: true }).waitFor();
  await say(`Agendá "Ensayo ficticio T8" ${day} a las 13 durante 45 minutos`);
  const proposal = page.getByRole('region', { name: 'Propuesta', exact: true }).filter({ hasText: 'Ensayo ficticio T8' });
  await proposal.getByRole('button', { name: 'Confirmar' }).waitFor();
  lostResponse = true;
  await proposal.getByRole('button', { name: 'Confirmar' }).click();
  const uncertain = page.getByRole('region', { name: 'No confirmado' }).filter({ hasText: 'Ensayo ficticio T8' });
  await uncertain.getByText(/verificar el resultado en Google/).waitFor();
  assert.equal(events.length, 1);
  await uncertain.getByRole('button', { name: 'Reintentar' }).click();
  await page.getByRole('region', { name: '✓ Confirmado' }).filter({ hasText: 'Ensayo ficticio T8' }).waitFor();
  assert.equal(events.length, 1);
  calendarFails = true;
  await say(`¿Qué tengo el ${day}?`);
  await page.getByRole('region', { name: 'No confirmado' }).getByText(/No pude consultar Google/).waitFor();
  calendarFails = false;
  await page.getByRole('region', { name: 'No confirmado' }).getByRole('button', { name: 'Reintentar' }).click();
  await page.getByRole('region', { name: 'Google', exact: true }).filter({ hasText: 'Ensayo ficticio T8' }).waitFor();

  await say('Activá los avisos');
  await page.close();
  assert.equal(context.pages().length, 0);
  const habit = await app.inject({ method: 'POST', url: '/api/chat', headers,
    payload: { requestId: randomUUID(), text: 'Seguimiento diario de "Lectura Ficticia T8" a las 00:00' } });
  assert.match(habit.json().answer, /Guardé el seguimiento/);
  let count = 0;
  for (let i = 0; i < 30 && !count; i++) {
    count = (await app.inject({ url: '/api/reminders/inbox?summary=true', headers })).json().count;
    if (!count) await delay(50);
  }
  assert.equal(count, 1);
  await app.close();
  app = await buildApp(options);
  await app.listen({ host: '127.0.0.1', port });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(origin);
  await page.getByRole('button', { name: 'Notificaciones, 1 aviso pendiente' }).click();
  const inbox = page.getByRole('dialog', { name: 'Notificaciones' });
  await inbox.getByText(/Lectura Ficticia T8/).waitFor();
  await inbox.getByRole('button', { name: 'Marcar estos avisos como vistos' }).click();
  await inbox.getByText('No hay avisos pendientes de ver.').waitFor();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByRole('button', { name: 'Notificaciones', exact: true }).waitFor();
  assert.equal((await app.inject({ url: '/api/reminders/inbox?summary=true', headers })).json().count, 0);
  await page.getByText(/¿Cómo te fue hoy con «Lectura Ficticia T8»?/).waitFor();

  const currentChat = page.getByLabel('Conversación', { exact: true });
  await currentChat.evaluate((node) => { node.scrollTop = 250; });
  const scrollBefore = await currentChat.evaluate((node) => node.scrollTop);
  assert.ok(scrollBefore > 0);
  const settings = page.getByRole('button', { name: 'Ajustes', exact: true });
  await settings.click();
  const settingsDialog = page.getByRole('dialog', { name: 'Ajustes' });
  await settingsDialog.getByText('Conectado en modo solo lectura.').waitFor();
  phase = 1;
  await settingsDialog.getByRole('button', { name: 'Buscar correos ahora' }).click();
  await settingsDialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
  const jump = page.getByRole('button', { name: 'Ir a mensajes nuevos' });
  await jump.waitFor();
  assert.equal(await currentChat.evaluate((node) => node.scrollTop), scrollBefore);
  await jump.click();
  const capture = page.getByRole('region', { name: 'Compromiso detectado en Gmail' }).filter({ hasText: 'Clase de Redes Ficticia T8' });
  await capture.getByRole('button', { name: 'Agendar', exact: true }).waitFor();
  const ambiguous = page.getByRole('region', { name: 'Compromiso detectado en Gmail' }).filter({ hasText: 'Clase de Cocina Ficticia T8' });
  await ambiguous.getByRole('form', { name: 'Datos del compromiso' }).waitFor();
  await page.setViewportSize({ width: 320, height: 750 });
  await ambiguous.getByLabel('Hora').fill('17:00');
  await ambiguous.getByLabel('Duración en minutos').fill('35');
  await ambiguous.getByRole('button', { name: 'Revisar horario' }).click();
  await ambiguous.getByRole('button', { name: 'Agendar', exact: true }).waitFor();
  await capture.getByRole('button', { name: 'Agendar', exact: true }).click();
  await capture.getByText('Google confirmó el cambio.').waitFor();
  await capture.getByRole('button', { name: 'Automatizar este curso' }).click();
  await capture.getByRole('button', { name: 'Confirmar regla' }).click();
  await capture.getByRole('button', { name: 'Deshacer regla' }).waitFor();
  await capture.getByRole('button', { name: 'Deshacer regla' }).click();
  await capture.getByRole('button', { name: 'Automatizar este curso' }).waitFor();
  await app.inject({ method: 'POST', url: '/api/gmail/sync', headers });
  assert.equal(await capture.count(), 1);
  assert.equal(events.length, 2);

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `Desborde a ${width} px`);
    assert.ok((await settings.boundingBox()).width >= 44);
    assert.ok((await composer().boundingBox()).height >= 44);
    const bounds = await capture.evaluate((node) => ({ width: node.clientWidth, scroll: node.scrollWidth }));
    assert.equal(bounds.width, bounds.scroll, `Desborde de Gmail a ${width} px`);
  }
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mobileContext.addCookies([{ name: cookie.name, value: cookie.value, url: origin, httpOnly: true, sameSite: 'Strict' }]);
  const mobile = await mobileContext.newPage();
  await mobile.goto(origin);
  const mobileComposer = mobile.getByRole('textbox', { name: 'Mensaje', exact: true });
  await mobileComposer.fill('Texto con teclado virtual');
  await mobile.setViewportSize({ width: 390, height: 510 });
  assert.equal(await mobileComposer.evaluate((node) => node.getBoundingClientRect().bottom <= innerHeight), true);
  const sent = await mobileComposer.evaluate((node) => !node.dispatchEvent(new InputEvent('beforeinput', {
    inputType: 'insertLineBreak', bubbles: true, cancelable: true,
  })));
  assert.equal(sent, true);
  await mobile.getByText('Respuesta del modelo simulado.', { exact: true }).nth(1).waitFor();
  const mobileSession = await mobileContext.newCDPSession(mobile);
  await mobileSession.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
  assert.ok(await mobile.evaluate(() => (visualViewport?.scale ?? 0) >= 1.9));
  await mobileContext.close();

  await page.waitForFunction(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active));
  await page.reload();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('heading', { name: 'po-dots está sin conexión' }).waitFor();
  await context.setOffline(false);
  await page.reload();
  await capture.getByText('Google confirmó el cambio.').waitFor();
  assert.deepEqual(errors, []);
  console.log(`Chromium ${browser.version()}: agenda, aviso con cliente cerrado y captura Gmail; reintentos, revocación, scroll, foco, tamaños y modo sin conexión.`);

  const cold = [];
  const warm = [];
  const heaps = [];
  const interactive = [];
  for (let i = 0; i < 5; i++) {
    const measurement = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await measurement.addCookies([{ name: cookie.name, value: cookie.value, url: origin, httpOnly: true, sameSite: 'Strict' }]);
    const tab = await measurement.newPage();
    const field = tab.getByRole('textbox', { name: 'Mensaje', exact: true });
    const start = performance.now();
    await tab.goto(origin);
    await field.waitFor();
    cold.push(performance.now() - start);
    const reload = performance.now();
    await tab.reload();
    await field.waitFor();
    warm.push(performance.now() - reload);
    await tab.evaluate(() => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    }));
    const session = await measurement.newCDPSession(tab);
    await session.send('Performance.enable');
    const { metrics } = await session.send('Performance.getMetrics');
    const heap = metrics.find((item) => item.name === 'JSHeapUsedSize');
    assert.ok(heap);
    heaps.push(heap.value / 1024 / 1024);
    await field.focus();
    await tab.evaluate(() => {
      document.querySelector('#draft').addEventListener('input', () => {
        performance.mark('fixture-input');
        requestAnimationFrame(() => {
          const field = document.querySelector('#draft');
          if (field.parentElement.dataset.value === field.value && field.value === 'a') performance.mark('fixture-visual');
        });
      }, { once: true });
    });
    await tab.keyboard.type('a');
    await tab.waitForFunction(() => performance.getEntriesByName('fixture-visual').length > 0);
    interactive.push(await tab.evaluate(() => performance.measure('fixture-local', 'fixture-input', 'fixture-visual').duration));
    await measurement.close();
  }
  const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)].toFixed(1);
  console.table({ inicioNavegacionFriaMs: median(cold), recargaMs: median(warm), heapJsMiB: median(heaps),
    entradaVisualLocalMs: median(interactive), esperaProveedorSimuladoMs: median(delayed) });
  const metrics = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = metrics.prepare('SELECT input_tokens, output_tokens, cached_tokens FROM llm_calls ORDER BY id DESC LIMIT 1').get();
    assert.deepEqual({ ...row }, { input_tokens: 120, output_tokens: 10, cached_tokens: 0 });
  } finally { metrics.close(); }
} finally {
  await browser?.close();
  await app?.close();
  rmSync(directory, { recursive: true, force: true });
}
