# Alerta Armenia: arquitectura técnica

## 1. Visión general

```
  Fuentes externas                       Backend (FastAPI, Python 3.12+)                 Clientes
 ┌─────────────────────┐   webhook   ┌───────────────────────────────────────┐   REST   ┌──────────────────┐
 │ WhatsApp Cloud API  │────────────▶│ /webhooks/whatsapp  (firma HMAC Meta) │◀────────▶│ App móvil Expo   │
 │ (número dedicado y  │             │ /webhooks/telegram/{id} (secret token)│   WS     │ (React Native,   │
 │  grupos propios)    │             │ /webhooks/generic/{id} (Bearer)       │─────────▶│  TypeScript)     │
 ├─────────────────────┤             │                                       │          │ - mapa + GPS     │
 │ Telegram Bot API    │────────────▶│   inbound_messages (cola en Postgres) │          │ - motor de alertas│
 ├─────────────────────┤             │            │                          │          │   (local, 2º plano)│
 │ Webhooks genéricos  │────────────▶│            ▼                          │          │ - voz/sonido/vibr.│
 ├─────────────────────┤   polling   │   Worker asíncrono                    │          └──────────────────┘
 │ Waze Data Feed      │◀────────────│   1. IA: clasificar + extraer (JSON)  │
 │ (requiere convenio) │             │      OpenAI │ Gemini │ reglas locales │          ┌──────────────────┐
 └─────────────────────┘             │   2. Geocodificar (Google │ Nominatim)│   REST   │ Panel admin      │
                                     │   3. Validar: duplicados, geo, tiempo │◀────────▶│ (React + Vite)   │
 Google Maps Platform ◀──────────────│   4. Agrupar en incidentes + puntaje  │          │ fuentes, reportes│
 (Geocoding, Routes,  proxy servidor │   5. Caducidad automática             │          │ IA, usuarios     │
  Roads) — la clave nunca va a la app└───────────────────────────────────────┘          └──────────────────┘
                                                  │
                                     PostgreSQL 16 + PostGIS   ·   Redis (rate‑limit, pub/sub WS entre réplicas)
```

## 2. Decisiones y justificación

| Área | Elección | Por qué |
|---|---|---|
| Backend | **FastAPI (Python)** | El núcleo diferenciador es NLP/IA y geoprocesamiento; Python tiene el mejor ecosistema. FastAPI da REST + WebSockets + validación (Pydantic) y documentación OpenAPI automática en `/docs`. |
| Base de datos | **PostgreSQL + PostGIS** | Consultas `ST_DWithin` sobre `geography` para "incidentes a menos de X m", agrupación de duplicados y futuras zonas/municipios. |
| Cola de mensajes | **Tabla `inbound_messages` + `FOR UPDATE SKIP LOCKED`** | Persistente, transaccional y sin infraestructura extra. Redis se usa solo donde aporta (límites de tasa, pub/sub). Se puede migrar a Redis Streams/SQS sin cambiar la API. |
| Tiempo real | **WebSocket `/ws/incidents`** | La app recibe altas/cambios/caducidades al instante; el motor de alertas en el teléfono decide qué notificar. |
| Motor de alertas | **En el dispositivo** | Debe funcionar en segundo plano y con mala señal; el teléfono conoce su GPS y rumbo sin enviarlo continuamente al servidor (privacidad + batería). El servidor solo da distancia por ruta cuando se pide. |
| IA | **Proveedor intercambiable: OpenAI, Gemini o reglas locales** | Salida JSON estructurada validada con Pydantic. El analizador de reglas (diccionario de jerga y lugares de Armenia) funciona sin clave, filtra ruido antes de gastar API y sirve de respaldo si la IA falla. |
| Ubicación | **Nunca se inventan coordenadas** | La IA devuelve texto de ubicación + nivel de precisión. Solo `exacta`/`referencia` se geocodifican a un punto; `via`/`zona` quedan como "ubicación incierta" y no disparan alertas por proximidad. |
| Móvil | **Expo (React Native) + TypeScript**, `react-native-maps` (Google en Android), `expo-location` + `expo-task-manager` (Foreground Service en Android), `expo-notifications`, `expo-speech`, `expo-haptics` | Lo que pediste; requiere *development build* (no Expo Go) para ubicación en segundo plano. |
| Panel admin | **React + Vite + TypeScript**, mapa Leaflet/OSM | SPA ligera, desplegable como estáticos. |

## 3. Modelo de datos (resumen)

- `cities`: ciudad/municipio con bbox (preparado para Quindío y Colombia).
- `users`: email, hash de contraseña (bcrypt), rol (`user`, `moderator`, `admin`), bloqueado, reputación.
- `sources`: tipo (`whatsapp`, `telegram`, `webhook`, `manual`, `waze`), identificador externo, activo, token (hash), confiabilidad, último mensaje, contadores, estado de conexión.
- `inbound_messages`: texto mínimo, remitente **seudonimizado (HMAC)**, estado de procesamiento, salida de la IA, costo estimado. El texto se purga a los N días.
- `incidents`: evento agrupado (lo que se ve en el mapa): categoría, punto PostGIS, precisión, dirección, vía, confianza, estado, nº de fuentes, vence_en.
- `reports`: cada aporte individual (mensaje, usuario, admin, Waze) vinculado a un incidente.
- `votes`: `sigue_activo`, `ya_no_esta`, `incorrecto`, `ubicacion_equivocada` (uno por usuario e incidente).
- `audit_log`: acciones de administración.

## 4. Ciclo de vida de un incidente

`pendiente_revision` (ubicación incierta) → `activo` → `confirmado` (≥3 fuentes distintas o moderador) → `posiblemente_activo` (pasó el 60 % de su vida sin confirmaciones) → `vencido` (caducidad por categoría o votos "ya no está") / `rechazado` (moderador o votos "incorrecto").

Vida por defecto: operativo 90 min · accidente 2 h · congestión 45 min · vehículo detenido 1 h · peligro 3 h · cierre 6 h · obra 7 días. Cada confirmación extiende la vida.

## 5. Árbol de carpetas

```
alerta-armenia/
├── README.md                  cómo ejecutar todo
├── .env.example               todas las variables (sin claves reales)
├── docker-compose.yml         postgres+postgis, redis, api, worker, admin
├── scripts/e2e_smoke.py       prueba de extremo a extremo contra un backend en ejecución
├── docs/
│   ├── ARQUITECTURA.md        este documento
│   ├── INTEGRACIONES.md       disponibilidad real de cada API, verificada, con fuentes
│   ├── PRIVACIDAD.md          política de privacidad (Ley 1581 de 2012)
│   └── PRUEBAS.md             qué se probó y cómo
├── backend/
│   ├── Dockerfile, requirements.txt, pytest.ini
│   ├── app/
│   │   ├── main.py            app FastAPI, CORS, routers, arranque
│   │   ├── config.py          configuración desde variables de entorno
│   │   ├── db.py, models.py, schemas.py
│   │   ├── security.py        JWT, contraseñas, roles
│   │   ├── ratelimit.py       límites por usuario/IP (Redis o memoria)
│   │   ├── realtime.py        difusión WebSocket (+ Redis pub/sub)
│   │   ├── worker.py          procesa la cola, caducidad, purga, Waze
│   │   ├── seed.py            crea ciudad Armenia y admin inicial
│   │   ├── api/               auth, incidents, reports, sources, webhooks, admin, geo, ws
│   │   ├── services/
│   │   │   ├── ai/            rules.py (jerga local), openai_provider.py, gemini_provider.py, prompt.py
│   │   │   ├── geocoding.py   Google Geocoding → Nominatim → incierto
│   │   │   ├── routing.py     distancia por ruta (Google Routes) con caché
│   │   │   ├── validation.py  duplicados, puntaje, estados, caducidad
│   │   │   └── ingestion.py   mensaje → IA → geocodificación → incidente
│   │   ├── integrations/      whatsapp.py, telegram.py, waze.py
│   │   └── data/gazetteer_armenia.json  alias locales → texto geocodificable
│   └── tests/
├── mobile/                    Expo + TypeScript
│   ├── app.config.ts, eas.json, package.json
│   └── src/
│       ├── app/               pantallas (Expo Router): mapa, reportar, detalle, ajustes, cuenta, privacidad
│       ├── alerts/            engine.ts (puro, probado), cycle.ts, background.ts, notifier.ts
│       ├── api/, store/, components/, theme.ts
└── admin/                     React + Vite
    └── src/pages/             Resumen, Fuentes, Mensajes/IA, Reportes, Usuarios
```

## 6. Plan por fases

1. **Arquitectura y estructura**: carpetas, backend, base de datos, docker-compose, `.env.example`.
2. **Motor de reportes** (antes que la app, porque la app lo consume): fuentes múltiples, webhooks, IA, geocodificación, validación, caducidad.
3. **Motor de alertas**: cálculo de distancias, alertas progresivas, filtro de rumbo y de vía, antirepetición.
4. **App móvil**: mapa oscuro, GPS, reportes, notificaciones, voz, segundo plano.
5. **Panel administrativo**.
6. **Pruebas y documentación**: pruebas automáticas por fase y guía de despliegue.
