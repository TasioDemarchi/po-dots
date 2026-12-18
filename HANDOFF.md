# po-dots — Handoff de desarrollo

## R5 · Integración final · T8

T8 se verificó localmente el 17/12/2026. Base Git `440ca416b0fba826ccf239bf7731c95b27ec726f`. El snapshot indicado en `REVIEW_REQUEST.md` contiene el diff desde esa base, incluyendo los archivos nuevos y cambios pendientes de T5–T8. La entrega y la aprobación de Antigravity siguen pendientes.

- `npm run test:e2e` usa una base temporal y proveedores simulados. Comprobó en el navegador los tres flujos. Agenda crea un evento y recupera una respuesta perdida verificando el evento sin duplicar la escritura. Un fallo temporal de lectura se puede reintentar. El aviso se guarda con las pestañas cerradas y conserva su estado después de reiniciar y marcarlo como visto. La captura de Gmail genera una propuesta y permite completar datos, confirmar el agendado, limitar la regla al curso y revocarla.
- La prueba de respuesta perdida reveló que la tarjeta de Calendar ocultaba el compromiso cuando Google devolvía un resultado incierto. La tarjeta ahora conserva el título y el horario mientras ofrece reintentar la verificación. El flujo pasó con una sola escritura de proveedor simulado. Se mantuvieron las rutas de recuperación con comprobación antes de confirmar.
- Controles comprobados localmente con datos ficticios. Las rutas sensibles devuelven HTTP 401 sin sesión, un origen ajeno recibe HTTP 403 en una mutación autenticada, el archivo SQLite tiene permisos `0600` en Linux y las páginas incluyen una política de contenido que impide su enmarcado. La consulta de Gmail pide solo lectura. Las pruebas unitarias comprueban PKCE, sesión vigente en OAuth, ausencia de lecturas Gmail en el contexto del modelo, idempotencia y revocación de reglas. La revisión de seguridad independiente corresponde a Antigravity.
- Interfaz comprobada a 320, 390, 768 y 1.440 px. Se probó foco visible al navegar con teclado, conservación de posición en el historial, Ajustes, integración desconectada, `Enter` y `Shift+Enter`. Se simuló una reducción del viewport por teclado virtual y el evento de envío correspondiente. Chromium aplicó escala visual 2 en emulación móvil. La PWA mostró su página sin conexión y recuperó el hilo al reconectar.
- El servicio compilado arrancó en loopback con SQLite temporal tras ejecutar la migración. Respondió HTTP 200 en la página pública y HTTP 401 en la API privada. Se validaron el manifiesto, sus iconos y el service worker. `PO_DOTS_TEST_INSTALL=1 npm run test:e2e` instaló y abrió la PWA como aplicación autónoma en un perfil temporal de Chromium Linux, y después retiró la instalación de prueba. Android y Windows físicos quedan pendientes. El alojamiento remoto y la disponibilidad con el host apagado siguen sin verificar.

### Línea base local

Omarchy x64, kernel `7.3.6-17-omarchy`, AMD Ryzen AI 5 435, 12 hilos disponibles, 13 GiB de RAM y Node `26.13.1`. Mediana de cinco navegaciones con sesión ya creada y contexto de navegador nuevo, y de cinco recargas en los mismos perfiles. Las mediciones emplean loopback y el historial ficticio paginado. La memoria corresponde al heap de JavaScript del cliente medido por DevTools. La respuesta visual se mide desde la entrada de teclado hasta el primer cuadro con el borrador actualizado.

| Entorno | Navegación fría | Recarga | Heap JS | Respuesta visual local | Espera del modelo simulado |
| --- | ---: | ---: | ---: | ---: | ---: |
| Chromium `159.0.8154.58` | 199,1 ms | 124,6 ms | 5,2 MiB | 14,9 ms | 350,6 ms |
| Brave Origin, motor `159.0.8154.59` | 178,0 ms | 116,5 ms | 5,7 MiB | 21,9 ms | 350,5 ms |

El proceso compilado respondió en 324 ms durante la pasada de Chromium y en 315 ms durante la de Brave, medidos desde el lanzamiento hasta el primer HTTP 200 en loopback. La mediana observada de las diez llamadas más recientes con métricas de DeepSeek en la base local fue de 1.797 ms. Se leyeron tiempos agregados sin hacer nuevas llamadas al modelo.

Pasaron `npm ci --offline --no-audit --no-fund` en un directorio temporal, `npm test` (27 pruebas), `npm run test:context`, `npm run typecheck`, `npm run lint`, `npm run build`, `PO_DOTS_TEST_INSTALL=1 npm run test:e2e`, `PO_DOTS_BROWSER=/opt/brave-origin-bin/brave npm run test:e2e` y `git diff --check`. Sesión de 16:51 a 17:01, hora de Buenos Aires. El cupo semanal de Codex pasó de 28% a 30% con autorización explícita para T8.

Al cierre siguen abiertas la entrega Web Push real de T5 con la app cerrada y la captura real de Gmail de T6 hasta su propuesta en agenda. La base local tenía cero suscripciones Web Push y cero propuestas capturadas de Gmail; la lectura real de metadatos ya está verificada en R3. La validación en uso sigue a cargo del usuario. [Emulación de Playwright](https://playwright.dev/docs/emulation), [protocolo de instalación PWA](https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/PWA.pdl).

## R4 · Contexto y consumo · T7

T7 implementada y probada el 17/12/2026. Base Git `440ca41`. La entrega incluye el diff del árbol de trabajo, con archivos nuevos y cambios previos de R3. Revisión independiente pendiente.

- Cada llamada al modelo reconstruye el contexto a partir de turnos originales y recuerdos vigentes. La búsqueda ignora diferencias de acentos, prioriza coincidencias de nombres y limita las coincidencias parciales ambiguas. Las consultas actuales de Google se siguen resolviendo en el backend. Las respuestas privadas de Gmail y los comandos de edición o borrado de memoria quedan fuera del contexto que se envía a NaN.
- Las sesiones internas quedan en SQLite. Los valores iniciales son 60 minutos desde la última llamada al modelo, 12 llamadas por sesión y un objetivo de 4.096 bytes para el JSON de mensajes. Se pueden ajustar mediante `PO_DOTS_CONTEXT_IDLE_MINUTES`, `PO_DOTS_CONTEXT_SESSION_CALLS` y `PO_DOTS_CONTEXT_BYTES`. La consulta actual se conserva completa. Cuando falta espacio, se priorizan recuerdos pertinentes y se usan fragmentos de los turnos originales. Se conservaron el historial y los compromisos registrados. La compactación se calcula localmente y el usuario administra su cupo en NaN.
- SQLite registra modelo, duración de la llamada y tokens de entrada, salida y caché cuando NaN los devuelve. Por separado registra sesión, bytes antes y después de compactar y tiempo de armado. Al repetir la prueba local, el contexto original ocupó 852.059 bytes para 21 consultas. La reconstrucción ocupó 118.649 bytes y la compactación inicial 78.917 bytes. Los objetivos sucesivos de 3.000 y 2.048 bytes agregaron resultados de 61.065 y 39.185 bytes. Las variantes conservaron 20/20 preferencias, el dato conversacional anterior y ambos compromisos. La línea base previa con coincidencia exacta recuperó 10/20 preferencias en las mismas 20 preguntas.
- `npm run test:context` usa datos ficticios y mide disponibilidad de información en el contexto. Se reabrió SQLite entre variantes y se comprobó la igualdad del historial. En la ejecución con NaN, la compactación inicial tardó 29,47 ms de armado local repartidos entre 21 consultas ficticias. `npm run test:context -- --live` usa el proveedor para una pregunta de muestra en las cinco variantes. Es una comprobación acotada de la calidad de respuesta. La cobertura de 20/20 corresponde a la evaluación local de recuperación.

| Variante | Entrada | Salida | Entrada en caché | Latencia |
| --- | ---: | ---: | ---: | ---: |
| Original | 9.283 | 25 | 0 | 1.784 ms |
| Reconstruido | 1.441 | 37 | 0 | 1.048 ms |
| Compactación inicial | 1.005 | 35 | 0 | 1.694 ms |
| Compactación a 3.000 bytes | 826 | 36 | 0 | 1.081 ms |
| Compactación a 2.048 bytes | 569 | 36 | 0 | 1.019 ms |

NaN respondió correctamente las cinco veces con `deepseek-v4-flash`. La muestra reportó 13.124 tokens de entrada y 169 de salida. Pasaron `npm test` (27 pruebas), `npm run test:context`, la comprobación en vivo, `npm run typecheck`, `npm run lint`, `npm run build` y `git diff --check`. Sesión de 16:31 a 16:39, hora de Buenos Aires. El medidor semanal de Codex pasó de 26% a 27% con autorización explícita para T7.

## R3 · Captura Gmail · T6

Implementación del 17/12/2026 en el árbol de trabajo sobre `440ca41`, con archivos nuevos. Se verificó la captura y el agendado con Gmail y Calendar simulados. Gmail real ya está autorizado y consulta metadatos desde el chat. Quedan pendientes la prueba de captura de un correo nuevo con Gmail real y la revisión independiente de R3.

- Gmail usa un consentimiento propio con `gmail.readonly`, callback `/callback/gmail`, PKCE y token cifrado separado del de Calendar y Tasks. La primera consulta fija el punto de partida. Desde ahí, el backend revisa la bandeja de entrada cada dos minutos o al solicitarlo en Ajustes. SQLite conserva el cursor, la página pendiente y los mensajes procesados. Cuando vence el historial, vuelve a consultar desde la última sincronización completa y aplica la deduplicación. Desconectar borra el token y el estado de sincronización local y revoca las reglas de Gmail. [Permisos de Gmail](https://developers.google.com/workspace/gmail/api/auth/scopes), [sincronización de Gmail](https://developers.google.com/workspace/gmail/api/guides/sync).
- El adaptador consulta metadatos primero y lee el cuerpo solo para asuntos compatibles, como `Clase de Redes`. La detección usa fecha, hora y duración en español. El chat permite completar datos ambiguos, agendar con confirmación o ignorar. El procesamiento es determinista. El cuerpo y los adjuntos quedan fuera del historial y del contexto de NaN. El extracto breve de correos sin texto plano puede ayudar a preparar una propuesta manual. Se omiten correos reenviados, cambios o cancelaciones y asuntos fuera de los formatos admitidos.
- Después de que Calendar confirma un evento, el usuario puede autorizar el agendado de futuros mensajes del mismo tipo, curso y remitente autenticado. Las reglas persisten y se pueden revocar desde la tarjeta o Ajustes. Las escrituras requieren un horario futuro y libre y deduplican por título e inicio. Se comprueba la regla de nuevo antes de escribir. Los mensajes sin autenticación alineada, con datos incompletos o con conflictos quedan para revisión manual. La validación usa los resultados DKIM y DMARC reportados por el receptor Gmail. [Autenticación de correo reportada por el receptor](https://www.rfc-editor.org/rfc/rfc8601.html).
- Chromium 159.0.8154.58 sobre Omarchy, con datos ficticios y servidor temporal. Se verificaron Ajustes, captura y edición en el chat, agendado, omisión y revocación en anchos de 320, 390 y 1440 px. Pasaron `npm test` (22 pruebas), `npm run typecheck`, `npm run lint`, `npm run build` y `git diff --check`. Tiempo de 15:45 a 15:59, hora de Buenos Aires. Cupo semanal de Codex de 20% a 22%, con autorización explícita para T6.

### Configuración y prueba de captura con Gmail real

1. En el proyecto de Google Cloud del cliente OAuth web, habilitá la API de Gmail y agregá el URI autorizado `http://localhost:8765/callback/gmail`. Conservá el callback de Calendar y Tasks. Si el proyecto está en modo de prueba, usá una cuenta habilitada como usuaria de prueba. [OAuth para aplicaciones web](https://developers.google.com/identity/protocols/oauth2/web-server).
2. Reiniciá el servicio compilado e ingresá en **Ajustes → Gmail → Conectar Gmail**. Confirmá que figure conectado en modo solo lectura y que aparezca la primera consulta.
3. Recibí en la bandeja de entrada de esa cuenta un correo nuevo con asunto `Clase de Redes Ficticia T6` y cuerpo `La clase será el AAAA-MM-DD a las 15:00. Duración: 45 minutos.`. Usá una fecha futura. En **Ajustes → Gmail**, buscá correos y verificá que la tarjeta en el chat muestre la clase y el horario. Repetí la consulta y comprobá que siga habiendo una sola propuesta. Con esos datos se puede validar la captura sin confirmar la escritura en Calendar.

El 17/12 de 16:09 a 16:13, hora de Buenos Aires, se verificó la configuración real con una consulta de solo lectura al perfil de Gmail. OAuth renovó el permiso con HTTP 200. El perfil respondió HTTP 403 `SERVICE_DISABLED` antes de habilitar la API en el proyecto OAuth. La prueba no consultó mensajes. Ajustes distingue autorización guardada, consulta en curso y error concreto. El chat responde preguntas sobre ese estado mediante el backend. Se comprobó recuperación simulada en Chromium y pasaron las 23 pruebas, tipos, lint, compilación y `git diff --check`. El cupo semanal pasó de 23% a 24%. [Habilitar la API de Gmail](https://developers.google.com/workspace/gmail/api/quickstart/nodejs#enable_the_api).

Entre las 16:19 y las 16:20 se confirmó que Gmail ya estaba operativo, con una sincronización registrada a las 16:18. La pregunta por el último correo recibido se conectó directamente a Gmail en modo lectura. El resultado muestra asunto, remitente y hora de recepción y se excluye del contexto de NaN. La consulta real de metadatos devolvió HTTP 200 y encontró un mensaje. La verificación no mostró datos del correo ni consultó su cuerpo. Pasaron las 24 pruebas, tipos, lint, compilación y `git diff --check`. El cupo semanal pasó de 24% a 25%. [Metadatos de Gmail](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get).

A las 16:27 el usuario confirmó que ya podía consultar Gmail en el chat. Una consulta de solo lectura a SQLite confirmó una respuesta de metadatos registrada y cero propuestas generadas por captura. El próximo paso de T6 es ejecutar la prueba de captura anterior. T7 continúa con recuperación de contexto y evaluación de compactación en un conjunto fijo de conversaciones. La actualización documental se verificó con `git diff --check` entre las 16:27 y las 16:28. El cupo semanal de Codex se mantuvo en 25%.

## R3 · Proactividad y hábitos · T5

Implementación del 17/12/2026. Base `440ca41` y cambios en el árbol de trabajo, con archivos nuevos incluidos. La aceptación de T5 sigue pendiente por la entrega Web Push con la app cerrada. R3 continúa abierto.

- El scheduler del backend evalúa avisos cada minuto en la zona horaria configurada. Consulta Calendar y Tasks de forma independiente cuando los avisos están activos y dentro de la franja. Registra eventos próximos dentro de la anticipación, eventos de día completo y tareas pendientes con vencimiento ese día. Los títulos pueden aportar un recuerdo relacionado al mensaje en el hilo. El scheduler usa reglas deterministas, sin llamadas al modelo ni escrituras en Google.
- Los avisos aparecen en el mismo hilo al emitirse. SQLite conserva ajustes, hábitos diarios, registros de cumplimiento e intentos de Web Push. La deduplicación usa el compromiso y su fecha u hora programada, o el hábito y su día local. Tras reiniciar se recuperan los avisos que siguen vigentes dentro de la franja. La anticipación para eventos con hora se aplica con la resolución del ciclo. Para tareas sin hora y eventos de día completo se usa el día local del vencimiento o evento.
- En el chat se puede escribir `Activá los avisos`, `Silenciá los avisos`, `Horario de avisos de 08:00 a 22:00` y `Avisame 30 minutos antes`. Una franja cuyo cierre es anterior a su apertura cruza la medianoche. El seguimiento se configura con `Seguimiento diario de "Gimnasio" a las 19:00`, se responde con `Registrá "Gimnasio" como hecho` o `Registrá "Gimnasio" como no hecho`, y se detiene con `Dejá de seguir "Gimnasio"`. Los avisos comienzan silenciados. Ajustes muestra su estado y habilita la suscripción por dispositivo.
- Web Push usa una clave VAPID persistente en la SQLite protegida y no transmite datos de compromisos. Se implementó el envío sin cuerpo con Node después de que la instalación de `web-push` fallara por DNS. Se comprueba la firma con una prueba local. El envío tiene vigencia cero en el proveedor para respetar la franja. Un dispositivo que no esté disponible al enviar conserva el aviso en el hilo. Los destinos expirados se retiran y los fallos transitorios tienen hasta tres intentos acotados a la vigencia. El backend debe permanecer en ejecución. [VAPID](https://www.rfc-editor.org/rfc/rfc8292), [vigencia en el protocolo HTTP Push](https://www.rfc-editor.org/rfc/rfc8030).
- Comandos de verificación ejecutados con éxito en Node 26.13.1 y SQLite temporal: `npm run typecheck`, `npm run lint`, `npm test` (16 pruebas), `npm run build` y `git diff --check`. Las pruebas de T5 cubren silencio, anticipación, reinstanciación con base persistente, deduplicación, cumplimiento, firma VAPID, destinos permitidos y reintentos. Calendar y Tasks se simularon para T5.

| Plataforma | Entorno y resultado de T5 |
| --- | --- |
| Linux | Omarchy y Chromium 159.0.8154.58, origen local y perfiles temporales a 390 px. Se verificaron Ajustes, aviso entrante en el hilo y conservación del scroll. Con la pestaña cerrada, el service worker mostró una notificación real del navegador al inyectar el evento por DevTools. El alta con el servicio de entrega dio `AbortError: Registration failed - permission denied` en el primer perfil y quedó sin respuesta en 12 segundos con un perfil persistente. La prueba adicional en Brave Origin no completó el alta. |
| Android | Sin dispositivo disponible en la sesión. Acceso, instalación y entrega con la app cerrada pendientes. |
| Windows | Sin equipo disponible en la sesión. Acceso, instalación y entrega con la app cerrada pendientes. |

Tiempo y cupo en Buenos Aires. Control inicial a las 13:32 con 16% semanal. Implementación y pruebas desde las 13:33 con autorización explícita para continuar T5 por encima del límite del proyecto. Última lectura a las 13:45 con 17% semanal. Reinicio del medidor el 22/12/2026 a las 17:27.

### Campana de avisos pendientes

- La campana muestra los avisos ya generados por el scheduler. El contador y el estado visto se comparten entre sesiones porque se guardan en SQLite. Se pueden marcar hasta 25 avisos visibles por vez. El historial del chat conserva todos los mensajes. Los avisos previos a esta implementación aparecen como pendientes de ver.
- En Chromium 159.0.8154.58 sobre Omarchy, con la app cerrada y una base temporal, el scheduler generó un aviso ficticio que apareció al abrir la app. Se comprobaron actualización del contador en vivo, apertura por teclado y retorno del foco, persistencia de visto al recargar, historial conservado y encabezado sin desborde en 320, 390, 768 y 1440 px. La entrega por el proveedor Web Push sigue pendiente.
- Pasaron `npm test` (17 pruebas), `npm run typecheck`, `npm run lint`, `npm run build` y `git diff --check`. Sesión del 17/12/2026 de 14:25 a 14:29, hora de Buenos Aires. El medidor semanal marcó 18% al inicio y al cierre.
- A las 14:49–14:50 se agregaron mensajes de terminal para el arranque del scheduler, el guardado en la campana, el alta de dispositivos y el resultado conocido del proveedor Web Push. Se verificaron el arranque y la generación de avisos con Chromium y datos ficticios. Pasaron `npm test` (17 pruebas), `npm run typecheck`, `npm run lint`, `npm run build` y `git diff --check`. El medidor semanal pasó de 18% a 19%.
- El 17/12 el usuario informó que llegó el aviso de prueba. Una consulta de solo lectura a la base local confirmó una única generación a las 15:40:06, hora de Buenos Aires, para el horario configurado de 15:40. Al verificar a las 15:42 había cero suscripciones Web Push guardadas. Queda pendiente identificar el canal de recepción y si la app estaba cerrada.

## R2 · Calendar, Tasks y memoria

Estado al 17/12/2026. T2, T3 y T4 implementadas y probadas. Entrega de R2 a Antigravity y aprobación pendientes. Rango `2a9e3aa..HEAD` al cierre de T4. T2 está en `2ccb1e5`, T3 en `c962ddd` y el commit de T4 contiene este registro. Para fijar la base anterior se registraron los cambios ya probados de T0 y T1 en `33a6afa` y `2a9e3aa`, respectivamente.

- Corrección posterior de consultas conversacionales, todavía en el árbol de trabajo sobre `440ca41`. «Tengo algo en el calendario mañana» consulta los eventos del calendario principal en la zona configurada. «Cuál es el próximo evento cargado en el calendario» consulta instancias futuras ordenadas en Google, omite eventos ya iniciados y muestra el resultado o un error reintentable en la tarjeta. Pasaron `npm test` (19 pruebas con Google simulado), `npm run typecheck`, `npm run lint`, `npm run build` y `git diff --check`. Sesión del 17/12/2026 de 14:55 a 14:56, hora de Buenos Aires, con 19% semanal de Codex al inicio y al final. [Referencia de Google Calendar](https://developers.google.com/workspace/calendar/api/v3/reference/events/list).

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

- Ajuste del compositor del 17/12/2026 entre las 15:01 y las 15:02, hora de Buenos Aires. Enter envía y Shift+Enter agrega un salto de línea. Se preservaron el botón y Ctrl/Cmd+Enter. En Chromium se probaron Enter, Shift+Enter, Ctrl+Enter, el botón, el borrador vacío y un evento simulado de composición. Pasaron las 19 pruebas, tipos, lint, compilación y `git diff --check`. El cupo semanal de Codex se mantuvo en 19%.
- Entre las 16:01 y las 16:03 se reprodujo en Chromium el caso de un evento de entrada de salto de línea sin evento de tecla. Se corrigió el envío desde ese evento y se contempló el código de Enter del teclado numérico. Se verificaron en perfiles temporales de Chromium y Brave Enter, Shift+Enter, Ctrl+Enter, el botón, composición simulada y los nuevos casos. Pasaron las 22 pruebas, tipos, lint, compilación y `git diff --check`. El cupo semanal de Codex pasó de 22% a 23%.

Bloque T0–T1 implementado y probado. Entrega a Antigravity y aprobación pendientes. Base Git `1f3f4c9` y head `2a9e3aa`. T0 está documentada debajo.

### T1 · alcance y decisiones

- `server/main.ts`, `server/app.ts` y `server/store.ts` implementan el servicio local, las rutas privadas, la sesión de un solo usuario y el hilo en SQLite. La clave se compara en tiempo constante. Las mutaciones requieren el origen configurado. La sesión usa una cookie HttpOnly y SameSite Strict, Secure con HTTPS, y se revoca al cerrar sesión. El servidor rechaza una interfaz HTTP fuera de loopback.
- SQLite guarda el texto original, el resultado y el estado del turno. La clave del envío evita duplicados después de un fallo de transporte. Un reintento actualiza el turno existente. Al reiniciar una instancia, una solicitud inconclusa queda disponible para reintento. La aplicación se ejecuta con un solo proceso backend por base.
- `server/llm.ts` implementó el adaptador HTTP de NaN con límite de tiempo, salida acotada y validación de respuesta. T1 se entregó con cuatro intercambios anteriores recortados. T7 incorporó el contexto selectivo y las métricas de compactación descritas en R4. NaN se activa explícitamente con clave y el usuario administra el cupo en el proveedor. El modo simulado solo se habilita en desarrollo y, por defecto, usa una base distinta.
- `web/` y `public/` contienen el chat React, los estilos de DESIGN, la fuente Inter local, los iconos y el manifiesto PWA. La interfaz abre en los mensajes recientes y pagina hacia atrás. El compositor queda fuera del scroll, respeta los saltos de línea y conserva el borrador ante un fallo de transporte. El service worker guarda solo recursos públicos para la pantalla sin conexión. El acceso a reconexión y al service worker se concentra en `web/platform.ts`.
- Lockfile con TypeScript 5.9.3, React 19.3.1, Vite 8.4.4, Fastify 5.12.10, @fastify/static 11.0.0 e Inter 5.3.2. Se verificó con Node 26.13.1 y npm 11.20.0. La configuración exige Node 24.12 o posterior. El mínimo declarado quedó sin probar en esta sesión.

### T1 · uso local

Crear `.env` a partir de `.env.example` con permisos de propietario y una clave aleatoria de al menos 32 caracteres para `PO_DOTS_ACCESS_KEY`. Por ejemplo, se puede generar localmente con `openssl rand -hex 32`. `npm run dev` abre la app en `http://localhost:5173`. Para hacer una prueba ficticia, configurar `PO_DOTS_LLM=mock` en desarrollo. `npm run build` y `npm start` ejecutan el frontend y la API compilados desde `http://localhost:3000`. La base se inicializa al arrancar y `npm run db:migrate` aplica el esquema por separado.

Para usar NaN se requieren `PO_DOTS_LLM=nan` y `NAN_API_KEY`. Por indicación del usuario, se retiró el límite diario de solicitudes de po-dots. Se conservan las métricas de uso. En T1 se usaron mocks y datos ficticios, con la prueba autenticada de NaN y Google registrada en T0.

Retiro del límite el 17/12/2026 a las 14:22, hora de Buenos Aires, con 18% de cupo semanal de Codex al inicio y al final. Pasaron `npm test` (16 pruebas), `npm run typecheck`, `npm run lint`, `npm run build` y `git diff --check`.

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
