import { resolve } from 'node:path';
import { buildApp } from './app.ts';
import { nanAdapter } from './llm.ts';
import { defaultZone } from './agenda-intent.ts';
import type { Adapter } from './llm.ts';

async function main() {
  const dev = process.argv.includes('--dev');
  const mock = dev && process.env.PO_DOTS_LLM === 'mock';
  const accessKey = process.env.PO_DOTS_ACCESS_KEY ?? '';
  if (accessKey.length < 32 || accessKey.length > 256) {
    throw new Error('Configurá PO_DOTS_ACCESS_KEY con una clave aleatoria de 32 a 256 caracteres.');
  }
  const host = dev ? '127.0.0.1' : process.env.PO_DOTS_HOST || '127.0.0.1';
  const port = Number(process.env.PO_DOTS_PORT ?? 3000);
  const origin = new URL(dev ? 'http://localhost:5173' : process.env.PO_DOTS_ORIGIN || `http://localhost:${port}`);
  if (origin.protocol !== 'https:' && (origin.protocol !== 'http:' ||
      !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname) ||
      !['localhost', '127.0.0.1', '::1'].includes(host))) {
    throw new Error('Usá HTTPS para un origen o una interfaz fuera de loopback.');
  }
  const live = process.env.PO_DOTS_LLM === 'nan';
  const dailyLimit = Number(process.env.PO_DOTS_LLM_DAILY_LIMIT ?? 0);
  const nanKey = process.env.NAN_API_KEY?.trim();
  if (live && (!nanKey || !Number.isSafeInteger(dailyLimit) || dailyLimit < 1)) {
    throw new Error('NaN requiere NAN_API_KEY y un límite entero positivo en PO_DOTS_LLM_DAILY_LIMIT.');
  }
  if (process.env.PO_DOTS_LLM === 'mock' && !dev) {
    throw new Error('El modo simulado está reservado para npm run dev.');
  }
  const adapter: Adapter | undefined = mock ? {
    model: 'mock',
    async complete() {
      await new Promise((settle) => setTimeout(settle, 550));
      return { text: 'Respuesta de prueba. Tu mensaje quedó guardado.' };
    },
  } : live && nanKey ? nanAdapter(nanKey) : undefined;
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const zone = process.env.PO_DOTS_TIME_ZONE ?? defaultZone;
  try { new Intl.DateTimeFormat('es-AR', { timeZone: zone }); } catch { throw new Error('Configurá una zona horaria IANA válida.'); }

  const app = await buildApp({
    dbPath: process.env.PO_DOTS_DB ?? (mock ? '.data/po-dots.mock.db' : '.data/po-dots.db'),
    accessKey,
    origin: origin.origin,
    webRoot: dev ? undefined : resolve('dist/web'),
    adapter,
    dailyLimit: mock ? 100 : dailyLimit,
    mock,
    google: clientId && secret ? { clientId, secret } : undefined,
    zone,
  });

  const backend = await app.listen({ host, port: dev ? 0 : port });
  const ui = dev ? await (await import('vite')).createServer({
    configLoader: 'native',
    server: {
      host: 'localhost', port: 5173, strictPort: true,
      proxy: { '/api': { target: backend }, '/callback': { target: backend } },
    },
  }) : undefined;
  if (ui) await ui.listen();
  console.log(`po-dots disponible en ${origin.origin}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, async () => {
      await ui?.close();
      await app.close();
    });
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error && ['Configurá', 'Usá ', 'NaN requiere', 'El modo'].some((start) => error.message.startsWith(start))
    ? error.message : 'No se pudo iniciar po-dots. Revisá la configuración, el puerto y los permisos de SQLite.';
  console.error(message);
  process.exit(1);
});
