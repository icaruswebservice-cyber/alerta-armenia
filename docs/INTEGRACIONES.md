# Integraciones externas: disponibilidad real y configuración

Verificado en la documentación oficial de cada proveedor el 4 de diciembre de 2026. Estas condiciones cambian:
revíselas antes de depender de ellas.

| Servicio | ¿Disponible para esta app? | Estado en el código |
|---|---|---|
| WhatsApp Cloud API (número dedicado) | **Sí** | Implementado y probado (webhook con firma) |
| WhatsApp Groups API | **Sí, con condiciones** (solo grupos creados por su número; cuenta OBA) | Implementado (`group_id` del webhook) |
| Leer grupos de WhatsApp existentes | **No** (no existe API oficial; el scraping viola los términos) | No implementado, a propósito |
| Telegram Bot API | **Sí** | Implementado y probado |
| Webhooks genéricos | **Sí** | Implementado y probado |
| Google Geocoding / Routes / Maps SDK | **Sí**, con facturación activa | Implementado (llamadas simuladas en pruebas) |
| Waze Data Feed (Waze for Cities) | **Solo entidades públicas u operadores viales** | Lector listo; falta el convenio |
| Uber | **No aporta**: no hay API de tráfico ni de vehículos | No implementado |
| OpenAI / Gemini | **Sí**, con clave de pago | Implementado (llamadas simuladas en pruebas) |
| OpenStreetMap Nominatim | Sí, máx. 1 solicitud/s, sin uso masivo | Implementado como respaldo |

---

## 1. WhatsApp Business Platform

### Qué permite y qué no
- **Cloud API (1:1):** cualquier persona puede escribir o **reenviar** mensajes al número de empresa, y Meta los
  entrega por webhook. Es la vía principal de Alerta Armenia: los administradores o miembros de los grupos
  existentes reenvían los reportes al número dedicado. Recibir mensajes no tiene costo por mensaje.
- **Groups API:** solo para grupos **creados por su número de empresa** mediante la API. Requisitos: cuenta
  **Official Business Account (OBA)**; los participantes entran solo con enlace de invitación (la empresa no puede
  agregarlos). Los mensajes llegan por el mismo webhook con el campo `group_id`.
  ([Get started](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/get-started/),
  [Webhook de grupo](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/group/),
  [Gestión de grupos](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/reference/))
- **No es posible** conectar los grupos de WhatsApp que ya existen y fueron creados por otras personas. Las
  herramientas que lo hacen usan sesiones de WhatsApp Web no autorizadas (riesgo de bloqueo del número y de
  incumplimiento de términos). Este proyecto **no** las usa.

### Estrategia recomendada para los grupos existentes de Armenia
1. Número dedicado "Alerta Armenia Reportes": se pide a los administradores de cada grupo que reenvíen los avisos
   viales (un toque en WhatsApp). Cada remitente se seudonimiza; si dos grupos reenvían lo mismo, se agrupa.
2. Si obtiene la OBA: cree sus propios grupos por zona (Norte, Centro, Sur, Vía al aeropuerto…) con la Groups API.
3. Pin de ubicación: si el remitente comparte su ubicación de WhatsApp, se usa ese punto exacto (dato real).
4. Respaldo: el panel permite pegar un mensaje copiado de un grupo ("Mensajes e IA" → Procesar).

### Configuración
1. Cree una app en [developers.facebook.com](https://developers.facebook.com) → producto WhatsApp; registre el número.
2. En WhatsApp → Configuración → Webhook:
   - URL: `https://SU-DOMINIO/webhooks/whatsapp`
   - Token de verificación: el valor de `WHATSAPP_VERIFY_TOKEN`.
   - Suscríbase al campo `messages`.
3. Copie la *Clave secreta de la app* en `WHATSAPP_APP_SECRET` (se usa para validar `X-Hub-Signature-256`;
   sin ella todo mensaje se rechaza).
4. Al llegar el primer mensaje, la fuente aparece en el panel como **inactiva**. Actívela y póngale nombre.

## 2. Telegram
1. Cree un bot con @BotFather. Desactive el modo privacidad (`/setprivacy` → Disable) o hágalo administrador del
   grupo; si no, el bot solo ve comandos.
2. En el panel → Fuentes → Agregar fuente tipo "Telegram". Copie el token que aparece una sola vez.
3. Registre el webhook:
   ```bash
   curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
     -d url="https://SU-DOMINIO/webhooks/telegram/<ID_FUENTE>" -d secret_token="<TOKEN_DEL_PANEL>"
   ```
4. Cada grupo donde esté el bot aparece como sub-fuente inactiva para aprobar.

## 3. Webhooks genéricos (n8n, Zapier, proveedores autorizados)
`POST /webhooks/generic/<ID_FUENTE>` con `Authorization: Bearer <token>` y cuerpo
`{"text": "...", "external_id": "opcional", "sender": "opcional", "sent_at": "ISO opcional", "lat": .., "lon": ..}`.

## 4. Google Maps Platform
- **Servidor** (`GOOGLE_MAPS_API_KEY`): Geocoding API y Routes API (`computeRoutes`, Essentials,
  `TRAFFIC_UNAWARE`). Ambas con 10.000 llamadas gratis al mes y luego US$5 por 1.000 en el primer tramo
  ([precios](https://developers.google.com/maps/billing-and-pricing/pricing)). El servidor cachea resultados y
  limita las consultas por usuario.
- **App** (`GOOGLE_MAPS_MOBILE_KEY`): Maps SDK for Android/iOS, sin cargo por uso. Restrinja la clave por paquete
  `co.alertaarmenia.app` + SHA-1 (Android) y bundle id (iOS).
- Roads API no se usa por ahora: la distancia por carretera de Routes API ya resuelve el caso "misma zona, otra
  vía". Queda como mejora (snap-to-road para trazas).
- Sin clave: geocodificación con Nominatim y distancia en línea recta + filtro de rumbo.
- **Navegación paso a paso** (`GET /geo/route`): la misma clave de servidor con Routes API `computeRoutes`,
  pidiendo `legs.steps.navigationInstructions` y la polilínea. Con `ROUTES_TRAFFIC_AWARE=true` (por defecto) usa
  `routingPreference=TRAFFIC_AWARE`: tiempos con el tráfico real de Google, pero se factura como
  **Compute Routes Pro** ([SKU](https://developers.google.com/maps/billing-and-pricing/sku-details/routes)).
  Pedir tráfico por tramo de la polilínea sería Enterprise y no se usa. El servidor añade los reportes viales que
  quedan a ≤ 60 m de la ruta. La app guía con voz, recalcula al desviarse (3 lecturas fuera, máx. cada 20 s) y
  mantiene la pantalla encendida. Sin clave, la app ofrece abrir el destino en Google Maps o Waze con sus
  enlaces oficiales (`google.com/maps/dir/?api=1` y `waze.com/ul`).
- **Mapa de PC** (`GOOGLE_MAPS_BROWSER_KEY`): Maps JavaScript API + Places API (New) + Geolocation API.

## 4b. Noticias de tránsito (RSS de medios)
- Se leen **solo los feeds RSS públicos** que los medios publican para ese fin (titular, resumen y enlace); no se
  descargan ni copian las páginas. Verificado el 2026-12-05: `https://cronicadelquindio.com/feed/` (Crónica del
  Quindío, RSS 2.0, actualizado a diario). Se configuran en `NEWS_FEEDS="Nombre|https://…,Otro|https://…"`.
- Filtro: vocabulario vial **y** un lugar del Quindío. Las notas de las últimas `NEWS_MAX_AGE_HOURS` (6 h) pasan
  por la misma IA que los mensajes: solo generan alerta si dicen un lugar concreto (misma regla de "no inventar
  coordenadas"). Las más viejas solo se listan. Varias notas del mismo medio cuentan como **una** fuente, con
  confiabilidad 0,5, así que una nota sola no "confirma" un incidente.
- La app y el PC muestran la lista "Noticias de tránsito" con el medio, la hora y el enlace a la nota original.
- Cuentas oficiales (Secretaría de Tránsito en X/Facebook): no tienen API gratuita de lectura; si la entidad
  publica un RSS o firma convenio, se agrega igual que un medio.

## 5. Waze for Cities
- Solo pueden inscribirse **entidades de gobierno u operadores viales**
  ([requisitos](https://support.google.com/waze/partners/answer/10453062?hl=en)). Una app privada no puede
  acceder directamente.
- Camino: proponer a la Secretaría de Tránsito y Transporte de Armenia (o a la Gobernación) que se inscriba y
  comparta el enlace del feed con este proyecto bajo un convenio de intercambio de datos.
- El feed (JSON, se actualiza cada 2 minutos, hasta 5.000 eventos) se obtiene en Partner Hub → Toolbox → Waze
  Data Feed ([documentación](https://support.google.com/waze/partners/answer/10618035?hl=en)). Configure
  `WAZE_FEED_URL` y el worker lo leerá. La atribución "Datos de Waze" ya se muestra en el detalle del incidente.
- No se usan endpoints privados ni no documentados de Waze.

## 6. Uber
La API pública de Uber es la de viajes (productos, precios estimados, solicitar viajes); las ubicaciones solo
existen durante un viaje activo del propio usuario ([FAQ](https://developer.uber.com/docs/faq)). No hay datos de
tráfico ni de vehículos de terceros, así que no se integra.

## 7. IA (OpenAI o Gemini)
- `AI_PROVIDER=openai` → Chat Completions con salida JSON estricta (`json_schema`). Modelo por defecto `gpt-5-mini`.
- `AI_PROVIDER=gemini` → `generateContent` con `responseMimeType: application/json`. Modelo por defecto
  `gemini-3.5-flash-lite` (Google recomienda la familia 3.5 para proyectos nuevos).
- Con cualquiera de los dos, el diccionario local filtra antes los saludos y mensajes sin vocabulario vial
  (ahorra llamadas) y sirve de respaldo si la API falla.
- **Pendiente con clave real:** las pruebas automáticas simulan las respuestas de OpenAI/Gemini. Antes de
  producción, ejecute un lote de mensajes reales anonimizados y revise el panel "Mensajes e IA".
