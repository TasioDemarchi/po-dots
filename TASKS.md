# TASKS — Plan incremental — po-dots

Presupuesto máximo 28h, estimaciones orientativas, no compromiso de entrega. Control diario 2h y semanal 7% Codex. Fecha propuesta 31/12/2026. Priorizar flujo completo pequeño antes de ampliar.

## Semana 1 — 14h
- [x] T0 (2h) Validar NaN: autenticación, modelos, salida estructurada, cuotas, caché y métricas; OAuth Google y disponibilidad de alojamiento/persistencia. Aceptación: prueba mínima y limitaciones documentadas; sin secretos en repo.
  - Prueba mínima completada con NaN, OAuth de Calendar y Tasks y persistencia local. Los límites de caché, presupuesto y disponibilidad del alojamiento se registraron en `HANDOFF.md`.
- [x] T1 (3h) Base PWA, chat persistente, autenticación y adaptador LLM. Aceptación: hilo único sobrevive reinicio; estados de error; UI según DESIGN.md, tokens únicos, Inter local, componentes compartidos, scroll independiente, compositor multilínea, zoom y foco; APIs de plataforma aisladas.
  - Implementada y probada con mocks y Chromium en Linux. Resultados, comandos y limitaciones en `HANDOFF.md`.
- [x] T2 (4h) Calendar y Tasks: lectura, disponibilidad, creación y modificación. Aceptación: casos con fecha relativa, conflicto, duración ambigua, reintento y error; no duplicados ni confirmaciones falsas; tarjetas sin truncamiento y estados de conflicto, procesamiento, error y reintento.
  - Implementada y probada con Google simulado. La comprobación vertical autenticada corresponde a T4.
- [x] T3 (3h) Memoria y preferencias confirmadas. Aceptación: guardar, recuperar, corregir y revocar; acciones fuera de autorización requieren consulta; ajustes de memoria y reglas con revocación verificable.
  - Implementada y probada desde el chat y Ajustes. La regla confirmada completa la duración del título exacto y conserva la confirmación de escrituras en Google.
- [x] T4 (2h) Prueba vertical y ajustes. Aceptación: registrar compromiso por chat y verificarlo en Google; historial y reglas persistentes.
  - La tarea creada por chat apareció en Google Tasks. Tras corregir el límite de fecha, la agenda volvió a mostrar esa misma tarea después de reiniciar. Persistencia de reglas verificada en SQLite con una base de prueba.

## Semana 2 — 14h
- [ ] T5 (4h) Scheduler, avisos contextuales y seguimiento simple de hábitos. Aceptación: avisos deduplicados, horarios respetados, reinicio recuperable; prueba real de notificación con app cerrada en plataformas disponibles; documentar matriz Android/Windows/Linux y limitaciones.
  - Scheduler, avisos en el hilo, hábitos y Web Push implementados. Pruebas automatizadas y de chat en Linux completadas. La aceptación sigue pendiente hasta comprobar la entrega mediante el proveedor Web Push con la app cerrada. Matriz en `HANDOFF.md`.
  - Campana del encabezado implementada y probada en Chromium. Conserva los avisos pendientes hasta marcarlos como vistos y permite comprobar que el backend los generó incluso si la app estaba cerrada.
  - La prueba local de las 15:40 del 17/12 generó exactamente un aviso a las 15:40:06. El usuario informó que recibió el aviso. Falta confirmar si apareció como notificación del sistema con la app cerrada.
- [ ] T6 (4h) Gmail solo lectura, detección incremental, propuestas y reglas adaptativas. Aceptación: clase detectada, correo ambiguo consultado, correo irrelevante ignorado, instrucciones maliciosas ignoradas; no duplicar evento; propuesta Gmail usable en móvil y escritorio, permiso limitado al curso, confirmación y deshacer regla.
  - Implementación y pruebas con correos ficticios completadas, incluidas las tarjetas y reglas en Chromium. El usuario confirmó la consulta del último correo en el chat y se verificó una respuesta sobre metadatos en el historial local. Queda pendiente probar un correo nuevo en la bandeja de entrada real y comprobar que genere una sola propuesta de agenda. Configuración y procedimiento en `HANDOFF.md`.
- [x] T7 (3h) Sesiones internas, contexto selectivo y evaluación de compactación. Aceptación: historial intacto, métricas disponibles registradas, comparar original/reconstrucción/compactaciones sucesivas, umbrales configurables de compactación y medición del consumo. El usuario administra el cupo en NaN.
  - Implementada y probada con 20 preferencias ficticias, un dato conversacional anterior y dos compromisos persistentes. NaN respondió correctamente la misma pregunta en las cinco variantes de la muestra real. Resultados y límites de la evaluación en `HANDOFF.md`.
- [x] T8 (3h) Pruebas end-to-end, seguridad, despliegue y medición inicial. Aceptación: tres flujos funcionales, permisos mínimos, revocación, recuperación de fallos y registro de métricas; documentar limitaciones; smoke tests web/PWA en plataformas disponibles y línea base de arranque, memoria y respuesta visual separada de latencia LLM. Verificar teclado virtual, zoom, anchos 320/390/768/1440 px, scroll largo, foco, estados desconectados y ajustes; registrar entornos no probados; no ampliar las 3h sin aprobación.
  - Integración local verificada con proveedores simulados en Chromium y Brave sobre Linux. PWA instalada y abierta en Chromium. Android, Windows, alojamiento remoto y las pruebas reales pendientes de T5 y T6 quedan registrados en `HANDOFF.md`.
  - [x] Preparación de producción (18/12, bloque autorizado): Dockerfile, exclusión de datos/secretos, volumen SQLite, health check, autenticación HTTPS, callbacks OAuth, build y smoke test Docker local. Configuración exacta de Coolify en `DEPLOY.md`; revisión R6 pendiente.
  - [ ] Primer despliegue remoto y validación controlada en `https://dots.po-lab.dev`, tras revisión de preparación. Configurar HTTPS, variables, volumen, backup, Google OAuth, monitorización y comprobar persistencia. Pendientes T5/T6 reales y plataformas no probadas.

## Puertas de decisión
Si T0 bloquea una integración, no inventar compatibilidad. Si se agota el tiempo, priorizar Calendar/Tasks conversacionales y recordatorios fiables; aplazar automatización Gmail antes de sacrificar seguridad o pruebas. El recorte requiere aprobación y no cuenta como v1 completa. Si no hay notificaciones fiables fuera de la app, no considerar validada la proactividad.

## Validación posterior (30 días)
- [ ] Medir línea base de consultas manuales y registrar olvidos semanalmente.
- [ ] Medir tiempo de captura, avisos útiles, falsos positivos y acciones no autorizadas.
- [ ] Revisar tokens por modelo, caché, compactaciones y recuperación de memoria.
- [ ] Comparar contra SPEC; decidir continuar, simplificar o abandonar.
- [ ] Revisar compatibilidad y rendimiento observados; decidir si es viable avanzar.

## Roadmap posterior (fuera de las 28h)
- [ ] V1.1: hábitos y progreso tras validar v1.0, o antes si termina rápidamente y se aprueba ampliar alcance. Gestión, historial y visualización; conservar chat como pantalla principal.
- [ ] V1.2: evaluar Tauri 2 y empaquetar Android, Windows y Linux después de completar v1.1; mantener web. Validar notificaciones nativas y objetivos de rendimiento de SPEC por plataforma.
- [ ] V2.0 (propuesta): evaluar Drive, Obsidian y otras capacidades según uso real.


## Revisión independiente por bloques (dentro del presupuesto)
No añadir horas a las 28h: reservar tiempo de las tareas existentes para handoff, revisión y correcciones; registrar tiempo real incluyendo revisión. Si no alcanza, aplicar las puertas de decisión. Agrupación propuesta, ajustable sin cambiar alcance:
- [ ] R1: T0–T1, viabilidad y base persistente.
  - Implementado y probado. Entrega a Antigravity y aprobación pendientes.
- [ ] R2: T2–T4, Google Calendar/Tasks, OAuth, memoria y flujo vertical.
  - Implementado y probado. Entrega a Antigravity y aprobación pendientes.
- [ ] R3: T5–T6, proactividad, hábitos simples y Gmail.
  - Implementación disponible. Antes de enviar a revisión independiente, registrar entrega Web Push con la app cerrada y captura de un correo nuevo hasta su propuesta en el chat con Gmail real.
- [ ] R4: T7, contexto, compactación y consumo.
  - Implementado y probado. Entrega a Antigravity y aprobación pendientes.
- [ ] R5: T8, integración final, seguridad y despliegue; revisar regresiones y hallazgos pendientes, sin repetir revisiones completas innecesariamente.
  - T8 verificada localmente. Pedido y referencia al snapshot en `REVIEW_REQUEST.md`. Entrega a Antigravity y aprobación pendientes.
- [ ] R6: preparación del primer despliegue de producción (T8). Implementación y pruebas locales completadas; revisión independiente del diff sobre `5233e6a` pendiente. Ver `REVIEW_REQUEST.md` y `HANDOFF.md`.
Estados de cada bloque: pendiente → implementado y probado → en revisión → correcciones pendientes (si corresponde) → aprobado. Las casillas T indican implementación y pruebas; las R indican revisión independiente aprobada. Codex prepara HANDOFF.md; Antigravity usa REVIEWER.md y entrega REVIEW.md. P0/P1 válidos bloquean aprobación; P2/P3 pueden aplazarse con justificación. Revisar correcciones relevantes sobre el nuevo rango. Si Antigravity no está disponible, registrar revisión pendiente, no simular aprobación. T0 puede iniciar sin revisión previa; no bloquear pruebas de viabilidad por formalidades.
