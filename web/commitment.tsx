import type { Commitment, CommitmentDecision, CommitmentResult } from '../shared/commitments.ts';

const labels = {
  question: 'Necesito un dato',
  listed: 'Google',
  proposal: 'Propuesta',
  processing: 'Consultando',
  conflict: 'Conflicto',
  confirmed: '✓ Confirmado',
  error: 'No confirmado',
  dismissed: 'Descartado',
};

function when(item: Commitment, zone: string) {
  const date = new Intl.DateTimeFormat('es-AR', { dateStyle: 'long', timeZone: item.date ? 'UTC' : zone });
  if (item.date) return date.format(Date.parse(item.date + 'T00:00:00Z'));
  if (!item.start) return item.kind === 'task' ? 'Sin vencimiento' : '';
  const start = new Date(item.start);
  const clock = new Intl.DateTimeFormat('es-AR', { timeStyle: 'short', timeZone: zone });
  if (!item.end) return `${date.format(start)}, ${clock.format(start)}`;
  const end = new Date(item.end);
  const duration = (end.getTime() - start.getTime()) / 60_000;
  const endDay = date.format(end);
  return `${date.format(start)}, ${clock.format(start)} a ${endDay === date.format(start) ? '' : endDay + ', '}${clock.format(end)} · ${duration} min`;
}

export function CommitmentCard({ result, zone, acting, onDecision, confirmLabel = 'Confirmar' }: {
  result: CommitmentResult; zone: string; acting: boolean; onDecision: (decision: CommitmentDecision) => void; confirmLabel?: string;
}) {
  const state = acting ? 'processing' : result.state;
  return <section className={`commitment ${state}`} aria-label={labels[state]}>
    <div aria-live="polite">
      <p className="commitment-label">{labels[state]}</p>
      <p>{acting ? 'Verificando con Google…' : result.text}</p>
    </div>
    {result.items?.map((item, index) => <div className="commitment-item" key={index}>
      <p className="commitment-title">{item.title}</p>
      <p className="muted">{item.kind === 'event' ? 'Google Calendar' : 'Google Tasks'} · {when(item, zone)}
        {item.completed ? ' · Completada' : ''}</p>
    </div>)}
    {!acting && state === 'proposal' && <div className="card-actions">
      <button className="primary" type="button" onClick={() => onDecision('confirm')}>{confirmLabel}</button>
      <button className="secondary" type="button" onClick={() => onDecision('dismiss')}>Ignorar</button>
    </div>}
    {!acting && state === 'error' && result.retry &&
      <button className="secondary" type="button" onClick={() => onDecision('retry')}>Reintentar</button>}
  </section>;
}
