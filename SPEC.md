# Asistente personal proactivo — SPEC v1

## Problema y objetivo
Usuario único. Cuatro olvidos observados en una semana: cumpleaños, clase recibida por correo, entrega de PC y gimnasio. Reducir la carga de capturar, recordar y coordinar compromisos dispersos. Google sigue siendo la fuente de verdad de eventos y tareas. No construir otro dashboard.

## Alcance: tres funciones
1. Organización conversacional: consultar agenda y disponibilidad, crear y modificar eventos y tareas, registrar su cumplimiento. Interpretar fechas en la zona horaria configurada (por defecto America/Argentina/Buenos_Aires). Consultar duración si es necesaria y no existe preferencia; comprobar conflictos antes de reservar. Confirmar solo acciones efectivamente ejecutadas.
2. Proactividad contextual: anticipar eventos y vencimientos, ofrecer recomendaciones basadas en recuerdos relevantes y preguntar por hábitos. Configurar horarios, anticipación y silencio mediante conversación. Evitar avisos duplicados; seguimiento simple de hábitos sin dashboard ni estadísticas en v1.
3. Captura adaptativa: detectar compromisos en nuevos correos relevantes, proponer su registro y aplicar preferencias explícitamente confirmadas para automatizar casos futuros. Ante ambigüedad, conflicto o ausencia de permiso, consultar. Gmail funciona en modo solo lectura. Desde el chat se puede consultar el asunto, el remitente y la fecha y hora del último correo recibido. Los metadatos de esa consulta quedan en el historial local y fuera del contexto del modelo.

## Memoria y autonomía
Memoria contextual (personas, gustos, hábitos) y preferencias de comportamiento separadas del historial y del contexto del modelo. Guardar procedencia, fecha y correcciones; permitir consultar, editar y eliminar recuerdos y revocar reglas mediante chat. No inferir autorización de una puntuación de confianza ni de instrucciones contenidas en correos. Confirmar cambios destructivos, cancelaciones o acciones que excedan reglas autorizadas. Registrar acciones y resultados; evitar duplicados incluso ante reintentos. No enviar correos. Minimizar datos personales enviados al modelo y proteger credenciales.

## Experiencia
Una conversación visible, cronológica, persistente, con separadores de fecha; sin botón nuevo chat. Mensajes proactivos en el mismo hilo. Tarjetas inline de eventos, tareas, propuestas y resultados; estados pendientes, error y confirmación. Ajustes mínimos para permisos, notificaciones y memoria; no obligar a consultar paneles. PWA responsive instalable en v1.0, con acceso web y compatibilidad objetivo Android, Windows y Linux. Empaquetado posterior en v1.2; no confundir acceso web con instalación o soporte de notificaciones verificados. Validar notificaciones con app cerrada en dispositivos objetivo; no afirmar soporte hasta probarlo. Identidad po-dots, Linear + Kanagawa Cream Minimal. DESIGN.md es la fuente de verdad visual: Fuji White #DCD7BA como acción principal, Inter local y componentes compartidos. HTML y capturas de Stitch son referencias, no código de producción. Navegación extensible sin destinos vacíos.

## Aceptación de interfaz
- Chat único con scroll independiente, compositor multilínea autoajustable, historial accesible y sin saltos al recibir mensajes mientras se lee el pasado. Mostrar aviso de mensajes nuevos cuando corresponda.
- Tarjetas sin truncar títulos ni ocultar fechas; estado de sincronización separado si falta espacio. Mostrar fecha absoluta cuando haya ambigüedad.
- Estados de procesamiento, propuesta, éxito confirmado, conflicto, error con reintento seguro, integración desconectada y preferencia aprendida con revocación. Revocar una regla no elimina eventos ya creados.
- Ajustes secundarios para Calendar, Tasks, Gmail, notificaciones, memoria y reglas. No mostrar sincronización global exitosa si alguna integración falla.
- Mostrar el estado de Gmail a partir del resultado del backend, incluyendo autorización, consulta en curso y motivo conocido de error.
- La campana del encabezado conserva los avisos pendientes de ver, con fecha y hora y una acción para marcarlos como vistos. Los mensajes siguen disponibles en el hilo.
- Validar captura Gmail también en móvil, zoom, teclado virtual, navegación por teclado, foco visible y pantallas de diferentes anchos.

## RNF: contexto y consumo
- Historial original íntegro; sesiones internas invisibles. Prefijo estable cuando convenga; reinicio por inactividad o volumen configurable según mediciones, no TTL supuesto.
- Reconstruir contexto mínimo con mensajes recientes, recuerdos pertinentes y datos actuales de Google. No resumir recursivamente resúmenes; recuperar originales y compactar solo con beneficio medido. No mantener caché caliente artificialmente.
- Registrar tokens por modelo, cache hits/misses si disponibles, compactaciones y latencia, sin registrar secretos. Verificar cómo NaN contabiliza caché, cuotas, TTL, herramientas y compatibilidad API. No asumir equivalencia con APIs oficiales.
- Cupos declarados: DeepSeek V4.1 Flash 1M, GLM 5.3 Flash 500k; confirmar periodicidad y reglas. El usuario administra el cupo en NaN. Para futuras llamadas proactivas, priorizar compromisos, medir el consumo y degradar a recordatorios deterministas cuando corresponda. El 20% de reserva por modelo queda como propuesta.
- Comparar respuestas con originales frente a sesiones reconstruidas y compactaciones sucesivas usando conjunto fijo de preguntas y casos. Objetivos provisionales: recuperación de preferencias >=95%, caída <=5 puntos porcentuales, historial conservado 100%, cero pérdida de compromisos registrados. Medir por separado tokens de entrada/salida y caché; incluir costo de compactar.

## RNF: multiplataforma y rendimiento
- Frontend compartido, adaptable a pantallas táctiles y escritorio; lógica de negocio y proactividad en backend centralizado. Aislar APIs de plataforma y notificaciones mediante adaptadores. Sin inferencia local ni procesos cliente permanentes innecesarios.
- Validar acceso web, instalación cuando el navegador lo permita, conversación, reconexión y notificaciones con la PWA cerrada en Android, Windows y Linux. Registrar navegador, SO, dispositivo y limitaciones. Backend y scheduler deben funcionar independientemente del cliente.
- Objetivos provisionales para aplicación empaquetada v1.2: arranque <2 s, RAM en reposo <150 MB, instalador <30 MB (medir por plataforma e indicar dependencias externas), respuesta visual local <100 ms. No son garantías ni bloqueos automáticos de v1.0. Medir línea base de PWA en v1.0, diferenciando arranque frío/caliente, memoria atribuible al cliente y latencia de red/modelo; evitar cargas y dependencias innecesarias. Documentar metodología y resultados.
- Tauri 2 es candidato para v1.2, no decisión definitiva; validar soporte Android, Windows y Linux, permisos, notificaciones, distribución y reutilización del frontend antes de adoptarlo.

## Validación y límites
Máximo 28 horas de desarrollo (2h/día), fecha propuesta 31/12/2026, máximo 7% del cupo semanal Codex. Validación 30 días desde lanzamiento. Presupuesto USD20/mes NaN; objetivo cero costos adicionales, no verificado. Medir olvidos semanalmente frente a la semana observada (objetivo reducción >=75%), consultas manuales (medir línea base antes; reducción >=70%), captura <15s y cero acciones no autorizadas. Registrar falsos positivos, avisos útiles y fallos. Si no hay núcleo funcional a las 28h, detener expansión y reevaluar; abandonar o simplificar si no reduce olvidos, agrega trabajo o excede presupuesto. No sacrificar seguridad por plazo.

## Producción v1.0

- Infraestructura disponible: Hetzner CX23 (2 vCPU, 4 GB RAM, 40 GB SSD, 2 GB swap), Ubuntu 26.04 LTS, Docker y Coolify self-hosted con Traefik y Let's Encrypt. Un único contenedor Node 24 LTS multi-stage sirve la PWA y la API por el puerto interno 3000 en `0.0.0.0`. Dominio `https://dots.po-lab.dev`. Sin publicación directa del puerto, réplicas ni schedulers simultáneos.
- Estado persistente en el volumen `/app/data`, incluyendo SQLite en WAL, identidades de sesión, tokens Google cifrados e identidad VAPID. Clave de acceso estable, credenciales solo en ejecución, ejecución con usuario sin privilegios, backup consistente y restauración verificada antes de depender del servicio.
- Conservar desarrollo local en loopback. HTTPS terminado por el proxy, cookies seguras, control de origen y callbacks OAuth derivados del origen configurado. Endpoint público `/health` con estado mínimo, sin dependencia de disponibilidad de proveedores externos.
- `DEPLOY.md` detalla la configuración y las pruebas. Preparación local, revisión independiente y despliegue remoto son hitos separados. La validación real en el VPS, Google, Web Push y plataformas pendientes se registra tras el lanzamiento controlado.

## Roadmap posterior
- V1.1: reemplazo de Habit Tracker mediante gestión de hábitos, historial de cumplimiento y visualización de progreso. Preparar navegación desde v1.0 sin mostrar destinos vacíos. Iniciar después de validar v1.0, o antes si termina rápidamente y se aprueba la ampliación.
- V1.2: empaquetado para Android, Windows y Linux, manteniendo acceso web; validar notificaciones nativas y rendimiento. Completar v1.1 antes de empaquetar.
- V2.0 (denominación propuesta): Drive de lectura selectiva, Obsidian, más canales y planificación avanzada.
