# Pedido de revisión independiente para Antigravity · po-dots R5

Revisá T8 y las regresiones de integración que afecten a T5–T7. Aplicá `REVIEWER.md` y contrastá los criterios de `AGENTS.md`, `SPEC.md`, `DESIGN.md` y `TASKS.md` con la evidencia de la sección R5 de `HANDOFF.md`.

## Snapshot

- Base Git `440ca416b0fba826ccf239bf7731c95b27ec726f`.
- Diff `po-dots-R5.patch`, con archivos nuevos incluidos. Contiene los cambios de T5–T8 y las correcciones acumuladas sobre esa base.
- SHA-256 `23f445db1ae8b7ccd02b51f6f6ffd60379314001668ea9ed9a7400d5fbbecaea`.
- Este pedido se adjunta por separado. El árbol de trabajo de la entrega coincide con el parche, verificado con `git apply --reverse --check`.

## Prioridades

1. Verificá los tres recorridos con proveedores simulados. Agenda debe recuperar la respuesta perdida sin duplicar el evento y conservar sus datos en la tarjeta. El aviso debe persistir tras cerrar la app y reiniciar. Gmail debe permitir revisar, confirmar o ignorar la propuesta y revocar la regla por curso y remitente autenticado.
2. Revisá autenticación, origen de las mutaciones, alcance OAuth, separación de credenciales, revocación, deduplicación y exclusión de metadatos privados de Gmail del contexto de NaN. Verificá que los cambios de integración preserven el historial original y que una acción solo figure confirmada tras la respuesta del proveedor.
3. Comprobá el arranque compilado en loopback, la prueba PWA de Linux y el método de medición. Contrastá los anchos 320, 390, 768 y 1.440 px, foco, scroll, reconexión y ajustes. Priorizá regresiones que bloqueen el uso.

## Reproducción local

```sh
npm ci
npm test
npm run test:context
npm run typecheck
npm run lint
npm run build
npm run test:e2e
git diff --check
```

La prueba de navegador usa Chromium local y admite `PO_DOTS_BROWSER` para indicar su ejecutable. En Linux se puede incluir la instalación aislada de la PWA con `PO_DOTS_TEST_INSTALL=1 npm run test:e2e`. La evaluación local de contexto usa datos ficticios. Usá el modo normal de `test:context` para la revisión.

Los casos pendientes de validación real son Web Push con la app cerrada, la captura de un correo nuevo con Gmail real, Android, Windows y el alojamiento remoto. Los resultados de Linux y la evidencia simulada están en `HANDOFF.md`.

Entregá el resultado en `REVIEW.md`, con el rango o snapshot revisado, el veredicto y los hallazgos priorizados con evidencia y reproducción. Registrá qué pruebas ejecutaste y qué quedó pendiente. Mantené el código y las cuentas reales sin cambios durante la revisión.
