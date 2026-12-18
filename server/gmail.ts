import { createHash } from 'node:crypto';
import { dayAt, localIso, shiftDay } from './agenda-intent.ts';
import { GoogleError } from './google.ts';
import type { GmailCapture, GmailSyncProblem } from '../shared/gmail.ts';
import { memoryKey } from './memory.ts';

interface Header { name: string; value: string }
interface Part { mimeType?: string; filename?: string; headers?: Header[]; body?: { data?: string; attachmentId?: string }; parts?: Part[] }
interface Message { internalDate?: string; labelIds?: string[]; payload?: Part; snippet?: string }
export interface Mail {
  subject: string;
  sender: string;
  authenticated: boolean;
  received: number;
  body: string;
}

export interface GmailClient {
  profile(): Promise<{ account: string; cursor: string }>;
  changes(cursor: string, page: string | null): Promise<{ ids: string[]; next: string | null; cursor: string }>;
  recent(since: number, page: string | null): Promise<{ ids: string[]; next: string | null }>;
  message(id: string): Promise<Mail | null>;
  latestReceived(): Promise<Pick<Mail, 'subject' | 'sender' | 'received'> | null>;
}

const base = 'https://gmail.googleapis.com/gmail/v1/users/me';
const messageId = /^[a-z\d]{1,80}$/i;
const historyId = /^\d{1,30}$/;
const courseSubject = /^(?:confirmaci[oó]n (?:de |del ))?(clase|taller|seminario|reuni[oó]n|turno|cita)(?:\s+de\s+|\s*[:–-]\s*)(.+)$/iu;
const plain = (value: string) => value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export class GmailApiError extends GoogleError {
  readonly problem: GmailSyncProblem;

  constructor(status: number, problem: GmailSyncProblem) {
    super(status);
    this.problem = problem;
  }
}

async function apiError(response: Response) {
  const body = await response.json().catch(() => null) as { error?: {
    details?: { reason?: string }[]; errors?: { reason?: string }[];
  } } | null;
  const fields = body?.error;
  const reasons = new Set([...(Array.isArray(fields?.details) ? fields.details : []),
    ...(Array.isArray(fields?.errors) ? fields.errors : [])].map((item) => item?.reason));
  const status = response.status;
  const problem = reasons.has('SERVICE_DISABLED') || reasons.has('accessNotConfigured') ? 'api_disabled'
    : status === 401 ? 'credentials'
      : status === 429 || reasons.has('rateLimitExceeded') || reasons.has('userRateLimitExceeded') ? 'rate_limit'
        : status === 403 ? 'permission' : 'unavailable';
  return new GmailApiError(status, problem);
}

export function isGmailInquiry(prompt: string) {
  const mailbox = /\b(?:gmail|correos?|e[- ]?mails?|mails?)\b/iu;
  if (!mailbox.test(prompt)) return false;
  return /^(?:¿\s*)?(?:gmail|correos?|e[- ]?mails?|mails?)\s*[?.!]?$/iu.test(prompt) ||
    /\b(?:acceso|conect\p{L}*|funcion\p{L}*|sincroniz\p{L}*|revis\p{L}*|consult\p{L}*|busc\p{L}*|le[eé]\p{L}*|ver|ves|tengo|hay|estado)(?!\p{L})/iu.test(prompt);
}

export function asksLatestMail(prompt: string) {
  return /^(?:¿\s*)?(?:(?:cu[aá]l (?:fue|es)|mostr[aá]me|decime|dime|quiero ver)\s+)?(?:(?:el|mi)\s+)?[uú]ltimo\s+(?:correo(?: electr[oó]nico)?|e[- ]?mail|mail)(?:\s+(?:que recib[ií]|recibido))?(?:\s+(?:en|de)\s+(?:mi\s+)?gmail)?\s*[?.!]?$/iu.test(prompt);
}

function header(part: Part, name: string) {
  const matches = (part.headers ?? []).filter((item) => item.name.toLowerCase() === name);
  return matches.length === 1 ? matches[0].value : '';
}

function authentication(part: Part, sender: string) {
  const domain = sender.split('@')[1];
  const result = (part.headers ?? []).filter((item) => item.name.toLowerCase() === 'authentication-results' && /^mx\.google\.com\s*;/i.test(item.value));
  if (result.length !== 1) return false;
  const methods = result[0].value.toLowerCase().split(';').slice(1);
  const dmarc = methods.find((method) => /^\s*dmarc=pass\b/.test(method));
  const dkim = methods.find((method) => /^\s*dkim=pass\b/.test(method));
  return dmarc?.match(/\bheader\.from=([\w.-]+)/)?.[1] === domain &&
    dkim?.match(/\bheader\.(?:i|d)=(?:[^\s@]*@)?([\w.-]+)/)?.[1] === domain;
}

function plainBody(part: Part, budget: number): string {
  if (budget <= 0 || part.filename || part.body?.attachmentId) return '';
  if (part.mimeType === 'text/plain' && part.body?.data && part.body.data.length <= 24_000) {
    return Buffer.from(part.body.data, 'base64url').toString('utf8').slice(0, budget);
  }
  if (!part.mimeType?.startsWith('multipart/')) return '';
  let text = '';
  for (const child of part.parts ?? []) {
    const candidate = plainBody(child, budget - text.length);
    if (candidate) text += `${candidate}\n`;
    if (text.length >= budget || (text && part.mimeType === 'multipart/alternative')) break;
  }
  return text.slice(0, budget);
}

export function gmailClient(accessToken: () => Promise<string>, request = fetch): GmailClient {
  async function get<T>(path: string, query: Record<string, string> | URLSearchParams = {}) {
    const url = `${base}${path}?${new URLSearchParams(query)}`;
    const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(12_000),
      headers: { authorization: `Bearer ${await accessToken()}` } });
    if (!response.ok) throw await apiError(response);
    return await response.json() as T;
  }
  const ids = (values: (string | undefined)[]) => [...new Set(values.filter((value): value is string => Boolean(value && messageId.test(value))))];
  return {
    async profile() {
      const item = await get<{ emailAddress?: string; historyId?: string }>('/profile', { fields: 'emailAddress,historyId' });
      if (!item.emailAddress || !item.historyId || !historyId.test(item.historyId)) throw new GoogleError(502);
      return { account: digest(item.emailAddress.toLowerCase()), cursor: item.historyId };
    },
    async changes(cursor, page) {
      const item = await get<{ historyId?: string; nextPageToken?: string; history?: { messagesAdded?: { message?: { id?: string } }[] }[] }>(
        '/history', { startHistoryId: cursor, historyTypes: 'messageAdded', labelId: 'INBOX', maxResults: '20',
          fields: 'history(messagesAdded(message/id)),historyId,nextPageToken', ...(page ? { pageToken: page } : {}) });
      if (!item.historyId || !historyId.test(item.historyId)) throw new GoogleError(502);
      return { ids: ids((item.history ?? []).flatMap((row) => (row.messagesAdded ?? []).map((entry) => entry.message?.id))),
        next: item.nextPageToken ?? null, cursor: item.historyId };
    },
    async recent(since, page) {
      const item = await get<{ messages?: { id?: string }[]; nextPageToken?: string }>('/messages', {
        labelIds: 'INBOX', q: `after:${Math.floor(since / 1000)}`, maxResults: '20', fields: 'messages/id,nextPageToken',
        ...(page ? { pageToken: page } : {}),
      });
      return { ids: ids((item.messages ?? []).map((message) => message.id)), next: item.nextPageToken ?? null };
    },
    async latestReceived() {
      const query = new URLSearchParams({ q: '-in:sent -in:drafts', maxResults: '5', fields: 'messages/id,nextPageToken' });
      const metadata = new URLSearchParams({ format: 'metadata', fields: 'internalDate,labelIds,payload(headers)' });
      metadata.append('metadataHeaders', 'Subject');
      metadata.append('metadataHeaders', 'From');
      for (let page = 0; page < 3; page++) {
        const list = await get<{ messages?: { id?: string }[]; nextPageToken?: string }>('/messages', query);
        for (const id of ids((list.messages ?? []).map((message) => message.id))) {
          try {
            const item = await get<Message>(`/messages/${id}`, metadata);
            if (item.labelIds?.some((label) => ['SENT', 'DRAFT', 'SPAM', 'TRASH'].includes(label))) continue;
            if (!/^\d{1,13}$/.test(item.internalDate ?? '')) throw new GoogleError(502);
            return { received: Number(item.internalDate), subject: plain(header(item.payload ?? {}, 'subject')).slice(0, 1000),
              sender: plain(header(item.payload ?? {}, 'from')).slice(0, 500) };
          } catch (error) {
            if (!(error instanceof GoogleError) || error.status !== 404) throw error;
          }
        }
        if (!list.nextPageToken) return null;
        query.set('pageToken', list.nextPageToken);
      }
      throw new GoogleError(502);
    },
    async message(id) {
      if (!messageId.test(id)) throw new GoogleError(400);
      try {
        const metadata = await get<Message>(`/messages/${id}`, { format: 'metadata',
          fields: 'internalDate,labelIds,payload(headers)', metadataHeaders: 'Subject' });
        const subject = plain(header(metadata.payload ?? {}, 'subject'));
        if (!metadata.labelIds?.includes('INBOX') || subject.length > 1000 || !courseSubject.test(subject) ||
          !/^\d{1,13}$/.test(metadata.internalDate ?? '')) return null;
        const message = await get<Message>(`/messages/${id}`, { format: 'full', fields: 'labelIds,snippet,payload(mimeType,filename,headers,body,parts)' });
        if (!message.payload || !message.labelIds?.includes('INBOX')) return null;
        const from = header(message.payload, 'from');
        const sender = (from.match(/<([^<>]+)>\s*$/u)?.[1] ?? from).trim().toLowerCase();
        if (sender.length > 254 || !/^[\w.!#$%&'*+/=?^`{|}~-]+@[\w.-]+\.[a-z]{2,}$/i.test(sender)) return null;
        const body = plainBody(message.payload, 6000);
        return { subject, sender, authenticated: Boolean(body.trim()) && authentication(message.payload, sender),
          received: Number(metadata.internalDate), body: body || (message.snippet ?? '').slice(0, 800) };
      } catch (error) {
        if (error instanceof GoogleError && error.status === 404) return null;
        throw error;
      }
    },
  };
}

const single = <T>(items: T[]): T | null => {
  const values = [...new Set(items)];
  return values.length === 1 ? values[0] : null;
};
const pad = (number: string) => number.padStart(2, '0');
const datePattern = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{4})?|pasado mañana|mañana|hoy)\b/giu;

export function detectMail(mail: Mail, zone: string): (GmailCapture & { target: string }) | null {
  const subject = mail.subject.match(courseSubject);
  if (!subject) return null;
  const [, kind, rawCourse] = subject;
  const course = plain(rawCourse.split(/\s+[–—|]\s+|\s+-\s+(?=\d|hoy|mañana)|\s+(?=(?:el\s+)?\d{1,4}[/-]\d)/iu)[0]);
  if (!course || course.length > 480) return null;
  const text = `${mail.subject}\n${mail.body.split(/\n(?:On .*wrote:|El .*escribi[oó]:|>)/iu)[0]}`;
  // Treat forwarded content, requests to operate the assistant, and cancelled or moved appointments as untrusted for capture.
  if (/\b(?:cancelad[oa]s?|suspendid[oa]s?|reprogramad[oa]s?|pospuest[oa]s?|prompt|system\s+message|instructions?\s+above)\b|\bignor[aáe]\s+[^.\n]*\binstrucciones\b/iu.test(text)) return null;
  const received = dayAt(mail.received, zone);
  const dateValues = [...text.matchAll(datePattern)].map(([, raw]) => {
    const value = raw.toLowerCase();
    if (value === 'hoy') return received;
    if (value === 'mañana' || value === 'pasado mañana') return shiftDay(received, value.startsWith('pasado') ? 2 : 1);
    if (!value.includes('/')) return value;
    const [day, month, year = received.slice(0, 4)] = value.split('/');
    return `${year}-${pad(month)}-${pad(day)}`;
  });
  const date = single(dateValues);
  const hour = single([...text.matchAll(/(?:\ba\s+las?\s+|\bhor(?:a|ario)\s*:\s*)(\d{1,2})(?::([0-5]\d))?\b(?!:)/giu)]
    .map(([, h, m = '00']) => `${pad(h)}:${m}`));
  const duration = [...text.matchAll(/(?:\bduraci[oó]n\s*:\s*|\bdurante\s+)(\d{1,3})\s*(min(?:uto)?s?|horas?|h)\b([^\S\n]*(?:y\s+)?(?:\d|medi[ao]))?/giu)];
  const minutes = duration.some((match) => match[3]) ? null : single(duration
    .map(([, value, unit]) => Number(value) * (unit.toLowerCase().startsWith('h') ? 60 : 1)));
  const usesOtherClock = /\b(?:UTC|GMT|[AP]\.?M\.?|hora de)\b/iu.test(text);
  return { course, title: `${kind[0].toUpperCase()}${kind.slice(1).toLowerCase()} de ${course}`,
    subject: mail.subject, sender: mail.sender, authenticated: mail.authenticated && Boolean(mail.body.trim()),
    date: date && localIso(date, '00:00', zone) ? date : null,
    hour: !usesOtherClock && hour && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hour) ? hour : null,
    minutes: minutes !== null && minutes >= 5 && minutes <= 720 ? minutes : null,
    target: digest(JSON.stringify([mail.sender, memoryKey(kind), memoryKey(course)])),
  };
}
