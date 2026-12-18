import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Turn } from '../shared/chat.ts';
import type { CommitmentDecision } from '../shared/commitments.ts';
import { gmailProblemText } from '../shared/gmail.ts';
import type { GmailSettings } from '../shared/gmail.ts';
import { allowGmailRule, connectGmail, disconnectGmail, dismissGmail, errorText, getGmail, prepareGmail, revokeGmailRule, syncGmail } from './api.ts';
import { CommitmentCard } from './commitment.tsx';

export function GmailCard({ turn, zone, acting, onDecision, onUpdate, onRefresh }: {
  turn: Turn; zone: string; acting: boolean; onDecision: (decision: CommitmentDecision) => void;
  onUpdate: (turn: Turn) => void; onRefresh: () => void;
}) {
  const capture = turn.gmail!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmRule, setConfirmRule] = useState(false);
  const result = turn.commitment ?? { state: 'question' as const, text: 'Revisá los datos del evento detectado en Gmail.' };
  const editable = !capture.attempted && ['question', 'conflict', 'error'].includes(result.state);

  async function update(action: () => Promise<unknown>) {
    if (busy || acting) return;
    setBusy(true);
    setError('');
    try { await action(); } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void update(async () => onUpdate(await prepareGmail(turn.id, {
      date: String(data.get('date')), hour: String(data.get('hour')), minutes: Number(data.get('minutes')),
    })));
  }

  return <section className="gmail-capture" aria-label="Compromiso detectado en Gmail">
    <div className="gmail-source">
      <p className="commitment-label">Gmail · {capture.sender}</p>
      <p className="commitment-title">{capture.subject}</p>
    </div>
    <CommitmentCard result={result} zone={zone} acting={acting} onDecision={onDecision} confirmLabel="Agendar" />
    {editable && <form className="gmail-fields" onSubmit={prepare} aria-label="Datos del compromiso">
      <label>Fecha<input name="date" type="date" required defaultValue={capture.date ?? ''} /></label>
      <label>Hora<input name="hour" type="time" required defaultValue={capture.hour ?? ''} /></label>
      <label>Duración en minutos<input name="minutes" type="number" required min={5} max={720} defaultValue={capture.minutes ?? ''} /></label>
      <div className="card-actions">
        <button className="primary" type="submit" disabled={busy || acting}>Revisar horario</button>
        <button className="secondary" type="button" disabled={busy || acting} onClick={() => void update(async () => onUpdate(await dismissGmail(turn.id)))}>Ignorar</button>
      </div>
    </form>}
    {result.state === 'confirmed' && capture.authenticated && (capture.ruleId ? <div className="gmail-rule">
      <p className="muted">Agendado automático habilitado para este curso.</p>
      <button className="secondary" type="button" disabled={busy} onClick={() => void update(async () => {
        await revokeGmailRule(capture.ruleId!);
        onRefresh();
      })}>Deshacer regla</button>
    </div> : <div className="gmail-rule">
      {confirmRule ? <>
        <p>Permitir que po-dots agende futuros avisos de «{capture.title}» enviados por {capture.sender} cuando tengan fecha, hora y duración válidas y el calendario esté libre.</p>
        <div className="card-actions">
          <button className="primary" type="button" disabled={busy} onClick={() => void update(async () => {
            await allowGmailRule(turn.id);
            setConfirmRule(false);
            onRefresh();
          })}>Confirmar regla</button>
          <button className="secondary" type="button" disabled={busy} onClick={() => setConfirmRule(false)}>Cancelar</button>
        </div>
      </> : <button className="secondary" type="button" onClick={() => setConfirmRule(true)}>Automatizar este curso</button>}
    </div>)}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}

export function GmailPanel({ open, zone, oauthFailed, revision }: { open: boolean; zone: string; oauthFailed: boolean; revision: number }) {
  const [data, setData] = useState<GmailSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    void getGmail().then((value) => { if (active) setData(value); }, (failure: unknown) => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, [open, revision]);

  async function update(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try { await action(); setData(await getGmail()); }
    catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  if (!open) return null;
  return <section className="memory-panel" aria-label="Gmail">
    <h2>Gmail</h2>
    {data && <>
      <p className="muted">{data.connected ? data.lastSync && !data.error ? 'Conectado en modo solo lectura.'
        : 'Autorización de Gmail guardada.' : 'Gmail desconectado.'}</p>
      {data.lastSync && data.connected && <p className="muted">Última consulta completa {new Intl.DateTimeFormat('es-AR', {
        dateStyle: 'short', timeStyle: 'short', timeZone: zone,
      }).format(data.lastSync)}</p>}
      {data.syncing ? <p className="muted" role="status">Consultando Gmail…</p>
        : data.error && <p className="error" role="status">{gmailProblemText[data.error] ?? gmailProblemText.unavailable}</p>}
      <div className="card-actions">
        {data.configured && (!data.connected || data.error === 'credentials') && <button type="button" className="secondary" disabled={busy} onClick={() => void update(async () => {
          const { url } = await connectGmail();
          location.assign(url);
        })}>{data.error === 'credentials' ? 'Reconectar Gmail' : 'Conectar Gmail'}</button>}
        {data.connected && <>
          <button type="button" className="secondary" disabled={busy || data.syncing}
            onClick={() => void update(syncGmail)}>Buscar correos ahora</button>
          <button type="button" className="secondary" disabled={busy}
            onClick={() => void update(disconnectGmail)}>Desconectar Gmail</button>
        </>}
      </div>
      {data.rules.map((rule) => <div key={rule.id} className="memory-entry">
        <p>Agendar «{rule.course}» a partir de mensajes de {rule.sender}.</p>
        <button type="button" className="secondary" disabled={busy} onClick={() => void update(() => revokeGmailRule(rule.id))}>Revocar regla</button>
      </div>)}
    </>}
    {(error || oauthFailed) && <p className="error" role="alert">{error || 'Google no confirmó el acceso a Gmail.'}</p>}
  </section>;
}
