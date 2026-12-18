export function registerWorker() {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }
}

export function subscribeToReconnect(refresh: () => void) {
  const onVisible = () => {
    if (document.visibilityState === 'visible') refresh();
  };
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.removeEventListener('online', refresh);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

export function subscribeToReminders(refresh: (event: string) => void) {
  let stream: EventSource | undefined;
  const sync = () => {
    stream?.close();
    stream = undefined;
    if (document.visibilityState !== 'visible') return;
    stream = new EventSource('/api/reminders/stream');
    stream.onmessage = (message) => refresh(message.data);
  };
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    document.removeEventListener('visibilitychange', sync);
    stream?.close();
  };
}

export function supportsPush() {
  return import.meta.env.PROD && isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function currentSubscription() {
  const registration = await navigator.serviceWorker.getRegistration();
  return await registration?.pushManager.getSubscription() ?? null;
}

export async function startPush(publicKey: string) {
  if (await Notification.requestPermission() !== 'granted') throw new Error('permission');
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration?.active) throw new Error('worker');
  const raw = atob(publicKey.replaceAll('-', '+').replaceAll('_', '/'));
  const applicationServerKey = Uint8Array.from(raw, (character) => character.charCodeAt(0));
  const current = await registration.pushManager.getSubscription();
  if (current) {
    const previousKey = new Uint8Array(current.options.applicationServerKey ?? new ArrayBuffer(0));
    if (previousKey.length === applicationServerKey.length && previousKey.every((byte, index) => byte === applicationServerKey[index])) return current;
    await current.unsubscribe();
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('push_timeout')), 15_000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
