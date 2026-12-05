# Alerta Armenia

Red de información vial en tiempo real para Armenia, Quindío: **GPS + mapa + reportes de grupos de WhatsApp y
Telegram + IA + reportes comunitarios + alertas automáticas por proximidad**.

- `backend/`: API FastAPI, worker de procesamiento, PostgreSQL/PostGIS, Redis.
- `mobile/`: app Expo (React Native + TypeScript) para conductores.
- `admin/`: app web/PC (React + Vite): abre en un **mapa en vivo** sin cuenta (tu ubicación, lugares de Google Maps si hay clave, tráfico y reportes viales); el **panel administrativo** es una sección aparte con inicio de sesión.
- `desktop/`: esa misma app para PC (Electron) con actualizaciones automáticas.
- `docs/`: [arquitectura](docs/ARQUITECTURA.md), [integraciones y límites reales](docs/INTEGRACIONES.md),
  [privacidad](docs/PRIVACIDAD.md), [pruebas](docs/PRUEBAS.md), [releases y actualizaciones](docs/RELEASES.md).

La app **no incluye datos de ejemplo**: el mapa se llena solo con reportes de fuentes conectadas y de usuarios.

## Descargas
Última versión: **https://github.com/icaruswebservice-cyber/alerta-armenia/releases/latest**
(Android `.apk`, Windows `.exe`, Linux `.AppImage`). Cada push a `main` publica una versión nueva y las apps
instaladas se actualizan solas: ver [docs/RELEASES.md](docs/RELEASES.md).

## 1. Requisitos
- Docker y Docker Compose (o Python 3.12+, PostgreSQL 16 con PostGIS 3 y Redis 7).
- Node.js 20+ para la app y el panel.
- Para el celular: cuenta de Expo (gratis) para compilar con EAS, o Android Studio / Xcode.

## 2. Poner en marcha el backend y el panel (Docker)
```bash
cp .env.example .env
# Complete al menos: JWT_SECRET, PSEUDONYM_SECRET, INITIAL_ADMIN_EMAIL, INITIAL_ADMIN_PASSWORD
docker compose up --build
```
- API y documentación interactiva: http://localhost:8000/docs
- Mapa: http://localhost:5173 (no necesita cuenta). Panel administrativo: botón **Admin**, con INITIAL_ADMIN_EMAIL / INITIAL_ADMIN_PASSWORD

Sin Docker:
```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
export $(grep -v '^#' ../.env | xargs)          # o defina DATABASE_URL, REDIS_URL, etc.
uvicorn app.main:app --reload                   # terminal 1
python -m app.worker                            # terminal 2
cd ../admin && npm install && npm run dev       # terminal 3 (VITE_API_URL=http://localhost:8000)
```

## 3. App móvil
La ubicación en segundo plano, el servicio en primer plano de Android y las notificaciones **no funcionan en Expo
Go**: hay que instalar un *development build*.
```bash
cd mobile
npm install
# Defina EXPO_PUBLIC_API_URL (URL de la API accesible desde el teléfono) y GOOGLE_MAPS_MOBILE_KEY
npx eas-cli@latest login
npx eas-cli@latest build --profile development --platform android   # instala el APK que genera
npx expo start --dev-client
```
Para un emulador Android con la API local use `EXPO_PUBLIC_API_URL=http://10.0.2.2:8000`. En un teléfono físico
use la IP de su PC en la red Wi-Fi o un túnel HTTPS.

## 4. Conectar fuentes
Siga [docs/INTEGRACIONES.md](docs/INTEGRACIONES.md): número dedicado de WhatsApp (Cloud API), grupos propios
(Groups API, si obtiene la cuenta oficial), bots de Telegram, webhooks genéricos y el feed de Waze cuando exista
un convenio con la Secretaría de Tránsito. Las fuentes nuevas aparecen **inactivas** en el panel hasta aprobarlas.

## 5. Pruebas
```bash
cd backend && pytest                      # necesita PostgreSQL+PostGIS; usa DATABASE_URL o la base alerta_test
cd mobile && npm test && npm run typecheck
cd admin && npm run build
python scripts/e2e_smoke.py               # contra un backend en ejecución (ver variables en el script)
```

## 6. Despliegue (resumen)
- **Base de datos:** PostgreSQL gestionado con PostGIS (Cloud SQL, RDS, Supabase, Neon…), con copias de seguridad
  diarias y retención de 7 a 30 días.
- **API y worker:** la misma imagen `backend/Dockerfile` (el worker con `python -m app.worker`) en Cloud Run,
  Render, Railway, Fly.io o una VM. El worker debe ser un proceso permanente (no escalar a cero).
- **Redis:** necesario si corre más de una réplica de la API (WebSockets y límites de tasa compartidos).
- **Panel:** `admin/Dockerfile` (Nginx) o cualquier hosting estático; restrinja el acceso (VPN o lista de IPs).
- **HTTPS obligatorio** (Meta y Telegram solo envían webhooks a HTTPS).
- `APP_ENV=production` impide arrancar con los secretos por defecto.
- Fotos: el volumen `media` local sirve para empezar; en producción, migre a almacenamiento de objetos.

## 7. Estructura de estados de un reporte
`ubicación incierta` → `activo` → `confirmado` (3 fuentes distintas o moderador) → `posiblemente activo` (sin
confirmaciones recientes) → `vencido`. Un moderador puede rechazarlo como falso. Detalle en
[docs/ARQUITECTURA.md](docs/ARQUITECTURA.md).
