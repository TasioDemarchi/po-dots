# po-dots — Handoff de desarrollo

## R2 · Calendar, Tasks y memoria

Estado al 17/12/2026. T2, T3 y T4 implementadas y probadas. Entrega de R2 a Antigravity y aprobación pendientes. Rango `2a9e3aa..HEAD` al cierre de T4. T2 está en `2ccb1e5`, T3 en `c962ddd` y el commit de T4 contiene este registro. Para fijar la base anterior se registraron los cambios ya probados de T0 y T1 en `33a6afa` y `2a9e3aa`, respectivamente.

- T2 conecta Calendar y Tasks con OAuth web, PKCE, sesión vigente y token de renovación cifrado. El chat consulta agenda y disponibilidad, propone y confirma eventos, reprogramaciones y tareas en el calendario principal y la lista predeterminada. Los cambios requieren confirmación. La comprobación de conflictos se repite antes de escribir. Si se pierde una respuesta de escritura, el reintento verifica lo que devolvió Google por ID o marcador, sin volver a enviar la escritura. Títulos ambiguos y eventos recurrentes requieren aclaración. [OAuth web](https://developers.google.com/identity/protocols/oauth2/web-server), [ID de eventos](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert).
- T3 guarda, consulta, corrige y elimina recuerdos desde el chat y Ajustes. Una regla confirmada completa la duración predeterminada de un evento por título exacto y se puede revocar. Las escrituras en Google siguen requiriendo confirmación, incluso si la regla aporta la duración. El historial original se conserva al eliminar un recuerdo.
- Verificaciones ejecutadas en T2 y T3. Pasaron `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` y `git diff --check`. T2 terminó con 9 pruebas aprobadas, T3 con 11. Chromium en Linux a 320 px verificó títulos largos completos, propuesta, procesamiento, confirmación y conflicto con Google simulado. También se verificaron confirmación de regla, corrección de recuerdo y revocación desde Ajustes. Las pruebas de API cubrieron fechas relativas, duración ambigua, reintento tras rechazo, respuesta perdida sin duplicación, persistencia de reglas tras reinicio y revocación. Fuera de esta sesión de chat quedan Gmail, scheduler y notificaciones.
- T4 se inició con `npm start` en `http://localhost:8765`. La página pública respondió HTTP 200 y el chat sin sesión devolvió HTTP 401. El usuario conectó OAuth, creó una tarea por chat y confirmó que la veía en Google Tasks en el celular. La agenda devolvió una lista vacía para el 18/12/2026.
- Diagnóstico de solo lectura con el adaptador compilado y el cliente OAuth conectado. La tarea de prueba aparecía sin los filtros de fecha de Google Tasks y quedaba excluida con `dueMax=2026-12-18T23:59:59Z`, incluso si `dueMin` se adelantaba un segundo. Cambiar solo `dueMax` a `2026-12-19T00:00:00Z` devolvió la tarea del 18/12. Se corrigió el límite superior para usar el comienzo del día siguiente y se conservó el filtro local por fecha exacta. [Filtros de Google Tasks](https://developers.google.com/workspace/tasks/reference/rest/v1/tasks/list).
- Después de compilar se reinició el proceso de `npm start`. La misma autorización OAuth siguió operativa y la confirmación original de creación siguió en el hilo. La pregunta `¿Qué tengo mañana?` devolvió exactamente una coincidencia de la tarea de prueba para el 18/12 en la agenda real. Se comprobó que la respuesta nueva quedó registrada. No se creó otra tarea en Google. La persistencia de reglas se verificó al cerrar y reabrir una base SQLite de prueba, conservando la sesión y la regla confirmada. Pasaron `npm test` (12 casos), `npm run typecheck`, `npm run lint`, `npm run build` y `git diff --check`. La prueba nueva cubre un cambio de año y la exclusión de una tarea del día adyacente.
- Tiempo y cupo. De 13:01 a 13:17 durante T2, T3 y la preparación de T4. El medidor pasó de 12% a 14% y alcanzó 15% durante el diagnóstico. El usuario autorizó reanudar para completar T4 ese mismo día. Corrección y comprobaciones finales entre las 13:22 y las 13:24. El medidor mostró 15% antes de reanudar y en el control final. La base del proyecto es 8% y el límite habitual de esta ventana es 15%. El reinicio indicado es el 22/12/2026 a las 17:27, hora de Buenos Aires.

### Prueba manual de la aplicación local

1. Si el proceso está detenido, ejecutar `npm run build` y `npm start`. La configuración local ya apunta a `http://localhost:8765`.
2. Abrir la app con `PO_DOTS_ACCESS_KEY` del archivo local `.env`. En Ajustes, presionar **Conectar Google** y autorizar Calendar y Tasks con la cuenta de prueba. El encabezado debe indicar que ambos están conectados.
3. Consultar `¿Qué tengo el 18/12/2026?` para ver en la agenda la tarea de prueba existente. Evitar crear otra tarea para repetir esta comprobación.
4. Enviar `Preferí 45 minutos para "Ensayo po-dots"` y confirmar. Enviar `Agendá "Ensayo po-dots" mañana a las 15` y comprobar que muestra la duración de 45 minutos. Se puede ignorar la propuesta sin crear un evento. La regla aparece en Ajustes y se puede revocar desde allí.

## R1 · viabilidad y base PWA

Bloque T0–T1 implementado y probado. Entrega a Antigravity y aprobación pendientes. Base Git `1f3f4c9` y head `2a9e3aa`. T0 está documentada debajo.

### T1 · alcance y decisiones

- `server/main.ts`, `server/app.ts` y `server/store.ts` implementan el servicio local, las rutas privadas, la sesión de un solo usuario y el hilo en SQLite. La clave se compara en tiempo constante. Las mutaciones requieren el origen configurado. La sesión usa una cookie HttpOnly y SameSite Strict, Secure con HTTPS, y se revoca al cerrar sesión. El servidor rechaza una interfaz HTTP fuera de loopback.
- SQLite guarda el texto original, el resultado y el estado del turno. La clave del envío evita duplicados después de un fallo de transporte. Un reintento actualiza el turno existente. Al reiniciar una instancia, una solicitud inconclusa queda disponible para reintento. La aplicación se ejecuta con un solo proceso backend por base.
- `server/llm.ts` implementa el adaptador HTTP de NaN con límite de tiempo, salida acotada y validación de respuesta. En T1 se envían hasta cuatro intercambios anteriores recortados y la consulta actual. Las métricas disponibles se guardan en SQLite. NaN se activa explícitamente con clave y límite de solicitudes por modelo en una ventana móvil de 24 horas. Los intentos fallidos cuentan. El límite por solicitudes complementa el presupuesto de tokens que se evaluará en T7. El modo simulado solo se habilita en desarrollo y, por defecto, usa una base distinta.
- `web/` y `public/` contienen el chat React, los estilos de DESIGN, la fuente Inter local, los iconos y el manifiesto PWA. La interfaz abre en los mensajes recientes y pagina hacia atrás. El compositor queda fuera del scroll, respeta los saltos de línea y conserva el borrador ante un fallo de transporte. El service worker guarda solo recursos públicos para la pantalla sin conexión. El acceso a reconexión y al service worker se concentra en `web/platform.ts`.
- Lockfile con TypeScript 5.9.3, React 19.3.1, Vite 8.4.4, Fastify 5.12.10, @fastify/static 11.0.0 e Inter 5.3.2. Se verificó con Node 26.13.1 y npm 11.20.0. La configuración exige Node 24.12 o posterior. El mínimo declarado quedó sin probar en esta sesión.

### T1 · uso local

Crear `.env` a partir de `.env.example` con permisos de propietario y una clave aleatoria de al menos 32 caracteres para `PO_DOTS_ACCESS_KEY`. Por ejemplo, se puede generar localmente con `openssl rand -hex 32`. `npm run dev` abre la app en `http://localhost:5173`. Para hacer una prueba ficticia, configurar `PO_DOTS_LLM=mock` en desarrollo. `npm run build` y `npm start` ejecutan el frontend y la API compilados desde `http://localhost:3000`. La base se inicializa al arrancar y `npm run db:migrate` aplica el esquema por separado.

Para usar NaN se requieren `PO_DOTS_LLM=nan`, `NAN_API_KEY` y `PO_DOTS_LLM_DAILY_LIMIT` positivo. Los servicios de Google aparecen desconectados hasta que se implementen sus integraciones. En esta tarea se usaron mocks y datos ficticios, con la prueba autenticada de NaN y Google registrada en T0.

### T1 · verificación ejecutada el 17/12/2026

| Comprobación | Resultado |
| --- | --- |
| `npm ci --no-audit --no-fund` | 181 paquetes instalados desde el lockfile. |
| `npm run typecheck`, `npm run lint`, `npm run build` | Pasaron. El build generó la PWA con la fuente local y compiló el servidor. |
| `npm test` | 5 casos aprobados. API privada y origen, revocación de sesión, persistencia y paginación, recuperación, reintento y límite, exclusión de solicitudes en curso y validación de respuesta de NaN. |
| `npm run db:migrate` con una ruta temporal | Esquema SQLite listo. |
| `npm audit --json` | Cero avisos para el lockfile final. La primera selección incluía alertas en `@fastify/static` y sus dependencias. Se fijó la versión 11.0.0 y se repitió la consulta. |
| `node /tmp/po-dots-t1-browser/check.mjs` | Pasó en Chromium 159.0.8154.58 sobre Linux 7.3.6-17-omarchy. El script temporal usó Playwright Core, el servidor en modo desarrollo y el build servido por Fastify. |
| Contraste calculado según WCAG y `git diff --check` | Primario sobre fondo 11,26:1, sobre tarjeta 9,75:1, texto secundario sobre tarjeta 5,09:1, error sobre fondo 9,63:1 y foco sobre tarjeta 7,69:1. El diff pasó. |

En Chromium se comprobó el inicio de sesión, el scroll independiente, la carga del historial sin salto, la entrada multilínea, el envío, la conservación del borrador con la red interrumpida y el aviso de mensajes nuevos mientras se leía material anterior. Se verificaron foco por teclado, cierre de Ajustes con Escape, escala de página 2× y anchos de 320, 390, 768 y 1440 px. Entre dos procesos se verificó persistencia. El build mantuvo el error de proveedor desconectado después de recargar y mostró una página sin conexión mediante el service worker. Las primeras pruebas detectaron un reinicio del entorno de desarrollo por el archivo temporal de Vite y una pérdida del anclaje al cambiar el ancho. Se usó el cargador nativo de Vite y se repitió con el anclaje corregido.

Las pruebas web se limitaron a Chromium de escritorio en Linux, con anchos y zoom emulados. Quedan pendientes instalación en sistemas reales, teclado virtual, notificaciones con la app cerrada, despliegue y funcionamiento permanente. El adaptador integrado de T1 se probó con credenciales y respuestas ficticias. Se mantuvo deshabilitado para el servidor compilado de la prueba. T1 no hizo llamadas a NaN.

Tiempo en Buenos Aires de 12:37 a 12:51, aproximadamente 14 minutos. El medidor de cuenta marcó 9% antes de T1 y 12% al cierre. La línea base del proyecto sigue en 8%. Quedaron 3 puntos porcentuales de margen hasta el tope de 15% de la ventana. La medición es compartida a nivel de cuenta.

## T0 · viabilidad técnica

T0 implementada y probada el 17/12/2026. Se completó la prueba mínima y se documentaron las limitaciones. Los criterios y límites están en `TASKS.md` (T0), `SPEC.md` (RNF de contexto y consumo y límites) y `AGENTS.md` (convenciones y control de cupo).

Base Git `1f3f4c933abf3885a8360f3954d07960c2e1748e` (`master`, árbol inicialmente limpio). Al cerrar T0, el diff incluía este registro, el estado de T0 en `TASKS.md` y los tres scripts de prueba bajo `t0/`. Los scripts son pruebas de viabilidad aisladas y usan Node sin dependencias nuevas.

### Resultados ejecutados

| Comprobación | Resultado |
| --- | --- |
| `node --version`, `npm --version`, `python3 --version`, consulta `sqlite_version()` | Node 26.13.1, npm 11.20.0, Python 3.14.10 y SQLite 3.54.1 en el host. |
| `curl` a `https://api.nan.builders/v1/models` sin credenciales | HTTP 401. El endpoint respondió y exige autenticación. |
| `curl` a `https://accounts.google.com/.well-known/openid-configuration` | Respuesta válida con `accounts.google.com/o/oauth2/v2/auth`, `oauth2.googleapis.com/token` y soporte de PKCE `S256`. |
| `node t0/nan.mjs --mock` | Pasó. Verificó el catálogo simulado, las dos solicitudes idénticas de cada modelo, la validación del JSON esperado y el rechazo de JSON con campos incorrectos y de HTTP 401. Las cifras del mock son ficticias. |
| `node --env-file=.env.t0 t0/nan.mjs --account` | Pasó. La clave tiene acceso a ambos modelos y `/v1/usage` informó 14.000 créditos incluidos en el período y saldo disponible. |
| `node --env-file=.env.t0 t0/nan.mjs --live` | Pasó. Cuatro respuestas JSON válidas. La primera lectura de uso tras las llamadas reflejó dos solicitudes adicionales por modelo. |
| `node --env-file=.env.t0 t0/nan.mjs --tools` | Pasó. Ambos modelos propusieron la función ficticia con los argumentos esperados. El script no ejecuta la función. El agregado de uso consultado en esa ejecución devolvió una lectura anterior al ensayo JSON. |
| `node t0/google.mjs --mock` | Pasó. Verificó URL de autorización, `state` inválido, canje, renovación y las consultas simuladas de Calendar y Tasks con el token renovado. |
| `node --env-file=.env.t0 t0/google.mjs --live` | Pasó tras el consentimiento de la cuenta de prueba. Canje, permisos, renovación y consultas de eventos, disponibilidad y listas de Tasks verificados. |
| `node t0/sqlite.mjs` | Pasó en el host. Guardó un recordatorio ficticio, lo recuperó en otro proceso, esperó hasta su vencimiento e hizo una sola transición. Un tercer proceso repitió la ejecución sin segunda transición. |
| `node --check` para los tres scripts, `git diff --check` y `git check-ignore -- .env.t0` | Comprobaciones aprobadas. `.env.t0` está excluido de Git y tiene permisos `600`. |

El entorno restringido devolvió error de resolución DNS con los dos `curl` y `EPERM` al iniciar un proceso hijo de Node para SQLite. Se repitieron esas pruebas en el host con acceso autorizado y se obtuvieron los resultados de la tabla.

### NaN Builders

- La API documenta Bearer, `/v1/models`, `/v1/chat/completions` y `/v1/usage`. `deepseek-v4-flash` sirve la variante V4.1 Flash desde el 14/12/2026 y `glm5.3-flash` es el ID de GLM 5.3 Flash. Ambos soportan llamadas a herramientas según el catálogo. La prueba usa `json_object` y valida los campos del lado cliente. DeepSeek también documenta `json_schema` en Chat Completions sin `tools`, con restricciones y casos en los que la aplicación debe verificar la salida por su cuenta. [Referencia API de NaN](https://nan.builders/docs/api), [modelos de NaN](https://www.nan.builders/es/docs/models).
- Los términos distinguen créditos por período de facturación y cupos por modelo para Gentle. La cuenta probada mostró un saldo común por período. Los 1 M y 500 k de `SPEC.md` quedan por confirmar como límites de esta cuenta, al igual que su costo mensual efectivo. Las ventanas de contexto, los límites por minuto y el cupo facturable son magnitudes distintas. [Términos de NaN](https://www.nan.builders/terms), [referencia de uso](https://nan.builders/docs/api#tag/usage).
- `--account` permite consultar el saldo antes de generar. `--live` limita el ensayo a dos solicitudes JSON idénticas por modelo y 96 tokens de salida por llamada, sin reintentos. `--tools` agrega una propuesta ficticia por modelo, con límite de 128 tokens de salida. El agregado devolvió una lectura anterior durante el ensayo de herramientas. En la consulta final el agregado cuadró con la suma de las seis llamadas (tres por modelo) y el saldo mostró una diferencia de 0,1 créditos a la precisión publicada. Se usó saldo incluido y el balance de paquetes permaneció en cero.

| Llamada | Entrada | Salida | Entrada en caché | Latencia de la llamada |
| --- | ---: | ---: | ---: | ---: |
| DeepSeek JSON 1 | 2677 | 13 | 0 | 1004 ms |
| DeepSeek JSON 2 | 2677 | 13 | 2560 | 1221 ms |
| GLM JSON 1 | 2445 | 34 | 0 | 1311 ms |
| GLM JSON 2 | 2445 | 26 | 0 | 1237 ms |
| DeepSeek herramienta | 288 | 42 | 0 | 1204 ms |
| GLM herramienta | 174 | 17 | 0 | 1200 ms |

La repetición inmediata mostró reutilización en DeepSeek y cero tokens en caché en la muestra de GLM. Estas pruebas no establecen el TTL, los requisitos mínimos de acierto ni una tasa esperada de reutilización.

### Google OAuth

- Para la prueba se usa un cliente web, una cuenta de prueba, redirección exacta `http://localhost:8765/callback`, verificación de `state`, PKCE `S256` y acceso offline. Para Calendar propio se solicitan `calendar.events.owned` y `calendar.events.freebusy`. Para Tasks se usa `tasks`, requerido para las futuras modificaciones. La prueba real solo consulta Calendar y Tasks. Gmail queda fuera de esa sesión de consentimiento. `gmail.readonly` permite leer el cuerpo y es restringido. `gmail.metadata` solo permite metadatos. [OAuth para aplicaciones web](https://developers.google.com/identity/protocols/oauth2/web-server), [permisos de Calendar](https://developers.google.com/workspace/calendar/api/auth), [FreeBusy](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query), [permisos de Tasks](https://developers.google.com/workspace/tasks/auth), [permisos de Gmail](https://developers.google.com/workspace/gmail/api/auth/scopes).
- Si el proyecto existente es External/Testing, Google limita a siete días las autorizaciones emitidas con los permisos necesarios para po-dots. Google también documenta Personal para un proyecto nuevo y un usuario propietario, sin ese vencimiento de prueba. Falta comprobar el modo del proyecto existente y el consentimiento real. [Audiencias OAuth de Google](https://support.google.com/cloud/answer/15549945?hl=en).
- `node --env-file=.env.t0 t0/google.mjs --live` abre un receptor temporal en loopback para que el usuario consienta. Comprueba los permisos concedidos, renueva el token y realiza tres consultas con él sin guardar tokens ni imprimir contenido de la cuenta. Las credenciales se cargan localmente en `.env.t0`, que Git ignora y se creó con permisos `600`.

### Alojamiento y decisión

| Alternativa documentada | Evaluación para T0 |
| --- | --- |
| [Render gratuito](https://render.com/docs/free) | La instancia entra en suspensión por inactividad y el disco local es efímero. Incompatible con persistir SQLite y ejecutar el scheduler de forma continua en ese plan. |
| [OCI Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) | Ofrece VM y volumen en región elegible. Oracle puede recuperar instancias que considera ociosas, un riesgo relevante para carga monousuario. |
| [Google Compute Engine Free Tier](https://docs.cloud.google.com/free/docs/free-cloud-features) | Documenta una e2-micro elegible y 30 GB-mes de disco estándar con cuenta de facturación. Es candidato para un proceso permanente con SQLite. Disponibilidad, costo neto de la configuración y recuperación real siguen pendientes. |

Se verificó persistencia en el host local. Quedan sin validar la disponibilidad remota, la ejecución con el host apagado y la recuperación real en un proveedor alojado. Se propone usar el entorno local para la viabilidad bajo el límite de costo. El alcance de `SPEC.md` queda vigente. La prueba local valida Node y SQLite en el entorno observado. La selección completa de dependencias y su lockfile corresponde a la inicialización posterior.

### Tiempo y cupo

17/12/2026, Buenos Aires. Primera lectura a las 12:26 y reanudación a las 12:28, con 8% semanal en ambas. Control final a las 12:36 con 9%, un incremento visible de 1 punto porcentual en el medidor compartido. Tiempo transcurrido aproximado: 10 minutos desde la primera comprobación y 8 desde la reanudación. Por indicación del usuario, la línea base de po-dots es 8% y el tope observable de esta ventana es 15% (7 puntos de incremento). El reinicio indicado es el 22/12/2026 a las 17:27.
