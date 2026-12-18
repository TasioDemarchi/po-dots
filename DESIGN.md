# po-dots — Kanagawa Cream Minimal

Referencia visual definitiva V1.0. Inspiración Linear y Kanagawa. Las capturas y HTML de Stitch son ilustrativos; este documento prevalece sobre sus valores y comportamientos. No ampliar el alcance de SPEC.md.

## Tokens únicos

| Token | Valor | Uso |
|---|---|---|
| background | #1F1F28 | Lienzo y encabezado |
| surface | #2A2A37 | Tarjetas, compositor, mensajes del usuario |
| primary | #DCD7BA | Fuji White: texto y acción principal |
| primary-hover | #C8C093 | Hover y énfasis secundario |
| muted | #9E9B93 | Metadatos y texto secundario |
| border | #363646 | Separadores estructurales |
| success | #98BB6C | Éxito confirmado |
| warning | #E6C384 | Conflicto o advertencia |
| error | #FFB4AB | Error |

Texto sobre botones primarios: background. No introducir otros colores dominantes. No depender solo del color para estados. Verificar contraste WCAG AA (4.5:1 texto normal, 3:1 texto grande y controles relevantes); reforzar contornos de controles y foco con primary-hover cuando el borde sutil sea insuficiente.

## Tipografía y geometría
Inter local, fallback system-ui sans-serif. Cuerpo 14–16 px / 1.5; compositor 16 px; título 20 px / 28 px; metadatos 12–13 px / 1.5. Pesos 400, 500, 600. Horas con cifras tabulares. Escala de espacio 4, 8, 12, 16, 24, 32 px. Radio de botones 4–8 px, tarjetas y burbujas 8 px. Sin gradientes, blur, sombras pesadas ni animaciones ornamentales.

## Layout compartido
Encabezado mínimo con icono de estrellas, po-dots, estado de integraciones, campana de avisos y ajustes. La campana muestra un contador cuando hay avisos pendientes y abre una lista con el texto y la fecha completa de cada aviso y una acción para marcar los avisos mostrados como vistos. Mismo icono y estilo en todos los tamaños. Chat único, sin sidebar de conversaciones ni nuevo chat. Columna centrada de máximo 800 px, márgenes fluidos de 16–24 px. Encabezado y compositor fuera del área de scroll; chat ocupa el espacio restante. No fijar dimensiones del viewport. Referencias 1440×900 y 390×844; probar también 320 y 768 px. Respetar safe areas, teclado virtual, zoom y escalado. Controles táctiles de al menos 44×44 px. Navegación preparada para hábitos V1.1 sin destinos visibles vacíos.

## Conversación
Mensajes del usuario a la derecha, superficie oscura y texto Fuji White. Asistente a la izquierda, texto directo sobre fondo, avatar discreto de estrellas. Separadores cronológicos con líneas y texto muted. Espacio entre mensajes 16–24 px. Mostrar mensajes recientes al abrir; cargar historial anterior sin perder posición. Si se está leyendo el pasado, no forzar scroll al recibir mensajes: ofrecer acceso a mensajes nuevos. No mostrar sesiones internas ni compactaciones. Compositor multilínea autoajustable, botón enviar Fuji White, foco visible, estados de envío y error. Mantener borrador ante fallos. Enter y el botón envían el mensaje. Shift+Enter inserta un salto de línea.

## Tarjetas y estados
Tarjetas planas, borde sutil, padding 12–16 px, sin anidamiento innecesario. Títulos completos con salto de línea; estado debajo si falta ancho. Fecha, hora, duración cuando corresponda y fuente. Agenda compacta con filas y horas alineadas; distinguir tareas de eventos. Usar fecha absoluta si la relativa es ambigua.

| Estado | Presentación |
|---|---|
| Procesando | Texto discreto: Consultando tu disponibilidad… |
| Propuesta | Datos y acciones Agendar / Ignorar |
| Confirmado | Texto e icono de éxito solo tras respuesta real del proveedor |
| Conflicto | Advertencia y alternativa; no reservar sin autorización |
| Error | Explicar qué no ocurrió y ofrecer reintento seguro |
| Preferencia | Regla específica aprendida y acción Deshacer (revoca la regla, no eventos previos) |
| Desconectado | Identificar integración afectada y ofrecer reconexión |

Las propuestas de Gmail muestran fuente, título, fecha y hora, y acciones para agendar o ignorar. Si faltan datos, el chat permite completarlos antes de confirmar. El permiso automático se confirma para el tipo de compromiso, el curso y el remitente autenticado. La consulta del último correo muestra asunto, remitente, fecha y hora en el hilo. Los estados históricos reflejan el resultado de la operación y evitan repetir acciones completadas.

## Ajustes secundarios
Calendar, Tasks y Gmail muestran su estado y permiten conectar o reconectar cada integración. Gmail muestra la autorización, la consulta en curso, la última sincronización completa o el motivo conocido de error. Notificaciones permite configurar horarios y silencio. Memoria y preferencias permite consultar, corregir y eliminar recuerdos y revocar reglas. Español argentino natural en toda la interfaz.

## Validación
Probar tres flujos de SPEC en escritorio y móvil, títulos largos, errores, conflictos, Gmail, reglas, teclado virtual, zoom, foco, scroll largo y reconexión. Medir rendimiento real; no inferirlo de capturas. Recursos locales, componentes compartidos, estilos compilados, sin CDN ni scripts de simulación de Stitch.

## Después
V1.1 hábitos y progreso; V1.2 empaquetado Android, Windows y Linux manteniendo web. Sin pantallas de hábitos, calendarios independientes ni dashboards en V1.0.
