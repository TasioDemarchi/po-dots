# Primer despliegue de po-dots · producción

## Arquitectura y estado

El commit base `5233e6aa7da92c051856f686533b46338b8d858a` contiene la V1.0 implementada con React/Vite PWA y Fastify. El backend sirve `dist/web` y la API desde el mismo origen; usa SQLite de Node y ejecuta los schedulers de avisos (cada 60 s) y Gmail (cada 120 s). Google, NaN y Web Push son servicios externos vía HTTPS. La conexión a Internet y el VPS deben permanecer disponibles para que la proactividad funcione con el cliente cerrado. T5/T6 aún tienen validaciones de proveedor pendientes (ver TASKS.md).

El Dockerfile usa Node 24 LTS sobre Debian slim, instala desde el lockfile, compila ambos componentes y elimina dependencias de desarrollo antes de copiar los artefactos a la imagen de ejecución. Arranca Node directamente, con UID/GID 1000 (`node`), sin Vite en ejecución. No requiere Docker Compose, otro servidor web ni un servicio de base de datos. Traefik termina TLS y reenvía HTTP al único contenedor.

## Coolify (VPS CX23)

Crear una Application desde **Public Repository** y elegir el servidor Hetzner existente. Aplicar estos valores después de que el bloque de preparación pase revisión y esté publicado en `main`.

| Campo | Valor |
|---|---|
| Repository | `https://github.com/TasioDemarchi/po-dots.git` |
| Branch | `main` |
| Build Pack | `Dockerfile` |
| Base Directory | `/` |
| Dockerfile Location | `/Dockerfile` |
| Build / Start commands | Dejar los overrides vacíos (los define el Dockerfile) |
| Ports Exposes | `3000` |
| Ports Mappings | Vacío |
| Domains | `https://dots.po-lab.dev` |
| Proxy | Traefik existente, certificado Let's Encrypt y redirección HTTP → HTTPS |
| Container naming | `Consistent name (no rolling updates)` |
| Replicas | `1` (sin Swarm) |
| Stop Grace Period | `60` segundos |
| Restart policy | `unless-stopped` |
| Automatic deployments / Preview Deployments | Desactivados para el primer lanzamiento |
| Build cache | Activado |
| Build arguments | `Managed manually in Dockerfile` si está disponible |
| Resource Limits / CPU limit | `1` |
| Resource Limits / Memory limit | `512m` |
| Resource Limits / Memory and swap limit | `768m` |

La versión instalada de Coolify puede nombrar de forma distinta los campos. Si falta la opción de nombre consistente, configurar un Custom Container Name fijo `po-dots` o detener la instancia anterior antes de cada despliegue. Se requiere reemplazo stop/start porque el scheduler, los estados OAuth en memoria y la recuperación de operaciones presuponen una sola instancia. No usar despliegues solapados, réplicas ni previews con el volumen de producción. Se acepta una breve interrupción al actualizar. [Dockerfile](https://coolify.io/docs/applications/builds/dockerfile), [actualizaciones](https://coolify.io/docs/applications/deployments/rolling-updates), [límites](https://coolify.io/docs/applications/configuration/resource-limits).

El límite de ejecución es una propuesta inicial para compartir los 4 GB de RAM con Coolify y Traefik. El proceso medido localmente con estos límites usó 31,91 MiB en reposo; revisar CPU/RAM/picos bajo carga en el VPS y espacio de imágenes y logs. El límite del contenedor no limita el build. Evitar builds concurrentes en el CX23.

## Environment Variables

Todas se cargan en producción como **Runtime disponible / Build time no disponible**. Usar valores literales, marcar los secretos como protegidos/locked cuando exista esa opción y ocultar sus valores en logs. Ninguna variable requiere prefijo `VITE_` ni debe incorporarse a un `ARG`, al frontend o al repositorio. [Variables](https://coolify.io/docs/applications/configuration/environment-variables).

| Variable | Valor exacto o procedencia |
|---|---|
| `NODE_ENV` | `production` |
| `PO_DOTS_HOST` | `0.0.0.0` |
| `PO_DOTS_PORT` | `3000` |
| `PO_DOTS_ORIGIN` | `https://dots.po-lab.dev` |
| `PO_DOTS_DB` | `/app/data/po-dots.db` |
| `PO_DOTS_TIME_ZONE` | `America/Argentina/Buenos_Aires` |
| `PO_DOTS_ACCESS_KEY` | **Secreto obligatorio**, generado con `openssl rand -hex 32` en una terminal privada |
| `GOOGLE_CLIENT_ID` | Client ID del cliente web OAuth de producción |
| `GOOGLE_CLIENT_SECRET` | **Secreto**, Client secret de ese mismo cliente |
| `PO_DOTS_LLM` | `nan` para activar el chat con NaN |
| `NAN_API_KEY` | **Secreto**, clave de NaN habilitada para los modelos de SPEC |
| `PO_DOTS_PUSH_SUBJECT` | `https://dots.po-lab.dev` |
| `PO_DOTS_CONTEXT_IDLE_MINUTES` | `60` |
| `PO_DOTS_CONTEXT_SESSION_CALLS` | `12` |
| `PO_DOTS_CONTEXT_BYTES` | `4096` |

Para una prueba sin proveedores, omitir juntas las variables Google y omitir `PO_DOTS_LLM` y `NAN_API_KEY`. `mock` solo se admite en `npm run dev`. Con `0.0.0.0`, arrancar exige un origen HTTPS explícito. El puerto interno es HTTP detrás de Traefik y las cookies Secure dependen del origen configurado. Mantener la clave de acceso estable en cada reinicio: también deriva la clave de cifrado de los refresh tokens OAuth y el HMAC de sesiones. Al cambiarla habrá que iniciar sesión y reconectar Google/Gmail. Guardar una copia segura separada de la base.

## Persistent Storage

| Campo | Valor |
|---|---|
| Tipo | Volume Mount (volumen Docker administrado) |
| Name | `po-dots-data` |
| Source Path | Vacío |
| Destination Path | `/app/data` |
| Add suffix for PR deployments | Activado (aunque previews estén desactivados) |

El directorio recién creado en la imagen tiene permisos `0700` y propietario UID/GID 1000. La base se abre con `0600` y WAL. Un volumen Docker nuevo conserva los permisos iniciales. Si se reutiliza un volumen, asegurar acceso de escritura de UID/GID 1000 a todo el directorio antes del inicio. Coolify añade su prefijo al nombre real del volumen; conservar el mismo recurso y volumen en los redeploys.

El volumen conserva la base, sus archivos `-wal`/`-shm`, historial, sesiones, memoria, reglas, operaciones y auditoría, métricas, cursores Gmail, avisos, hábitos, suscripciones e identidad VAPID. Google y Gmail guardan refresh tokens cifrados con AES-256-GCM en SQLite. El historial y el resto de la base requieren protección del volumen y de los backups; el cifrado de tokens no cifra SQLite completo. No montar solo `po-dots.db` ni compartir el volumen con otra aplicación.

Para el primer lanzamiento se propone iniciar con una base vacía, conectar Google en producción y registrar las nuevas suscripciones de notificación desde el dominio. Si se desea trasladar el historial local, planificar una copia consistente con el servicio local detenido; mantener la clave original para descifrar tokens y reconectar con el cliente OAuth de producción. Desregistrar suscripciones de desarrollo y evitar schedulers activos contra la misma cuenta durante el traslado. No copiar `.env` ni `.data` al contexto Docker.

### Backups y restauración

- Configurar un backup diario del volumen con la aplicación detenida durante la copia (o utilizar un backup consistente mediante SQLite), por ejemplo retención inicial de 7 días y una copia cifrada fuera del VPS. Mantener a salvo las variables secretas por separado. No confiar en un snapshot tomado a mitad de una escritura WAL.
- Antes de actualizar, obtener una copia consistente y registrar el commit y nombre real del volumen. Mantener desactivada la eliminación automática de volúmenes sin uso.
- Para restaurar, detener po-dots, restaurar los archivos en el volumen con UID/GID 1000 y permisos `0700`/`0600`, conservar la clave y el cliente OAuth correspondientes al backup, comprobar integridad SQLite y arrancar el commit compatible. Probar la restauración en un volumen separado y sin conexión externa antes de depender de ella. Verificar SQLite con `PRAGMA integrity_check` y confirmar el historial, sin iniciar el scheduler de producción contra cuentas ni dispositivos reales.
- Si falla una actualización, conservar el volumen y los secretos. Volver al commit conocido compatible con su esquema o restaurar su backup si corresponde, teniendo en cuenta las acciones ya ejecutadas en Google.

[Volúmenes y backups de Coolify](https://coolify.io/docs/core/persistent-storage/storage-mounts/volume-mounts).

## Health check

Mantener desactivada la sobreescritura del health check en el dashboard: el Dockerfile contiene el chequeo nativo y usa Node sin instalar curl. La aplicación arranca después de abrir SQLite y crear sus tablas. El chequeo verifica que HTTP responde; no consulta Google, NaN ni Web Push y no revela credenciales, estado detallado de integración ni datos personales.

| Parámetro | Valor |
|---|---|
| Endpoint | `GET /health` |
| URL interna | `http://127.0.0.1:3000/health` |
| Respuesta | HTTP `200`, `{"status":"ok"}`, `Cache-Control: no-store` |
| Interval | 30 s |
| Timeout | 5 s |
| Start period | 15 s |
| Retries | 3 |

En versiones de Coolify que requieran Healthcheck explícito usar `CMD` con `node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))"` y los mismos tiempos. [Health checks](https://coolify.io/docs/applications/configuration/health-checks).

## Google Cloud Console

1. Crear un proyecto OAuth de producción separado del proyecto local. Habilitar Google Calendar API, Google Tasks API y Gmail API. En Google Auth Platform configurar Branding con nombre `po-dots`, correo de soporte y contacto propio, y dominio autorizado `po-lab.dev` donde se solicite.
2. En Audience elegir **Personal** si aparece y la cuenta creadora es la única que usará po-dots. Este modo está limitado al creador y evita el vencimiento de prueba; es una elección permanente del proyecto. Si no está disponible, usar External, agregar exclusivamente la cuenta propia como test user durante la prueba y evaluar el lanzamiento **In production** para evitar la caducidad a 7 días de los permisos solicitados. Gmail `readonly` es un scope restringido; respetar el proceso de verificación que indique Google y las restricciones de Workspace. Las excepciones de uso personal/limitado dependen del tipo de aplicación. [Audience](https://support.google.com/cloud/answer/15549945), [excepciones](https://support.google.com/cloud/answer/13464323), [scopes Gmail](https://developers.google.com/workspace/gmail/api/auth/scopes).
3. En Data Access declarar los scopes que solicita el código:

   - `https://www.googleapis.com/auth/calendar.events.owned`
   - `https://www.googleapis.com/auth/calendar.events.freebusy`
   - `https://www.googleapis.com/auth/tasks`
   - `https://www.googleapis.com/auth/gmail.readonly`

4. En Clients crear un cliente **Web application** llamado `po-dots-production`. En Authorized JavaScript origins dejar vacío (el intercambio OAuth ocurre en el servidor). En Authorized redirect URIs agregar exactamente estas dos entradas:

   - `https://dots.po-lab.dev/callback`
   - `https://dots.po-lab.dev/callback/gmail`

   Sin barra final, sin puerto y con HTTPS. El backend genera esas URI desde `PO_DOTS_ORIGIN`. Para el cliente de desarrollo mantener las URI localhost según el modo usado (por ejemplo `http://localhost:5173/callback`, `http://localhost:5173/callback/gmail` o `http://localhost:3000/callback`, `http://localhost:3000/callback/gmail`). [OAuth Web Server](https://developers.google.com/identity/protocols/oauth2/web-server).
5. Cargar Client ID/Secret en Coolify como variables de ejecución. Después de validar TLS, iniciar sesión en po-dots y conectar Calendar/Tasks y Gmail desde Ajustes. Confirmar la cuenta y los permisos en Google. La autorización usa estado de un solo uso, PKCE S256, cookie de navegador y sesión vigente; los refresh tokens se solicitan con acceso offline. Completar las pruebas T5/T6 después del lanzamiento controlado.

## Seguridad y puesta en marcha

Antes de publicar `main` y activar el dominio:

- Revisar con Antigravity este bloque y resolver P0/P1. Comprobar que no hay secretos ni datos privados en ningún commit o imagen a publicar. `.gitignore` y `.dockerignore` cubren los archivos locales de entorno, base y credenciales. Solo se copian fuentes y archivos de compilación explícitos; no incluir credenciales en `public/` ni en código fuente.
- DNS `dots.po-lab.dev` apuntando a la IP del VPS, certificado válido, HTTP redirigido a HTTPS. Dejar 3000 sin publicar en el host; el único acceso externo a la app pasa por Traefik. Restringir administración de Coolify, Docker y backups. No habilitar access logs con query strings OAuth, headers Cookie/Authorization ni cuerpos de solicitudes.
- El shell PWA y `/health` son públicos. Las rutas `/api/*` exigen sesión (salvo login), las mutaciones validan el Origin exacto y los callbacks requieren estado, cookie y sesión. La sesión tiene HttpOnly, Secure con HTTPS y SameSite Strict; HSTS y CSP están definidos por el servidor. El login aplica comparación de tiempo constante y bloqueo global temporal tras cinco errores en 15 minutos. Este límite global puede bloquear temporalmente el acceso legítimo ante abuso; revisar disponibilidad y mitigación en el proxy si se observa.
- En el primer despliegue, confirmar contenedor healthy, un único proceso y ausencia de errores SQLite. Desde una ventana privada, `curl -fsS https://dots.po-lab.dev/health` debe mostrar únicamente `{"status":"ok"}`, `curl -i https://dots.po-lab.dev/api/chat` debe responder `401` y HTTP debe redirigir a HTTPS. Validar navegador real, login/logout, callbacks, sesión revocada, cookies HTTPS y reconexión Google. Verificar la persistencia tras recrear el contenedor con el mismo volumen y que los avisos se sigan ejecutando con el navegador cerrado. No interpretar una respuesta healthy como confirmación de los proveedores.

## Validación local reproducible

No se necesita configurar `.env` ni utilizar cuentas reales. El smoke test crea y retira su propio contenedor y volumen efímeros con puerto local asignado automáticamente; envía Origin de producción y transporta manualmente la cookie Secure sobre loopback para simular el tramo interno de Traefik. No prueba el TLS de Traefik ni intercambia códigos reales de Google.

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
npm audit --omit=dev --audit-level=high
docker build -t po-dots:production-local .
node tests/container-smoke.mjs po-dots:production-local
```

Resultados del 18/12/2026: 29 pruebas unitarias/de integración, E2E Chromium en Linux, lint, tipos, build, auditoría de npm (0 vulnerabilidades reportadas), build Docker y smoke test aprobados. Imagen de 372.905.640 bytes según Docker, Node 24.24.0; consumo observado 31,91 MiB y CPU 0,01% en reposo con 512 MiB de límite. Se verificaron reinicio, volumen, permisos, identidad VAPID, autenticación y callbacks. Los tests con OAuth simulado confirmaron persistencia de ambos refresh tokens cifrados y renovación con la misma clave tras reabrir SQLite. Ver evidencias y limitaciones en HANDOFF.md.

En desarrollo local continúan `npm run dev` y `npm start` con sus valores loopback y `.env` habitual. El Dockerfile configura la escucha externa y el directorio persistente solamente dentro del contenedor.
