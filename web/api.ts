import type { History, Turn } from '../shared/chat.ts';
import type { CommitmentDecision } from '../shared/commitments.ts';
import type { MemorySettings } from '../shared/memory.ts';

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
  changed_memory: 'El recuerdo cambió. Volvé a cargar la memoria antes de borrarlo.',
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
export const signOut = () => request<void>('/session', 'DELETE');
export const send = (requestId: string, text: string) => request<Turn>('/chat', 'POST', { requestId, text });
export const retry = (id: number) => request<Turn>(`/chat/${id}/retry`, 'POST');
export const decideCommitment = (id: number, decision: CommitmentDecision) =>
  request<Turn>(`/chat/${id}/commitment`, 'POST', { decision });
export const connectGoogle = () => request<{ url: string }>('/google/connect', 'POST');
export const getMemory = () => request<MemorySettings>('/memory');
export const editMemory = (id: number, value: string) => request<void>(`/memory/${id}`, 'PATCH', { value });
export const deleteMemory = (id: number, updatedAt: number) => request<void>(`/memory/${id}`, 'DELETE', { updatedAt });
export const revokeRule = (id: number) => request<void>(`/rules/${id}`, 'DELETE');
export const decideMemory = (id: number, confirm: boolean) => request<Turn>(`/chat/${id}/memory`, 'POST', { confirm });
