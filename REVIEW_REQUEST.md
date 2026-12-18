# Pedido vigente de revisión independiente para Antigravity · R6

Revisá exclusivamente la preparación del primer despliegue de producción de po-dots (T8, ampliación autorizada del 18/12). Aplicá `REVIEWER.md` y contrastá `DEPLOY.md`, la sección Producción v1.0 de `SPEC.md`, `TASKS.md` y la evidencia R6 de `HANDOFF.md`.

## Rango

Base Git `5233e6aa7da92c051856f686533b46338b8d858a` + cambios del árbol de trabajo sin commit. Incluí `git diff HEAD` y los cuatro archivos nuevos `.dockerignore`, `Dockerfile`, `DEPLOY.md`, `tests/container-smoke.mjs` (mostrados por `git ls-files --others --exclude-standard`). El pedido R5 conservado al final corresponde al snapshot anterior.

## Prioridades

1. Revisá que el Dockerfile compila desde el lockfile, conserva el arranque de desarrollo, ejecuta como usuario no root, escucha en `0.0.0.0:3000`, responde a SIGTERM y excluye secretos y datos locales de las capas y del bundle.
2. Comprobá que el volumen entero `/app/data` conserva SQLite WAL, sesiones, refresh tokens cifrados, historial e identidad Web Push al recrear el contenedor. Analizá los permisos, la clave estable y la configuración stop/start de Coolify para evitar schedulers concurrentes. Revisá la estrategia de backup y la recuperación.
3. Revisá la separación del puerto interno y HTTPS de Traefik, la autenticación, los controles de origen, los atributos de cookies, los callbacks HTTPS exactos y la configuración de Google Cloud para el usuario único. Verificá que `/health` solo expone el estado mínimo y que las rutas privadas permanecen protegidas.
4. Contrastá los pasos de `DEPLOY.md` con la infraestructura descrita: Coolify sobre VPS 2 vCPU/4 GB, aplicación Dockerfile única, ramas, storage, variables solo de runtime, recursos y health check. Priorizá hallazgos que impidan un primer lanzamiento seguro.

## Reproducción

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
npm audit --omit=dev --audit-level=high
docker build -t po-dots:production-local .
node tests/container-smoke.mjs po-dots:production-local
git diff --check
```

Usá datos ficticios. El smoke test crea y retira sus recursos Docker propios; no modifica la base local. No realices despliegues, commits ni acciones con cuentas reales. Si Docker o Chromium no están disponibles, registrá la limitación. Entregá `REVIEW.md` con el rango contrastado, pruebas ejecutadas, pendientes, hallazgos P0–P3 y veredicto explícito del bloque R6. El lanzamiento queda sujeto a la revisión y las comprobaciones del VPS. No repitas la revisión exhaustiva de R5.

---

## Pedido histórico R5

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
