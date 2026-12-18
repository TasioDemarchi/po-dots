import type { Commitment } from '../shared/commitments.ts';
import { localIso, shiftDay } from './agenda-intent.ts';

export interface GoogleEvent extends Commitment {
  kind: 'event';
  id: string;
  etag?: string;
  recurring?: boolean;
  blocks?: boolean;
}

export interface GoogleTask extends Commitment {
  kind: 'task';
  id: string;
  notes?: string;
}

export interface CalendarTasks {
  events(query: { start?: string; end?: string; title?: string }): Promise<GoogleEvent[]>;
  nextEvent(after: number, zone: string): Promise<GoogleEvent | null>;
  busy(start: string, end: string): Promise<{ start: string; end: string }[]>;
  event(id: string): Promise<GoogleEvent | null>;
  addEvent(event: GoogleEvent, marker: string): Promise<GoogleEvent>;
  moveEvent(id: string, start: string, end: string, etag: string): Promise<GoogleEvent>;
  tasks(query?: { day?: string; all?: boolean }): Promise<GoogleTask[]>;
  task(id: string): Promise<GoogleTask | null>;
  addTask(title: string, date: string | undefined, marker: string): Promise<GoogleTask>;
  changeTask(id: string, change: { date: string } | { completed: true }): Promise<GoogleTask>;
}

export class GoogleError extends Error {
  readonly status: number;

  constructor(status: number) {
    super('Error de Google.');
    this.status = status;
  }
}

const calendar = 'https://www.googleapis.com/calendar/v3';
const tasks = 'https://tasks.googleapis.com/tasks/v1/lists/@default/tasks';
const events = calendar + '/calendars/primary/events';
const encoded = encodeURIComponent;

type WireEvent = {
  id?: string; summary?: string; etag?: string; recurringEventId?: string; recurrence?: unknown[];
  status?: string; transparency?: string;
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
};
type WireTask = { id?: string; title?: string; due?: string; notes?: string; status?: string; deleted?: boolean };
type List<T> = { items?: T[]; nextPageToken?: string; timeZone?: string };

function calendarEvent(value: WireEvent): GoogleEvent {
  if (!value.id || !value.start || value.status === 'cancelled') throw new GoogleError(502);
  return {
    kind: 'event', id: value.id, title: value.summary ?? 'Evento sin título',
    etag: value.etag, recurring: Boolean(value.recurringEventId || value.recurrence?.length), blocks: value.transparency !== 'transparent',
    start: value.start.dateTime, end: value.end?.dateTime, date: value.start.date,
  };
}

function googleTask(value: WireTask): GoogleTask {
  if (!value.id || typeof value.title !== 'string' || value.deleted) throw new GoogleError(502);
  return { kind: 'task', id: value.id, title: value.title, date: value.due?.slice(0, 10),
    notes: value.notes, completed: value.status === 'completed' };
}

export function googleClient(accessToken: () => Promise<string>, fetcher = fetch): CalendarTasks {
  async function call<T>(url: string, method = 'GET', data?: object, etag?: string): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${await accessToken()}` };
    if (data) headers['content-type'] = 'application/json';
    if (etag) headers['if-match'] = etag;
    const response = await fetcher(url, { method, headers, body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(12_000), redirect: 'error' });
    if (!response.ok) throw new GoogleError(response.status);
    return await response.json() as T;
  }
  async function* pages<T>(url: string, parameters: Record<string, string>) {
    const query = new URLSearchParams(parameters);
    for (let page = 0; page < 10; page++) {
      const result: List<T> = await call<List<T>>(`${url}?${query}`);
      yield result;
      if (!result.nextPageToken) return;
      query.set('pageToken', result.nextPageToken);
    }
    throw new GoogleError(502);
  }
  async function list<T>(url: string, parameters: Record<string, string>) {
    const items: T[] = [];
    for await (const page of pages<T>(url, parameters)) items.push(...(page.items ?? []));
    return items;
  }
  async function lookup<T>(url: string) {
    try { return await call<T>(url); } catch (error) {
      if (error instanceof GoogleError && (error.status === 404 || error.status === 410)) return null;
      throw error;
    }
  }
  const due = (date: string | undefined) => date ? `${date}T00:00:00.000Z` : undefined;
  return {
    async events({ start, end, title }) {
      const filters: Record<string, string> = { showDeleted: 'false', maxResults: '250' };
      if (start) filters.timeMin = start;
      if (end) filters.timeMax = end;
      if (title) filters.q = title;
      if (start && end) { filters.singleEvents = 'true'; filters.orderBy = 'startTime'; }
      return (await list<WireEvent>(events, filters)).filter((item) => item.status !== 'cancelled').map(calendarEvent);
    },
    async nextEvent(after, zone) {
      const filters = { timeMin: new Date(after).toISOString(), singleEvents: 'true', orderBy: 'startTime',
        showDeleted: 'false', maxResults: '50', fields: 'nextPageToken,timeZone,items(id,summary,status,start,end)' };
      for await (const page of pages<WireEvent>(events, filters)) {
        for (const item of page.items ?? []) {
          if (item.status === 'cancelled') continue;
          const event = calendarEvent(item);
          // timeMin filters event ends, so results may include events already in progress.
          const start = event.start ?? (event.date && localIso(event.date, '00:00', page.timeZone ?? zone));
          if (!start || !Number.isFinite(Date.parse(start))) throw new GoogleError(502);
          if (Date.parse(start) >= after) return event;
        }
      }
      return null;
    },
    async busy(start, end) {
      const response = await call<{ calendars?: Record<string, { errors?: unknown[]; busy?: { start: string; end: string }[] }> }>(
        calendar + '/freeBusy', 'POST', { timeMin: start, timeMax: end, items: [{ id: 'primary' }] });
      const [value] = Object.values(response.calendars ?? {});
      if (!value || value.errors?.length || !Array.isArray(value.busy) || value.busy.some((slot) =>
        !slot || !Number.isFinite(Date.parse(slot.start)) || !Number.isFinite(Date.parse(slot.end)))) throw new GoogleError(502);
      return value.busy;
    },
    async event(id) {
      const value = await lookup<WireEvent>(`${events}/${encoded(id)}`);
      return value && value.status !== 'cancelled' ? calendarEvent(value) : null;
    },
    async addEvent(event, marker) {
      return calendarEvent(await call(events + '?sendUpdates=none', 'POST', {
        id: event.id, summary: event.title, start: { dateTime: event.start }, end: { dateTime: event.end },
        extendedProperties: { private: { poDotsRequest: marker } },
      }));
    },
    async moveEvent(id, start, end, etag) {
      return calendarEvent(await call(`${events}/${encoded(id)}?sendUpdates=none`, 'PATCH',
        { start: { dateTime: start }, end: { dateTime: end } }, etag));
    },
    async tasks(query) {
      const filters: Record<string, string> = { maxResults: '100', showCompleted: 'true', showHidden: 'true', showDeleted: 'false' };
      if (query?.day) {
        filters.dueMin = `${query.day}T00:00:00Z`;
        // Google filters by date; a timestamp later on the same day can still exclude it.
        filters.dueMax = `${shiftDay(query.day, 1)}T00:00:00Z`;
      }
      return (await list<WireTask>(tasks, filters)).filter((item) => !item.deleted).map(googleTask)
        .filter((task) => query?.all || !query?.day || task.date === query.day);
    },
    async task(id) {
      const value = await lookup<WireTask>(`${tasks}/${encoded(id)}`);
      return value && !value.deleted ? googleTask(value) : null;
    },
    async addTask(title, date, marker) {
      return googleTask(await call(tasks, 'POST', { title, due: due(date), notes: marker }));
    },
    async changeTask(id, change) {
      return googleTask(await call(`${tasks}/${encoded(id)}`, 'PATCH',
        'date' in change ? { due: due(change.date) } : { status: 'completed' }));
    },
  };
}
