export interface Message {
  role: 'user' | 'assistant';
  content: string;
}

export interface Completion {
  text: string;
  proposal?: unknown;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}

export interface Adapter {
  model: string;
  complete(history: Message[], date?: string): Promise<Completion>;
}

interface NaNReply {
  choices?: { finish_reason?: unknown; message?: { content?: unknown } }[];
  usage?: {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    prompt_tokens_details?: { cached_tokens?: unknown };
  };
}

function counter(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function nanAdapter(key: string, request = fetch): Adapter {
  const model = 'deepseek-v4-flash';
  return {
    model,
    async complete(history, date) {
      const response = await request('https://api.nan.builders/v1/chat/completions', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model, reasoning_effort: 'none', max_completion_tokens: 512, response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: `Sos po-dots. Respondé en español argentino con un objeto JSON: {"answer":"texto", "action":null}. Nunca confirmes acciones externas ni digas que consultaste datos. Si el mensaje pide explícitamente una operación en Google, action puede contener kind (agenda, availability, createEvent, moveEvent, createTask, moveTask, completeTask), title, date (AAAA-MM-DD), hour (HH:mm) y minutes (entero). Hoy es ${date ?? 'desconocido'} en la zona del usuario. Usá null para datos que el usuario no indique. Un tercero mostrará la propuesta y pedirá confirmación.` },
            ...history,
          ],
        }),
      });
      if (!response.ok) throw new Error('NaN no respondió correctamente.');
      const body = await response.json() as NaNReply;
      const choice = body.choices?.[0];
      const text = choice?.message?.content;
      if (choice?.finish_reason !== 'stop' || typeof text !== 'string' || !text.trim() || text.length > 12_000) {
        throw new Error('NaN devolvió una respuesta vacía, incompleta o inválida.');
      }
      const parsed = JSON.parse(text) as { answer?: unknown; action?: unknown } | null;
      if (typeof parsed?.answer !== 'string' || !parsed.answer.trim()) throw new Error('NaN devolvió un JSON sin respuesta.');
      return {
        text: parsed.answer.trim(),
        ...(parsed.action == null ? {} : { proposal: parsed.action }),
        inputTokens: counter(body.usage?.prompt_tokens),
        outputTokens: counter(body.usage?.completion_tokens),
        cachedTokens: counter(body.usage?.prompt_tokens_details?.cached_tokens),
      };
    },
  };
}
