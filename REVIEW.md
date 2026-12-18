# po-dots — Revisión independiente

- Bloque / tareas: R5 (T8 y regresiones de integración de T5–T7)
- Rango revisado: base Git `440ca416b0fba826ccf239bf7731c95b27ec726f` + snapshot `po-dots-R5.patch` (SHA-256 `23f445db1ae8b7ccd02b51f6f6ffd60379314001668ea9ed9a7400d5fbbecaea`), verificado coincidente con el árbol de trabajo mediante `git apply --reverse --check`.
- Veredicto: aprobado (para T8 y la integración local de T5–T7 con proveedores simulados en Linux; las validaciones reales de T5/T6, Android, Windows y alojamiento remoto permanecen abiertas y documentadas en `HANDOFF.md` y `TASKS.md`).
- Pruebas ejecutadas y resultados:
  - `sha256sum` y `git apply --reverse --check` sobre `po-dots-R5.patch`: coincidencia exacta (`23f445db1ae8b7ccd02b51f6f6ffd60379314001668ea9ed9a7400d5fbbecaea`).
  - `npm ci --offline --dry-run --no-audit --no-fund`: lockfile consistente (`up to date in 605ms`).
  - `npm test`: 27/27 pruebas aprobadas (`tests/agenda.test.ts`, `tests/chat.test.ts`, `tests/context.test.ts`, `tests/gmail.test.ts`, `tests/reminders.test.ts`).
  - `npm run test:context`: 5 variantes evaluadas con datos ficticios; `20/20` preferencias y `1/1` dato anterior conservados en todas las compactaciones, `852059` B original frente a `118649` / `78917` / `61065` / `39185` B, historial intacto y `2/2` compromisos conservados.
  - `npm run typecheck`, `npm run lint`, `npm run build`, `git diff --check`: pasaron sin errores ni advertencias.
  - `PO_DOTS_TEST_INSTALL=1 npm run test:e2e` en Chromium `159.0.8154.58` (Linux): pasó completo. Incluyó migración SQLite (`0600`), arranque compilado en loopback (`HTTP 200` en `309 ms`, API privada `HTTP 401`, CSP `frame-ancestors 'none'`, `cache-control: no-store`, manifiesto, iconos y `sw.js`), instalación y apertura PWA en modo `standalone` en perfil aislado, los tres flujos simulados (recuperación de respuesta perdida en Calendar con 1 sola escritura y conservación de tarjeta, aviso persistente con cliente cerrado y reinicio de servidor + campana/visto, captura Gmail ambigua y completa + regla por curso/remitente autenticado + revocación + deduplicación), anchos `320/390/768/1440 px`, foco, scroll, teclado virtual simulado, escala `2×`, modo sin conexión y reconexión. Línea base observada: `170.6 ms` navegación fría, `93.4 ms` recarga, `5.2 MiB` heap JS, `21.4 ms` entrada visual local y `350.4 ms` espera simulada.
- Pruebas no ejecutadas y limitaciones:
  - `npm run test:context -- --live` y llamadas reales a NaN, Google Calendar/Tasks o Gmail (restringido por revisión independiente sin cuentas reales).
  - Entrega real Web Push con app cerrada (T5) y captura de correo nuevo en Gmail real (T6).
  - Ejecución en Brave, Android, Windows y alojamiento remoto con host apagado.

## Hallazgos

- **R5-1 (P2)** · [tests/gmail.test.ts](file:///home/tachi/dev/po-dots/tests/gmail.test.ts), [tests/e2e-browser.mjs](file:///home/tachi/dev/po-dots/tests/e2e-browser.mjs)
  - Evidencia: la búsqueda de `dismiss` / `Ignorar` en `tests/` muestra que ni las pruebas de Gmail ni la prueba E2E ejercitan el descarte de una propuesta de Gmail (`DELETE /api/chat/:id/gmail` ni `decision: 'dismiss'` en `POST /api/chat/:id/commitment` sobre una captura Gmail). La lógica revisada en [server/app.ts:400-406](file:///home/tachi/dev/po-dots/server/app.ts#L400-L406), [server/agenda.ts:198-202](file:///home/tachi/dev/po-dots/server/agenda.ts#L198-L202), [server/agenda.ts:225-227](file:///home/tachi/dev/po-dots/server/agenda.ts#L225-L227), [web/gmail.tsx:49](file:///home/tachi/dev/po-dots/web/gmail.tsx#L49) y [web/commitment.tsx:43](file:///home/tachi/dev/po-dots/web/commitment.tsx#L43) es consistente por inspección.
  - Impacto: una regresión futura en el descarte de propuestas Gmail (en formulario ambiguo o en propuesta lista) podría pasar inadvertida en CI local.
  - Reproducción: revisar [tests/gmail.test.ts](file:///home/tachi/dev/po-dots/tests/gmail.test.ts) y [tests/e2e-browser.mjs](file:///home/tachi/dev/po-dots/tests/e2e-browser.mjs#L271-L289), donde ambas propuestas detectadas se completan o agendan pero ninguna se descarta.
  - Corrección mínima sugerida: agregar un caso en `tests/gmail.test.ts` (o un clic sobre `Ignorar` en `tests/e2e-browser.mjs`) verificando que pasa a estado `dismissed` sin crear evento en Calendar.

- **R5-2 (P3)** · [server/app.ts:215-221](file:///home/tachi/dev/po-dots/server/app.ts#L215-L221), [web/main.tsx:119-142](file:///home/tachi/dev/po-dots/web/main.tsx#L119-L142), [web/gmail.tsx:52-66](file:///home/tachi/dev/po-dots/web/gmail.tsx#L52-L66)
  - Evidencia: `DELETE /api/gmail` revoca reglas con `store.gmail.disconnect()` pero solo emite `data: gmail-status`, evento que `subscribeToReminders` en `web/main.tsx:141` excluye de `refresh()`. Además, `refresh()` consulta solo `/api/chat` (últimos 25 turnos).
  - Impacto: si hay una tarjeta Gmail confirmada con regla activa en el hilo al desconectar Gmail (o en páginas anteriores cargadas con «Ver mensajes anteriores» al crear/revocar regla), el botón `Deshacer regla` permanece visible hasta recargar la página (aunque al pulsarlo el backend responde `204` idempotente y refresca).
  - Reproducción: confirmar una captura y su regla en el chat, abrir Ajustes, pulsar «Desconectar Gmail» y cerrar Ajustes; la tarjeta sigue mostrando «Deshacer regla».
  - Corrección mínima sugerida: emitir también `data: reminders` al desconectar Gmail (o refrescar el turno afectado en el cliente) si se quiere sincronización inmediata de la tarjeta.

- **R5-3 (P3)** · [web/main.tsx:388,453](file:///home/tachi/dev/po-dots/web/main.tsx#L388), [web/gmail.tsx:123](file:///home/tachi/dev/po-dots/web/gmail.tsx#L123)
  - Evidencia: ante `?google=error`, `web/main.tsx:453` muestra la alerta en la vista principal, mientras que ante `?gmail=error` el aviso queda dentro de `GmailPanel` (`web/gmail.tsx:123`), que retorna `null` cuando Ajustes está cerrado.
  - Impacto: tras un callback `/callback/gmail` fallido que redirige a `/?gmail=error`, el usuario no ve el motivo hasta volver a abrir Ajustes.
  - Reproducción: navegar a `/?gmail=error` con sesión iniciada y observar que no hay mensaje de error visible antes de abrir Ajustes.
  - Corrección mínima sugerida: mostrar un aviso equivalente en la vista principal o reabrir/indicar que el detalle está en Ajustes.

## Seguimiento

- Sin hallazgos P0/P1 bloqueantes en el alcance revisado de R5/T8.
- Quedan abiertas las validaciones reales ya registradas en `HANDOFF.md` y `TASKS.md` (entrega Web Push con la app cerrada de T5, captura de un correo nuevo con Gmail real de T6, Android, Windows y alojamiento remoto).
