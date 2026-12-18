import type { History, Turn } from '../shared/chat.ts';
import type { CommitmentDecision } from '../shared/commitments.ts';
import type { MemorySettings } from '../shared/memory.ts';
import type { ReminderInbox, ReminderSettings } from '../shared/reminders.ts';
import type { GmailDetails, GmailSettings } from '../shared/gmail.ts';

export type ChatPage = History & { mode: 'mock' | 'live' | 'disabled'; zone: string;
  google: { configured: boolean; connected: boolean } };

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

const messages: Record<string, string> = {
  invalid_key: 'La clave no coincide.',
  login_limit: 'Hubo demasiados intentos. Probá de nuevo más tarde.',
  session: 'Tu sesión terminó. Volvé a ingresar.',
  busy: 'Hay otro mensaje en curso. Probá cuando termine.',
  disabled: 'El proveedor de respuestas está desconectado.',
  limit: 'Se alcanzó el límite de solicitudes de las últimas 24 horas.',
  provider: 'El proveedor no respondió correctamente.',
  interrupted: 'Se interrumpió la solicitud antes de guardar la respuesta.',
  google_unconfigured: 'El cliente de Google OAuth todavía no está configurado.',
  gmail_unconfigured: 'Configurá el cliente OAuth para conectar Gmail.',
  gmail_disconnected: 'Conectá Gmail para buscar correos nuevos.',
  gmail_rule_unavailable: 'Solo podés autorizar el agendado desde un evento confirmado de un remitente autenticado.',
  changed_memory: 'El recuerdo cambió. Volvé a cargar la memoria antes de borrarlo.',
  push_unavailable: 'El servicio de notificaciones de este navegador no está disponible.',
  push_limit: 'Se alcanzó el límite de ocho dispositivos para notificaciones.',
};

export function errorText(error: unknown) {
  if (error instanceof ApiError) return messages[error.code] ?? 'Hubo un problema con la solicitud. Probá de nuevo.';
  return 'No se pudo conectar. Revisá tu conexión y volvé a intentar.';
}

export function turnError(error: string | null) {
  return (error && messages[error]) || 'No se pudo obtener una respuesta.';
}

async function request<T>(path: string, method = 'GET', payload?: object): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    cache: 'no-store',
    headers: payload ? { 'content-type': 'application/json' } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(response.status, body?.error ?? '');
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const getHistory = (before?: number) => request<ChatPage>(before ? `/chat?before=${before}` : '/chat');
export const signIn = (accessKey: string) => request<void>('/session', 'POST', { accessKey });
export const signOut = (endpoint?: string) => request<void>('/session', 'DELETE', endpoint ? { endpoint } : undefined);
export const send = (requestId: string, text: string) => request<Turn>('/chat', 'POST', { requestId, text });
export const retry = (id: number) => request<Turn>(`/chat/${id}/retry`, 'POST');
export const decideCommitment = (id: number, decision: CommitmentDecision) =>
  request<Turn>(`/chat/${id}/commitment`, 'POST', { decision });
export const connectGoogle = () => request<{ url: string }>('/google/connect', 'POST');
export const connectGmail = () => request<{ url: string }>('/gmail/connect', 'POST');
export const getGmail = () => request<GmailSettings>('/gmail');
export const syncGmail = () => request<{ started: boolean }>('/gmail/sync', 'POST');
export const disconnectGmail = () => request<void>('/gmail', 'DELETE');
export const prepareGmail = (id: number, details: GmailDetails) => request<Turn>(`/chat/${id}/gmail`, 'POST', details);
export const dismissGmail = (id: number) => request<Turn>(`/chat/${id}/gmail`, 'DELETE');
export const allowGmailRule = (id: number) => request<{ id: number }>(`/chat/${id}/gmail-rule`, 'POST');
export const revokeGmailRule = (id: number) => request<void>(`/gmail/rules/${id}`, 'DELETE');
export const getMemory = () => request<MemorySettings>('/memory');
export const editMemory = (id: number, value: string) => request<void>(`/memory/${id}`, 'PATCH', { value });
export const deleteMemory = (id: number, updatedAt: number) => request<void>(`/memory/${id}`, 'DELETE', { updatedAt });
export const revokeRule = (id: number) => request<void>(`/rules/${id}`, 'DELETE');
export const decideMemory = (id: number, confirm: boolean) => request<Turn>(`/chat/${id}/memory`, 'POST', { confirm });
export const getReminders = () => request<ReminderSettings & { publicKey: string | null }>('/reminders');
export const getReminderInbox = (summary: boolean) => request<ReminderInbox>(`/reminders/inbox${summary ? '?summary=true' : ''}`);
export const markRemindersSeen = (ids: number[]) => request<void>('/reminders/inbox/seen', 'POST', { ids });
export const deviceStatus = (endpoint: string) => request<{ active: boolean }>('/reminders/device/status', 'POST', { endpoint });
export const addDevice = (endpoint: string) => request<void>('/reminders/device', 'POST', { endpoint });
export const removeDevice = (endpoint: string) => request<void>('/reminders/device', 'DELETE', { endpoint });
