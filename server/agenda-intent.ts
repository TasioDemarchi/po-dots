export const defaultZone = 'America/Argentina/Buenos_Aires';

export type WriteIntent =
  | { kind: 'createEvent' | 'moveEvent'; title: string; date: string | null; hour: string | null; minutes: number | null }
  | { kind: 'createTask' | 'moveTask'; title: string; date: string | null }
  | { kind: 'completeTask'; title: string };

export type Intent = WriteIntent | { kind: 'agenda' | 'calendarDay' | 'availability'; date: string; hour: string | null; minutes: number | null }
  | { kind: 'nextEvent' }
  | { kind: 'clarify'; question: string };

const dayPattern = /\b(pasado mañana|mañana|hoy|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{4})?)\b/iu;
const clockPattern = /\ba\s+las?\s+(\d{1,2})(?::(\d{2}))?\s*(?:hs?\b)?/iu;
const lengthPattern = /\b(\d{1,3}|una|un|media)\s*(min(?:uto)?s?|horas?|hs?)\b/iu;
const pad = (n: number) => String(n).padStart(2, '0');
const wallFormatter = (timeZone: string) => new Intl.DateTimeFormat('en-CA', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function wall(ms: number, zone: string) {
  return Object.fromEntries(wallFormatter(zone).formatToParts(ms).map(({ type, value }) => [type, value]));
}

export function dayAt(ms: number, zone: string) {
  const { year, month, day } = wall(ms, zone);
  return `${year}-${month}-${day}`;
}

export function localIso(date: string, hour: string, zone: string) {
  const expected = `${date}T${hour}`;
  const target = Date.parse(expected + ':00Z');
  if (!Number.isFinite(target)) return null;
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const p = wall(guess, zone);
    const observed = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
    if (observed === expected) return new Date(guess).toISOString();
    guess += target - Date.parse(observed + ':00Z');
  }
  return null;
}

export function shiftDay(day: string, shift: number) {
  return new Date(Date.parse(day + 'T00:00:00Z') + shift * 86_400_000).toISOString().slice(0, 10);
}

function parseDate(raw: string | undefined, today: string) {
  if (!raw) return null;
  const value = raw.toLocaleLowerCase('es');
  if (value === 'hoy') return today;
  if (value === 'mañana' || value === 'pasado mañana') return shiftDay(today, value === 'mañana' ? 1 : 2);
  if (!value.includes('/')) return value;
  const [day, month, year = today.slice(0, 4)] = value.split('/');
  return `${year}-${pad(Number(month))}-${pad(Number(day))}`;
}

function timeFields(text: string, today: string, zone: string) {
  const day = text.match(dayPattern)?.[0];
  const date = parseDate(day, today);
  const clock = text.match(clockPattern);
  const hour = clock ? `${pad(Number(clock[1]))}:${clock[2] ?? '00'}` : null;
  const length = text.match(lengthPattern);
  const count = length ? ({ una: 1, un: 1, media: 0.5 }[length[1].toLowerCase()] ?? Number(length[1])) : 0;
  const minutes = length ? count * (length[2].toLowerCase().startsWith('h') ? 60 : 1) : null;
  const valid = (!date || localIso(date, '00:00', zone) !== null) &&
    (!hour || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hour)) &&
    (minutes === null || (Number.isInteger(minutes) && minutes >= 5 && minutes <= 720));
  return { date, hour, minutes, valid };
}

function titleFrom(raw: string) {
  const quoted = raw.match(/["“«]([^"”»]+)["”»]/u);
  if (quoted) return quoted[1].trim();
  const cut = [raw.search(dayPattern), raw.search(clockPattern), raw.search(lengthPattern)].filter((index) => index >= 0);
  return raw.slice(0, cut.length ? Math.min(...cut) : undefined)
    .replace(/\b(?:para|el|durante|al)\s*$/iu, '').replace(/[.!?;,]+$/, '').trim();
}

export function parseIntent(text: string, now: number, zone: string, previous?: WriteIntent): Intent | null {
  const prompt = text.trim().replace(/^¿/, '');
  const today = dayAt(now, zone);
  const fields = timeFields(prompt, today, zone);
  const { date, hour, minutes, valid } = fields;
  if (previous && /^(?:pasado mañana|mañana|hoy|\d|una?\s+hora|media\s+hora|a las?\s+)/iu.test(prompt) &&
      (date || hour || minutes)) {
    if (!valid) return { kind: 'clarify', question: 'Indicame una fecha, hora o duración válida.' };
    if (previous.kind === 'createEvent' || previous.kind === 'moveEvent') {
      return { ...previous, date: date ?? previous.date, hour: hour ?? previous.hour, minutes: minutes ?? previous.minutes };
    }
    if (previous.kind === 'moveTask' && date) return { ...previous, date };
  }

  if (/^(?:(?:cu[aá]l es|cu[aá]ndo es|mostr[aá]me|decime)\s+)?(?:(?:el|mi)\s+)?pr[oó]ximo evento\b/iu.test(prompt)) {
    return { kind: 'nextEvent' };
  }
  const mentionsCalendar = /\b(?:calendario|google calendar)\b/iu.test(prompt);
  if (mentionsCalendar && /^(?:tengo (?:algo|eventos?|alg[uú]n evento|un evento)|hay (?:algo|eventos?|alg[uú]n evento|un evento)|qu[eé] (?:tengo|hay)|mostr[aá]me (?:el |mi )?(?:calendario|google calendar))\b/iu.test(prompt)) {
    return valid ? { kind: 'calendarDay', date: date ?? today, hour: null, minutes: null }
      : { kind: 'clarify', question: 'Indicame una fecha válida para consultar Google Calendar.' };
  }
  if (/^(?:agenda\b|qu[eé] tengo\b|mostr[aá]me (?:la |mi )?agenda\b)/iu.test(prompt)) {
    return valid ? { kind: 'agenda', date: date ?? today, hour: null, minutes: null }
      : { kind: 'clarify', question: 'Indicame una fecha válida para consultar la agenda.' };
  }
  if (/^(?:disponibilidad\b|estoy libre\b|tengo (?:lugar|tiempo)\b)/iu.test(prompt)) {
    return valid ? { kind: 'availability', date: date ?? today, hour, minutes }
      : { kind: 'clarify', question: 'Indicame una fecha, hora y duración válidas.' };
  }

  const commands: readonly [RegExp, WriteIntent['kind']][] = [
    [/^(?:complet[aá]|marc[aá] como (?:hecha|completada))\s+(?:la\s+)?(?:tarea\s+)?/iu, 'completeTask'],
    [/^(?:mov[eé]|reprogram[aá]|cambi[aá])\s+(?:la\s+)?tarea\s+/iu, 'moveTask'],
    [/^(?:mov[eé]|reprogram[aá]|cambi[aá])\s+(?:el\s+)?(?:evento\s+)?/iu, 'moveEvent'],
    [/^(?:cre[aá]|agreg[aá]|anot[aá]|registr[aá])\s+(?:(?:una|la)\s+)?tarea\s+/iu, 'createTask'],
    [/^(?:agend[aá]|cre[aá]|registr[aá])\s+(?:(?:un|el)\s+)?(?:evento\s+)?/iu, 'createEvent'],
  ];
  const command = commands.find(([pattern]) => pattern.test(prompt));
  if (!command) return null;
  const [pattern, kind] = command;
  const rest = prompt.replace(pattern, '');
  const title = titleFrom(rest);
  const unquoted = rest.replace(/["“«][^"”»]+["”»]/u, '');
  const detail = timeFields(unquoted, today, zone);
  if (!title || title.length > 500) return { kind: 'clarify', question: 'Indicame el título del compromiso, de hasta 500 caracteres.' };
  if (!detail.valid) return { kind: 'clarify', question: 'Indicame una fecha, hora o duración válida.' };
  if (kind === 'completeTask') return { kind, title };
  if (kind === 'createTask' || kind === 'moveTask') return { kind, title, date: detail.date };
  return { kind, title, date: detail.date, hour: detail.hour, minutes: detail.minutes };
}

export function validateModelIntent(value: unknown, zone: string): Intent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const { kind } = input;
  const date = typeof input.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.date) && localIso(input.date, '00:00', zone)
    ? input.date : null;
  const hour = typeof input.hour === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.hour) ? input.hour : null;
  const minutes = typeof input.minutes === 'number' && Number.isInteger(input.minutes) && input.minutes >= 5 && input.minutes <= 720
    ? input.minutes : null;
  if ((input.date != null && !date) || (input.hour != null && !hour) || (input.minutes != null && !minutes)) return null;
  if (kind === 'agenda' || kind === 'availability') return date ? { kind, date, hour, minutes } : null;
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 500) return null;
  if (kind === 'createEvent' || kind === 'moveEvent') return { kind, title, date, hour, minutes };
  if (kind === 'createTask' || kind === 'moveTask') return { kind, title, date };
  if (kind === 'completeTask') return { kind, title };
  return null;
}
