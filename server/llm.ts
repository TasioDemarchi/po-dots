export interface Message {
  role: 'user' | 'assistant';
  content: string;
}

export interface Completion {
  text: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedTokens?: number;
}

export interface Adapter {
  model: string;
  complete(history: Message[]): Promise<Completion>;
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
    async complete(history) {
      const response = await request('https://api.nan.builders/v1/chat/completions', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model, reasoning_effort: 'none', max_completion_tokens: 512,
          messages: [
            { role: 'system', content: 'Sos po-dots. Respondé en español argentino. Todavía no tenés acceso a Google ni herramientas. Nunca confirmes que ejecutaste acciones externas.' },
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
      return {
        text: text.trim(),
        inputTokens: counter(body.usage?.prompt_tokens),
        outputTokens: counter(body.usage?.completion_tokens),
        cachedTokens: counter(body.usage?.prompt_tokens_details?.cached_tokens),
      };
    },
  };
}
