import { createHash } from 'node:crypto';
import type { Commitment, CommitmentDecision, CommitmentResult } from '../shared/commitments.ts';
import type { GmailDetails } from '../shared/gmail.ts';
import type { Turn } from '../shared/chat.ts';
import { GoogleError } from './google.ts';
import type { CalendarTasks, GoogleEvent } from './google.ts';
import { localIso, shiftDay, parseIntent } from './agenda-intent.ts';
import type { Intent, WriteIntent } from './agenda-intent.ts';
import type { Store } from './store.ts';

type Action =
  | { kind: 'event'; item: Commitment; id: string; etag?: string; edit: boolean }
  | { kind: 'task'; item: Commitment; id?: string; complete?: boolean };

export interface Operation {
  intent: Intent;
  result: CommitmentResult;
  action?: Action;
  attempted?: boolean;
  fromGmail?: true;
}

const normalized = (text: string) => text.normalize('NFKC').trim().toLocaleLowerCase('es');
const markerFor = (turn: Turn) => `po-dots:${turn.requestId}`;
const errorResult = (text: string, retry = true): CommitmentResult => ({ state: 'error', text, retry });
const question = (text: string): CommitmentResult => ({ state: 'question', text });
const sameInstant = (first: string | undefined, second: string | undefined) =>
  Boolean(first && second && Date.parse(first) === Date.parse(second));

function display(item: Commitment): Commitment {
  const { title, kind, date, start, end, completed } = item;
  return { title, kind, date, start, end, completed };
}

export function agenda(store: Store, client: CalendarTasks | undefined, connected: () => boolean, zone: string) {
  function save(turn: Turn, operation: Operation, result: CommitmentResult) {
    store.saveOperation(turn.id, { ...operation, result }, true);
    return store.find(turn.id)!;
  }

  async function occupied(action: Extract<Action, { kind: 'event' }>) {
    if (!client) return false;
    const busy = await client.busy(action.item.start!, action.item.end!);
    if (!busy.length) return false;
    if (!action.edit) return true;
    const [original, events] = await Promise.all([client.event(action.id), client.events({ start: action.item.start, end: action.item.end })]);
    if (!original?.start || !original.end || original.etag !== action.etag) throw new GoogleError(412);
    return busy.some((slot) => Date.parse(slot.start) < Date.parse(original.start!) || Date.parse(slot.end) > Date.parse(original.end!)) ||
      events.some((event) => event.id !== action.id && event.blocks !== false);
  }

  async function existingGmailEvent(action: Extract<Action, { kind: 'event' }>) {
    if (!client) return undefined;
    const events = await client.events({ start: action.item.start!, end: action.item.end! });
    return events.find((event) => normalized(event.title) === normalized(action.item.title) && sameInstant(event.start, action.item.start));
  }

  const alreadyListed = (event: GoogleEvent): CommitmentResult => ({ state: 'listed',
    text: 'El evento ya está en Google Calendar.', items: [display(event)] });

  async function prepare(turn: Turn, operation: Operation) {
    const intent = operation.intent;
    if (intent.kind === 'clarify') return save(turn, operation, question(intent.question));
    if (!client || !connected()) return save(turn, operation, errorResult('Conectá Calendar y Tasks en Ajustes para continuar.'));
    try {
      if (intent.kind === 'nextEvent') {
        const next = await client.nextEvent(Date.now(), zone);
        return save(turn, operation, { state: 'listed', text: next ? 'Este es tu próximo evento en Google Calendar.'
          : 'No hay próximos eventos en tu calendario principal.', items: next ? [display(next)] : [] });
      }
      if (intent.kind === 'agenda' || intent.kind === 'calendarDay' || intent.kind === 'availability') {
        const start = localIso(intent.date, intent.hour ?? '00:00', zone);
        const end = intent.hour && intent.minutes && start
          ? new Date(Date.parse(start) + intent.minutes * 60_000).toISOString()
          : localIso(shiftDay(intent.date, 1), '00:00', zone);
        if (!start || !end) return save(turn, operation, question('Indicame una fecha y hora válidas.'));
        if (intent.kind === 'availability') {
          const busy = await client.busy(start, end);
          return save(turn, operation, { state: 'listed', text: busy.length ? 'Estos horarios están ocupados.' : 'El calendario está libre en el horario consultado.',
            items: busy.map((slot) => ({ ...slot, title: 'Ocupado', kind: 'event' })) });
        }
        if (intent.kind === 'calendarDay') {
          const events = await client.events({ start, end });
          return save(turn, operation, { state: 'listed', text: events.length ? 'Estos son tus eventos de Google Calendar.'
            : 'No hay eventos para ese día en tu calendario principal.', items: events.map(display) });
        }
        const [events, tasks] = await Promise.all([client.events({ start, end }), client.tasks({ day: intent.date })]);
        const items = [...events, ...tasks].map(display);
        return save(turn, operation, { state: 'listed', text: items.length ? 'Estos son tus compromisos.' : 'No hay compromisos para ese día.', items });
      }
      if (intent.kind === 'createEvent' || intent.kind === 'moveEvent') {
        if (!intent.date) return save(turn, operation, question('¿Para qué día?'));
        if (!intent.hour) return save(turn, operation, question('¿A qué hora?'));
        let match: GoogleEvent | undefined;
        if (intent.kind === 'moveEvent') {
          const events = (await client.events({ title: intent.title })).filter((event) => normalized(event.title) === normalized(intent.title));
          if (events.length !== 1 || !events[0].start || !events[0].end || !events[0].etag || events[0].recurring) {
            return save(turn, operation, question('Necesito un evento con horario, título exacto y sin recurrencia. El título debe identificar un solo evento.'));
          }
          match = events[0];
        }
        const remembered = !operation.fromGmail && !match && !intent.minutes ? store.memory.duration(intent.title) : null;
        const minutes = intent.minutes ?? (match ? (Date.parse(match.end!) - Date.parse(match.start!)) / 60_000 : remembered);
        if (!minutes || minutes < 5 || minutes > 720) {
          return save(turn, operation, question('¿Cuánto tiempo debería durar? Por ejemplo, 45 minutos.'));
        }
        const start = localIso(intent.date, intent.hour, zone);
        if (!start) return save(turn, operation, question('La hora indicada no existe en tu zona horaria. ¿Qué otro horario preferís?'));
        if (operation.fromGmail && Date.parse(start) <= Date.now()) return save(turn, operation, question('El horario del correo ya pasó. Indicame una fecha y hora futuras.'));
        const end = new Date(Date.parse(start) + minutes * 60_000).toISOString();
        const item: Commitment = { kind: 'event', title: match?.title ?? intent.title, start, end };
        const id = operation.fromGmail ? createHash('sha256').update(JSON.stringify([normalized(item.title), start])).digest('hex')
          : turn.requestId.replaceAll('-', '');
        operation.action = { kind: 'event', item, id: match?.id ?? id,
          etag: match?.etag, edit: Boolean(match) };
        if (operation.fromGmail) {
          const existing = await existingGmailEvent(operation.action);
          if (existing) return save(turn, operation, alreadyListed(existing));
        }
        if (await occupied(operation.action)) {
          return save(turn, operation, { state: 'conflict', text: 'Ese horario está ocupado. Elegí otro horario para el evento.', items: [item] });
        }
      } else {
        const taskIntent = intent as Extract<WriteIntent, { kind: 'createTask' | 'moveTask' }> | { kind: 'completeTask'; title: string };
        if (taskIntent.kind === 'moveTask' && !taskIntent.date) return save(turn, operation, question('¿Para qué día querés mover la tarea?'));
        const matches = taskIntent.kind === 'createTask' ? [] : (await client.tasks({ all: true }))
          .filter((item) => normalized(item.title) === normalized(taskIntent.title));
        if (taskIntent.kind !== 'createTask' && matches.length !== 1) {
          return save(turn, operation, question('Indicame el título exacto de una tarea que aparezca una sola vez en la lista predeterminada.'));
        }
        const match = matches[0];
        operation.action = {
          kind: 'task', id: match?.id, complete: taskIntent.kind === 'completeTask',
          item: { kind: 'task', title: match?.title ?? taskIntent.title,
            date: taskIntent.kind === 'completeTask' ? match?.date : taskIntent.date ?? undefined },
        };
      }
      return save(turn, operation, { state: 'proposal', text: 'Confirmá el compromiso para guardarlo en Google.', items: [operation.action.item] });
    } catch {
      return save(turn, operation, errorResult('No pude consultar Google. Podés reintentar la consulta.'));
    }
  }

  async function confirm(turn: Turn, operation: Operation, mayWrite: boolean, allowed = () => true) {
    const action = operation.action;
    if (!action || !client || !connected()) return save(turn, operation, errorResult('Reconectá Calendar y Tasks para continuar.'));
    const marker = markerFor(turn);
    store.saveOperation(turn.id, { ...operation, result: { state: 'processing', text: 'Verificando con Google…', items: [action.item] } });
    const confirmed = (item: Commitment) => save(turn, operation, { state: 'confirmed', text: 'Google confirmó el cambio.', items: [display(item)] });
    const failedChange = (text: string) => save(turn, operation, { ...errorResult(text), items: [action.item] });
    const verify = (item: Commitment | null): item is Commitment => {
      if (!item || item.title !== action.item.title) return false;
      if (action.kind === 'event') return sameInstant(item.start, action.item.start) && sameInstant(item.end, action.item.end);
      return action.complete ? item.completed === true : item.date === action.item.date;
    };

    try {
      if (operation.attempted) {
        const found = action.kind === 'event' ? await client.event(action.id)
          : action.id ? await client.task(action.id)
          : (await client.tasks({ all: true })).find((task) => task.notes === marker) ?? null;
        if (verify(found)) return confirmed(found);
        return failedChange('Google aún no confirma el cambio. Podés volver a verificarlo sin repetir la escritura.');
      }
      if (!mayWrite) return save(turn, operation, { state: 'proposal', text: 'Confirmá el compromiso para guardarlo en Google.', items: [action.item] });
      if (action.kind === 'event' && operation.fromGmail) {
        if (Date.parse(action.item.start!) <= Date.now()) return save(turn, operation, question('El horario del correo ya pasó. Indicame una fecha y hora futuras.'));
        const existing = await existingGmailEvent(action);
        if (existing) return save(turn, operation, alreadyListed(existing));
      }
      if (action.kind === 'event' && await occupied(action)) {
        return save(turn, operation, { state: 'conflict', text: 'El horario se ocupó. Elegí otro horario para el evento.', items: [action.item] });
      }
      if (!allowed()) return save(turn, operation, { state: 'proposal', text: 'Confirmá el compromiso para guardarlo en Google.', items: [action.item] });
      operation.attempted = true;
      store.saveOperation(turn.id, { ...operation, result: { state: 'processing', text: 'Guardando en Google…', items: [action.item] } });
      const saved = action.kind === 'event'
        ? action.edit ? await client.moveEvent(action.id, action.item.start!, action.item.end!, action.etag!)
          : await client.addEvent({ ...action.item, kind: 'event', id: action.id }, marker)
        : action.id ? await client.changeTask(action.id, action.complete ? { completed: true } : { date: action.item.date! })
          : await client.addTask(action.item.title, action.item.date, marker);
      if (!saved.id || (action.id && saved.id !== action.id) || !verify(saved)) {
        return failedChange('Google devolvió datos diferentes. Podés volver a verificar el resultado.');
      }
      return confirmed(saved);
    } catch (failure) {
      if (failure instanceof GoogleError && [400, 401, 403, 404, 412, 429].includes(failure.status) && mayWrite) {
        operation.attempted = false;
        return failedChange('Google rechazó el cambio. Reintentá para revisar la propuesta antes de confirmar.');
      }
      return failedChange(operation.attempted
        ? 'No pude verificar el resultado en Google. Reintentar solo verifica el cambio.'
        : 'No pude consultar disponibilidad. Podés reintentar.');
    }
  }

  return {
    dismissGmail(turn: Turn, title: string, details: GmailDetails) {
      const operation: Operation = { intent: { kind: 'createEvent', title, ...details }, fromGmail: true,
        result: { state: 'dismissed', text: 'Propuesta de Gmail descartada.' } };
      return save(turn, operation, operation.result);
    },
    async fromGmail(turn: Turn, title: string, details: GmailDetails, automatic?: () => boolean) {
      const operation: Operation = { intent: { kind: 'createEvent', title, ...details }, fromGmail: true,
        result: { state: 'processing', text: 'Consultando Google…' } };
      store.saveOperation(turn.id, operation);
      const prepared = await prepare(turn, operation);
      if (prepared.commitment?.state === 'proposal' && automatic?.()) return confirm(prepared, operation, true, automatic);
      return prepared;
    },
    fromModel(turn: Turn, intent: Intent) {
      return prepare(turn, { intent, result: { state: 'processing', text: 'Consultando Google…' } });
    },
    maybeAnswer(turn: Turn) {
      const old = store.previousQuestion(turn.id);
      const previous = old?.intent;
      const parsed = parseIntent(turn.prompt, turn.createdAt, zone,
        previous && 'title' in previous ? previous : undefined);
      if (!parsed) return null;
      return prepare(turn, { intent: parsed, result: { state: 'processing', text: 'Consultando Google…' } });
    },
    change(turn: Turn, operation: Operation, decision: CommitmentDecision) {
      if (operation.result.state === 'processing' || operation.result.state === 'confirmed') return turn;
      if (decision === 'confirm' && operation.result.state === 'proposal') return confirm(turn, operation, true);
      if (decision === 'dismiss' && operation.result.state === 'proposal') {
        return save(turn, operation, { state: 'dismissed', text: 'Propuesta descartada.' });
      }
      if (decision === 'retry' && operation.result.state === 'error' && operation.result.retry) {
        if (operation.attempted) return confirm(turn, operation, false);
        store.saveOperation(turn.id, { ...operation, result: { state: 'processing', text: 'Consultando Google…' } });
        return prepare(turn, { ...operation, action: undefined });
      }
      return turn;
    },
  };
}
