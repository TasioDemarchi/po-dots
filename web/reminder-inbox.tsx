import { useEffect, useRef, useState } from 'react';
import type { ReminderInbox } from '../shared/reminders.ts';
import { ApiError, errorText, getReminderInbox, markRemindersSeen } from './api.ts';

export function ReminderBell({ zone, revision, onExpired }: { zone: string; revision: number; onExpired: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [inbox, setInbox] = useState<ReminderInbox | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const count = inbox?.count ?? 0;
  const items = inbox?.items;
  const timestamp = new Intl.DateTimeFormat('es-AR', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone });

  useEffect(() => {
    let active = true;
    void getReminderInbox(!open).then(
      (value) => { if (active) { setInbox(value); setError(''); } },
      (failure: unknown) => {
        if (!active) return;
        if (failure instanceof ApiError && failure.status === 401) onExpired();
        else setError(errorText(failure));
      },
    );
    return () => { active = false; };
  }, [open, onExpired, revision, reload]);

  async function markVisible() {
    if (!items?.length || busy) return;
    setBusy(true);
    setError('');
    try {
      await markRemindersSeen(items.map(({ id }) => id));
      setReload((previous) => previous + 1);
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) onExpired();
      else setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <button className="icon-button secondary reminder-bell" type="button" aria-haspopup="dialog"
      aria-label={count ? `Notificaciones, ${count} ${count === 1 ? 'aviso pendiente' : 'avisos pendientes'}` : 'Notificaciones'}
      onClick={() => { setOpen(true); dialog.current?.showModal(); }}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M18 8a6 6 0 0 0-12 0c0 6-2 7-3 9h18c-1-2-3-3-3-9M10 21h4" />
      </svg>
      {count > 0 && <span className="reminder-badge" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </button>
    <dialog ref={dialog} aria-labelledby="reminder-inbox-title" onClose={() => setOpen(false)}>
      <div className="dialog-title">
        <h1 id="reminder-inbox-title">Notificaciones</h1>
        <form method="dialog"><button className="secondary" type="submit">Cerrar</button></form>
      </div>
      {error && <div className="inline-error" role="alert">
        <p>{error}</p>
        <button className="secondary" type="button" onClick={() => setReload((previous) => previous + 1)}>Volver a cargar</button>
      </div>}
      {!items && !error && <p className="muted" role="status">Cargando avisos…</p>}
      {items?.length === 0 && <p className="muted" role="status">No hay avisos pendientes de ver.</p>}
      {!!items?.length && <>
        <ul className="reminder-list" aria-label="Avisos pendientes">
          {items.map((item) => <li key={item.id}>
            <time dateTime={new Date(item.createdAt).toISOString()}>{timestamp.format(item.createdAt)}</time>
            <p>{item.text}</p>
          </li>)}
        </ul>
        {count > items.length && <p className="muted">Se muestran {items.length} de {count} avisos pendientes.</p>}
        <button className="secondary reminder-mark" type="button" disabled={busy}
          onClick={() => void markVisible()}>Marcar estos avisos como vistos</button>
      </>}
    </dialog>
  </>;
}
