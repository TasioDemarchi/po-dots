import { useEffect, useState } from 'react';
import { addDevice, deviceStatus, errorText, getReminders, removeDevice, ApiError } from './api.ts';
import { currentSubscription, startPush, supportsPush } from './platform.ts';

export function RemindersPanel({ open }: { open: boolean }) {
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof getReminders>> | null>(null);
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const supported = supportsPush();

  useEffect(() => {
    if (!open) return;
    let current = true;
    async function load() {
      try {
        const value = await getReminders();
        const local = supported ? await currentSubscription() : null;
        const active = local && (await deviceStatus(local.endpoint)).active;
        if (current) {
          setSettings(value);
          setSubscription(active ? local : null);
          setError('');
        }
      } catch (failure) {
        if (current) setError(errorText(failure));
      }
    }
    void load();
    return () => { current = false; };
  }, [open, supported]);

  async function toggle() {
    if (!settings?.publicKey || busy) return;
    setBusy(true);
    setError('');
    try {
      if (subscription) {
        await removeDevice(subscription.endpoint);
        setSubscription(null);
        await subscription.unsubscribe();
      } else {
        const local = await startPush(settings.publicKey);
        await addDevice(local.endpoint);
        setSubscription(local);
      }
    } catch (failure) {
      setError(failure instanceof ApiError ? errorText(failure) : Notification.permission === 'denied'
        ? 'Las notificaciones están bloqueadas. Podés habilitarlas en los permisos del navegador.'
        : 'El navegador no pudo cambiar la suscripción. Volvé a intentar.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="memory-panel" aria-label="Notificaciones">
    <h2>Notificaciones</h2>
    {settings && <p>{settings.enabled ? 'Avisos activos' : 'Avisos silenciados'} · {settings.from}–{settings.until} · {settings.lead} min de anticipación</p>}
    {supported && settings?.publicKey ? <button className="secondary" type="button" disabled={busy}
      onClick={() => void toggle()}>{subscription ? 'Desactivar notificaciones en este dispositivo' : 'Activar notificaciones en este dispositivo'}</button>
      : <p className="muted">Notificaciones del dispositivo no disponibles en este entorno.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <details>
      <summary>Configurar desde el chat</summary>
      <ul>
        <li>Activá los avisos / Silenciá los avisos</li>
        <li>Horario de avisos de 08:00 a 22:00</li>
        <li>Avisame 30 minutos antes</li>
        <li>Seguimiento diario de "Gimnasio" a las 19:00</li>
        <li>Dejá de seguir "Gimnasio"</li>
      </ul>
    </details>
  </section>;
}
