import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import type { ReminderStore } from './reminder-store.ts';

export function pushEndpoint(value: string) {
  if (value.length > 4096 || value.trim() !== value) return null;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return null;
  const host = url.hostname;
  const allowed = (host === 'fcm.googleapis.com' && /^\/(?:fcm\/send|wp)\/[\w:-]+$/.test(url.pathname) && !url.search)
    || (host === 'updates.push.services.mozilla.com' && /^\/wpush\/v[12]\/[\w-]+$/.test(url.pathname) && !url.search)
    || (/^[a-z0-9-]+\.notify\.windows\.com$/.test(host) && url.pathname.startsWith('/'));
  return allowed ? url : null;
}

export interface PushTransport {
  publicKey: string;
  send(endpoint: string): Promise<number>;
}

export function webPush(store: ReminderStore, subject?: string, fetcher = fetch): PushTransport {
  const key = createPrivateKey(store.identity(() => generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    .privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()));
  const { x, y } = createPublicKey(key).export({ format: 'jwk' });
  const publicKey = Buffer.concat([Buffer.of(4), Buffer.from(x!, 'base64url'), Buffer.from(y!, 'base64url')]).toString('base64url');
  const encoded = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encoded({ typ: 'JWT', alg: 'ES256' });
  return {
    publicKey,
    async send(endpoint) {
      const url = pushEndpoint(endpoint);
      if (!url) return 410;
      const claims = encoded({ aud: url.origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: subject });
      const unsigned = `${header}.${claims}`;
      const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
      const response = await fetcher(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000), body: Buffer.alloc(0),
        headers: { authorization: `vapid t=${unsigned}.${signature}, k=${publicKey}`, ttl: '0', topic: 'po-dots-reminders' },
      });
      await response.body?.cancel();
      return response.status;
    },
  };
}
