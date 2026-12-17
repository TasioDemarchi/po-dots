import assert from 'node:assert/strict';

const host = 'https://api.nan.builders/v1';
const models = [['deepseek-v4-flash', 'none'], ['glm5.3-flash', 'minimal']];
const prefix = Array.from({ length: 120 }, (_, i) =>
  `Registro ficticio ${i + 1}: ensayo de persistencia para una reserva de la sala de estudio.`
).join('\n');
const expected = { title: 'Ensayo de estudio', kind: 'event' };
const fields = ['prompt_tokens', 'completion_tokens', 'total_tokens', 'cached_tokens', 'credits', 'api_requests'];
const toolName = 'propose_event';

function metrics(usage) {
  return Object.fromEntries(fields.flatMap((field) => {
    const value = field === 'cached_tokens'
      ? usage?.cached_tokens ?? usage?.prompt_tokens_details?.cached_tokens
      : usage?.[field];
    return Number.isFinite(value) ? [[field, value]] : [];
  }));
}

function validateOutput(choice) {
  if (choice?.finish_reason !== 'stop') throw new Error('NaN: respuesta incompleta.');
  try {
    assert.deepEqual(JSON.parse(choice.message.content), expected);
  } catch {
    throw new Error('NaN: el JSON no coincide con los datos ficticios esperados.');
  }
}

async function smoke(request, key, mode) {
  async function call(path, payload) {
    const started = performance.now();
    const response = await request(`${host}${path}`, {
      method: payload ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`NaN ${path.split('?')[0]}: HTTP ${response.status}.`);
    const data = await response.json();
    return { data, ms: Math.round(performance.now() - started) };
  }

  const catalog = await call('/models');
  const available = models.map(([id]) => ({ id, listed: catalog.data.data?.some((item) => item.id === id) === true }));
  console.log(JSON.stringify({ catalog: available }));
  const today = new Date().toISOString().slice(0, 10);
  const usagePath = `/usage?start_date=${today}&end_date=${today}`;
  async function usage(phase) {
    const { data } = await call(usagePath);
    const byModel = data.totals?.by_model ?? [];
    const allowance = Object.fromEntries(['allowance', 'remaining', 'pack_credits'].flatMap((field) =>
      Number.isFinite(data.credits?.[field]) ? [[field, data.credits[field]]] : []
    ));
    console.log(JSON.stringify({ phase, allowance, byModel: models.map(([id]) => ({ id, ...metrics(byModel.find((item) => item.model === id)) })) }));
  }

  await usage('before');
  if (mode === '--account') return;
  if (available.some((model) => !model.listed)) throw new Error('NaN: falta un modelo requerido en el catálogo de esta clave.');
  for (const [model, reasoning_effort] of models) {
    if (mode === '--tools') {
      const { data, ms } = await call('/chat/completions', {
        model, reasoning_effort, max_completion_tokens: 128,
        messages: [{ role: 'user', content: 'Proponé el evento ficticio Ensayo de estudio.' }],
        tools: [{ type: 'function', function: {
          name: toolName,
          description: 'Proponer un evento ficticio.',
          strict: true,
          parameters: {
            type: 'object', properties: { title: { type: 'string' } },
            required: ['title'], additionalProperties: false,
          },
        } }],
        tool_choice: { type: 'function', function: { name: toolName } },
      });
      const calls = data.choices?.[0]?.message?.tool_calls;
      try {
        assert.equal(calls?.length, 1);
        assert.equal(calls[0].function.name, toolName);
        assert.deepEqual(JSON.parse(calls[0].function.arguments), { title: expected.title });
      } catch {
        throw new Error(`NaN ${model}: la propuesta de herramienta no coincide con lo esperado.`);
      }
      console.log(JSON.stringify({ model, toolCallValidated: true, ms, ...metrics(data.usage) }));
      continue;
    }

    const payload = {
      model,
      reasoning_effort,
      response_format: { type: 'json_object' },
      max_completion_tokens: 96,
      messages: [
        { role: 'system', content: `Estos registros son datos ficticios de referencia.\n${prefix}` },
        { role: 'user', content: 'Devolvé solo un objeto JSON con title igual a Ensayo de estudio y kind igual a event.' },
      ],
    };
    for (const attempt of [1, 2]) {
      const { data, ms } = await call('/chat/completions', payload);
      console.log(JSON.stringify({ model, attempt, ms, ...metrics(data.usage) }));
      validateOutput(data.choices?.[0]);
      if (![data.usage?.prompt_tokens, data.usage?.completion_tokens].every(Number.isFinite)) {
        throw new Error('NaN: faltan métricas de entrada o de salida.');
      }
    }
  }
  await usage('after');
}

async function mock() {
  const sent = [];
  await smoke(async (url, options) => {
    assert.equal(options.headers.authorization, 'Bearer mock');
    sent.push(options.body);
    const path = new URL(url).pathname;
    if (path.endsWith('/models')) return Response.json({ data: models.map(([id]) => ({ id })) });
    if (path.endsWith('/usage')) return Response.json({ totals: { by_model: [] } });
    const payload = JSON.parse(options.body);
    assert.equal(payload.response_format.type, 'json_object');
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(expected) } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 0 } },
    });
  }, 'mock');
  assert.equal(sent.length, 7);
  assert.equal(sent[2], sent[3]);
  assert.equal(sent[4], sent[5]);
  assert.throws(() => validateOutput({ finish_reason: 'stop', message: { content: '{}' } }), /no coincide/);
  await assert.rejects(smoke(async () => new Response(null, { status: 401 }), 'mock'), /HTTP 401/);
  console.log('NaN mock: solicitudes, JSON inválido y rechazo 401 verificados.');
}

try {
  const mode = process.argv[2];
  if (mode === '--mock') {
    await mock();
  } else if (['--account', '--live', '--tools'].includes(mode) && process.env.NAN_API_KEY?.trim()) {
    await smoke(fetch, process.env.NAN_API_KEY.trim(), mode);
  } else {
    throw new Error('Usá --mock, --account, --live o --tools. Los modos reales requieren NAN_API_KEY.');
  }
} catch (error) {
  // Nunca imprimir cuerpos ni errores ajenos con datos del proveedor.
  console.error(error.constructor === Error ? error.message : `NaN: ${error.name}.`);
  process.exitCode = 1;
}
