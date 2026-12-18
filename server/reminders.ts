import { createHash } from 'node:crypto';
import { clockPattern } from '../shared/reminders.ts';
import type { ReminderSettings } from '../shared/reminders.ts';
import type { Turn } from '../shared/chat.ts';
import { dayAt, localIso, shiftDay } from './agenda-intent.ts';
import type { CalendarTasks, GoogleEvent, GoogleTask } from './google.ts';
import type { PushTransport } from './push.ts';
import type { Store } from './store.ts';

const minute = 60_000;
const key = (title: string) => title.normalize('NFKC').trim().toLocaleLowerCase('es');
const clock = new RegExp(clockPattern);

export function reminderReply(turn: Turn, store: Store, zone: string) {
  const reminders = store.reminders;
  const settings = reminders.settings();
  const prompt = turn.prompt.replace(/[.!?]+$/, '');
  function save(next: ReminderSettings) {
    reminders.configure(next);
    return describe(next);
  }
  function describe(value: ReminderSettings) {
    return `${value.enabled ? 'Avisos activos' : 'Avisos silenciados'}. Horario ${value.from}–${value.until} (${zone}). Anticipación para eventos con hora: ${value.lead} min.`;
  }
  if (/^avisos$/iu.test(prompt)) return describe(settings);
  if (/^activ[áa] (?:los )?avisos$/iu.test(prompt)) return save({ ...settings, enabled: true });
  if (/^silenci[áa] (?:los )?avisos$/iu.test(prompt)) return save({ ...settings, enabled: false });
  const hours = prompt.match(/^horario de avisos (?:de )?(\S+) a (\S+)$/iu);
  if (hours) {
    const [, from, until] = hours;
    return clock.test(from) && clock.test(until) && from !== until
      ? save({ ...settings, from, until }) : 'Elegí dos horas distintas en formato HH:MM.';
  }
  const lead = prompt.match(/^avisame (\d{1,4}) minutos antes$/iu);
  if (lead) {
    const minutes = Number(lead[1]);
    return minutes >= 5 && minutes <= 720 ? save({ ...settings, lead: minutes }) : 'Elegí una anticipación de 5 a 720 minutos.';
  }
  const habit = prompt.match(/^seguimiento diario de "([^"\n]+)" a las (\S+)$/iu);
  if (habit) {
    const [, rawTitle, time] = habit;
    const title = rawTitle.trim();
    if (!title || title.length > 160 || !clock.test(time)) return 'Usá un título de hasta 160 caracteres y una hora en formato HH:MM.';
    reminders.saveHabit({ key: key(title), title, time });
    return `Guardé el seguimiento diario de «${title}» a las ${time}. ${describe(settings)}`;
  }
  const stop = prompt.match(/^dej[áa] de seguir "([^"\n]+)"$/iu);
  if (stop) return reminders.stopHabit(key(stop[1])) ? 'Desactivé el seguimiento diario.' : 'No encontré ese seguimiento activo.';
  const check = prompt.match(/^registr[áa] "([^"\n]+)" como (hecho|no hecho)$/iu);
  if (check) {
    const day = dayAt(turn.createdAt, zone);
    return reminders.checkIn(key(check[1]), day, check[2].toLowerCase() === 'hecho', turn.createdAt, turn.id)
      ? `Guardé «${check[1].trim()}» como ${check[2].toLowerCase()} para el ${day}.` : 'No encontré ese seguimiento activo.';
  }
  return null;
}

export function scheduler(store: Store, client: CalendarTasks | undefined, connected: () => boolean,
  zone: string, push?: PushTransport, now = Date.now, activity = () => {},
  report: (component: 'Calendar' | 'Tasks' | 'Web Push', status?: number) => void = () => {}) {
  const reminders = store.reminders;
  const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone });
  const date = new Intl.DateTimeFormat('es-AR', { dateStyle: 'long', timeZone: zone });
  let running: Promise<void> | undefined;

  function window() {
    const settings = reminders.settings();
    const time = clock.format(now());
    const allowed = settings.enabled && (settings.from < settings.until
      ? time >= settings.from && time < settings.until
      : time >= settings.from || time < settings.until);
    return { settings, time, allowed };
  }

  function publishCommitments(items: (GoogleEvent | GoogleTask)[], day: string) {
    const current = now();
    const { allowed, settings } = window();
    if (!allowed || dayAt(current, zone) !== day) return;
    const until = Date.parse(localIso(shiftDay(day, 1), '00:00', zone) ?? '');
    const notices = items.flatMap((item) => {
      if (item.completed) return [];
      const start = item.start ? Date.parse(item.start) : undefined;
      if (start === undefined ? item.date !== day : !(current < start && start <= current + settings.lead * minute)) return [];
      const label = item.kind === 'task' ? 'Vence hoy' : 'Próximo evento';
      const dateText = start === undefined ? date.format(current) : `${date.format(start)} a las ${clock.format(start)}`;
      const [memory] = store.memory.relevant(item.title);
      const context = memory ? `\nRecuerdo relacionado («${memory.label}»): ${memory.value}` : '';
      const id = createHash('sha256').update(JSON.stringify([item.kind, item.id, start ?? day])).digest('base64url');
      return [{ key: id, text: `${label}: ${item.title}\n${dateText}${context}`, expires: start ?? until }];
    });
    if (reminders.publish(notices, current, Boolean(push))) activity();
  }

  async function deliver() {
    if (!push || !window().allowed) return;
    await Promise.all(reminders.duePush(now()).map(async (job) => {
      if (!window().allowed || !reminders.claimPush(job, now())) return;
      let status: number;
      try { status = await push.send(job.endpoint); } catch {
        if (job.attempts === 2) report('Web Push');
        return;
      }
      if (status === 404 || status === 410) {
        reminders.removeDevice(job.endpoint);
        report('Web Push', status);
      } else if (status !== 429 && status < 500) {
        reminders.finishPush(job);
        report('Web Push', status);
      } else if (job.attempts === 2) report('Web Push', status);
    }));
  }

  async function poll() {
    const { allowed, settings, time } = window();
    if (!allowed) return;
    const current = now();
    const day = dayAt(current, zone);
    const midnight = localIso(shiftDay(day, 1), '00:00', zone);
    const start = localIso(day, '00:00', zone);
    if (midnight && reminders.publish(reminders.dueHabits(day, time).map((habit) => ({
      key: `habit:${day}:${habit.key}`,
      text: `¿Cómo te fue hoy con «${habit.title}»?\nPara responder, escribí: Registrá "${habit.title}" como hecho o Registrá "${habit.title}" como no hecho.`,
      expires: Date.parse(midnight),
    })), current, Boolean(push))) activity();
    if (client && connected() && start && midnight) {
      const end = new Date(Math.max(Date.parse(midnight), current + settings.lead * minute + 1000)).toISOString();
      const results = await Promise.allSettled([
        client.events({ start, end }).catch(() => { report('Calendar'); return []; }).then((items) => publishCommitments(items, day)),
        client.tasks({ day }).catch(() => { report('Tasks'); return []; }).then((items) => publishCommitments(items, day)),
        deliver(),
      ]);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    }
    await deliver();
  }

  return {
    tick() {
      running ??= poll().finally(() => { running = undefined; });
      return running;
    },
    async drain() { await running; },
  };
}
