import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { MemoryResult, MemorySettings } from '../shared/memory.ts';
import { deleteMemory, editMemory, errorText, getMemory, revokeRule } from './api.ts';

export function MemoryCard({ result, acting, onDecision }: {
  result: MemoryResult; acting: boolean; onDecision: (confirm: boolean) => void;
}) {
  return <section className="commitment" aria-label="Memoria">
    <p role="status">{acting ? 'Guardando…' : result.text}</p>
    {result.state === 'proposal' && !acting && <div className="card-actions">
      <button className="primary" type="button" onClick={() => onDecision(true)}>Confirmar</button>
      <button className="secondary" type="button" onClick={() => onDecision(false)}>Ignorar</button>
    </div>}
  </section>;
}

export function MemoryPanel({ open }: { open: boolean }) {
  const [data, setData] = useState<MemorySettings | null>(null);
  const [edit, setEdit] = useState<number | null>(null);
  const [remove, setRemove] = useState<number | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function update(action?: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await action?.();
      setData(await getMemory());
      setEdit(null);
      setRemove(null);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (open) void update();
    else {
      setData(null);
      setEdit(null);
      setRemove(null);
    }
  }, [open]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = value.trim();
    const target = edit;
    if (target !== null && next && !busy) void update(() => editMemory(target, next));
  }

  if (!open) return null;
  return <section className="memory-panel" aria-label="Memoria y reglas">
    {error && <p className="error" role="alert">{error}</p>}
    {busy && <p className="muted" role="status">Cargando memoria…</p>}
    {data === null && !busy && error && <button className="secondary" type="button" onClick={() => void update()}>Reintentar</button>}
    {data && <>
      <h2>Memoria</h2>
      {!data.memories.length && <p className="muted">Todavía no hay recuerdos guardados.</p>}
      {data.memories.map((item) => <div key={item.id} className="memory-entry">
        <p className="commitment-title">{item.label}</p>
        {edit === item.id ? <form onSubmit={submit} className="memory-edit">
          <label htmlFor="memory-value">Valor</label>
          <input id="memory-value" maxLength={500} required value={value} onChange={(event) => setValue(event.target.value)} />
          <div className="card-actions">
            <button className="primary" disabled={busy} type="submit">Guardar</button>
            <button className="secondary" type="button" onClick={() => setEdit(null)}>Cancelar</button>
          </div>
        </form> : <>
          <p>{item.value}</p>
          <div className="card-actions">
            <button className="secondary" type="button" disabled={busy} onClick={() => { setEdit(item.id); setValue(item.value); setRemove(null); }}>Corregir</button>
            {remove === item.id ? <button className="secondary" type="button" disabled={busy}
              onClick={() => void update(() => deleteMemory(item.id, item.updatedAt))}>Confirmar eliminación</button>
              : <button className="secondary" type="button" disabled={busy} onClick={() => setRemove(item.id)}>Eliminar</button>}
          </div>
        </>}
      </div>)}
      <h2>Reglas confirmadas</h2>
      {!data.rules.length && <p className="muted">Todavía no hay reglas activas.</p>}
      {data.rules.map((rule) => <div key={rule.id} className="memory-entry">
        <p>«{rule.title}» dura {rule.minutes} minutos por defecto.</p>
        <button className="secondary" type="button" disabled={busy} onClick={() => void update(() => revokeRule(rule.id))}>Revocar regla</button>
      </div>)}
    </>}
  </section>;
}
