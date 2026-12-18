import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { googleClient, GoogleError } from './google.ts';
import type { Store } from './store.ts';

const scopes = ['calendar.events.owned', 'calendar.events.freebusy', 'tasks']
  .map((scope) => `https://www.googleapis.com/auth/${scope}`);
const tokenEndpoint = 'https://oauth2.googleapis.com/token';
const random = () => randomBytes(32).toString('base64url');

export interface GoogleCredentials { clientId: string; secret: string }

export function googleAuth(credentials: GoogleCredentials, store: Store, origin: string, accessKey: string, request = fetch) {
  const auth = googleOAuth(credentials, origin + '/callback', accessKey, scopes, 'po-dots/google-refresh/v1', {
    read: () => store.googleToken(),
    write: (token) => store.saveGoogleToken(token),
    allowed: () => !store.hasProcessingOperation(),
    grant: () => {
      if (store.googleToken()) store.closeOldGoogleProposals();
      store.gmail.clearRules();
    },
  }, (session) => store.hasSession(session), request);
  return { ...auth, client: googleClient(auth.accessToken, request) };
}

export function googleOAuth(credentials: GoogleCredentials, redirect: string, accessKey: string, scopes: string[], context: string,
  storage: { read: () => string | null; write: (token: string) => void; allowed?: () => boolean; grant?: () => void },
  hasSession: (session: string) => boolean, request = fetch) {
  const key = Buffer.from(hkdfSync('sha256', accessKey, '', context, 32));
  const encrypt = (text: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
  };
  const decrypt = (text: string) => {
    const packed = Buffer.from(text, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, packed.subarray(0, 12));
    decipher.setAuthTag(packed.subarray(12, 28));
    return Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString('utf8');
  };
  let pending: { state: string; browser: string; verifier: string; session: string; expires: number } | null = null;
  let access: { token: string; expires: number } | null = null;
  let refresh: Promise<string> | null = null;
  let generation = 0;
  let connected = false;

  function currentRefresh() {
    const encrypted = storage.read();
    if (!encrypted) return null;
    try { return decrypt(encrypted); } catch { return null; }
  }
  connected = Boolean(currentRefresh());

  async function token(params: Record<string, string>) {
    const response = await request(tokenEndpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
      body: new URLSearchParams({ ...params, client_id: credentials.clientId, client_secret: credentials.secret }),
    });
    if (!response.ok) throw new GoogleError(response.status);
    return await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
  }
  function applyAccess(value: { access_token?: string; expires_in?: number }) {
    if (!value.access_token || !Number.isFinite(value.expires_in) || value.expires_in! <= 0) throw new GoogleError(502);
    access = { token: value.access_token, expires: Date.now() + value.expires_in! * 1000 - 30_000 };
    return access.token;
  }
  function accessToken() {
    if (access && access.expires > Date.now()) return Promise.resolve(access.token);
    if (!refresh) {
      const current = currentRefresh();
      if (!current) return Promise.reject(new GoogleError(401));
      const attempt = generation;
      refresh = token({ grant_type: 'refresh_token', refresh_token: current }).then((value) => {
        if (attempt !== generation) throw new GoogleError(401);
        if (value.refresh_token) storage.write(encrypt(value.refresh_token));
        return applyAccess(value);
      }).catch((error: unknown) => {
        if (attempt === generation && error instanceof GoogleError && [400, 401].includes(error.status)) {
          connected = false;
          access = null;
        }
        throw error;
      }).finally(() => { refresh = null; });
    }
    return refresh;
  }

  return {
    accessToken,
    connected: () => connected,
    reset() { generation++; connected = false; access = null; pending = null; },
    start(session: string) {
      pending = { state: random(), browser: random(), verifier: random(), session, expires: Date.now() + 300_000 };
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: credentials.clientId, redirect_uri: redirect, response_type: 'code', scope: scopes.join(' '),
        access_type: 'offline', prompt: 'consent', state: pending.state, code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(pending.verifier).digest('base64url'),
      }).toString();
      return { url: url.href, browser: pending.browser };
    },
    async callback(browser: string | undefined, state: string | undefined, code: string | undefined) {
      if (!pending || pending.browser !== browser || pending.state !== state || pending.expires < Date.now() ||
          !hasSession(pending.session) || storage.allowed?.() === false || !code) return false;
      const { verifier, session } = pending;
      pending = null;
      const currentGeneration = ++generation;
      try {
        const value = await token({ grant_type: 'authorization_code', redirect_uri: redirect, code, code_verifier: verifier });
        if (generation !== currentGeneration || !hasSession(session) || storage.allowed?.() === false || !value.refresh_token ||
            !scopes.every((scope) => value.scope?.split(' ').includes(scope))) return false;
        applyAccess(value);
        storage.grant?.();
        storage.write(encrypt(value.refresh_token));
        connected = true;
        return true;
      } catch { return false; }
    },
  };
}
