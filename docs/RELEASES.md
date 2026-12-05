# Releases y actualizaciones automáticas

Cada **push a `main`** ejecuta `.github/workflows/release.yml`:

1. Pruebas (backend con PostGIS, tipos y motor de alertas de la app). Si fallan, no se publica nada.
2. Compila los instaladores:
   - **Windows:** `Alerta-Armenia-Panel-Setup-0.1.N.exe` (panel administrativo de escritorio).
   - **Linux:** `Alerta-Armenia-Panel-0.1.N-linux-x86_64.AppImage`.
   - **Android:** `alerta-armenia-N.apk` (app de conductores), firmado con la clave del proyecto.
3. Publica el release `v0.1.N` en <https://github.com/icaruswebservice-cyber/alerta-armenia/releases/latest>.
4. Si EAS está configurado, publica además una actualización OTA.

`N` es el número de ejecución del flujo: crece en cada push, así que cada versión reemplaza a la anterior.

## Cómo se actualiza cada instalación

| Dónde | Mecanismo | ¿Hay que reinstalar? |
|---|---|---|
| PC Windows / Linux | `electron-updater` revisa los releases al abrir y cada 4 h, descarga en segundo plano e instala al cerrar (o con "Reiniciar ahora") | No |
| Android, cambios de JavaScript (pantallas, textos, lógica) | **EAS Update (OTA)**: se descarga al abrir la app y se aplica en el siguiente inicio, sin preguntar | No (requiere activar EAS, ver abajo) |
| Android, cambios nativos (nuevas librerías, permisos, SDK de Expo) | La app detecta el APK nuevo en GitHub Releases, lo descarga y abre el instalador de Android | No se desinstala; el usuario toca "Actualizar" una vez |
| iOS | No incluido: requiere cuenta de Apple Developer (US$99/año) y distribución por TestFlight o App Store | — |

Límites reales:
- **Android no permite instalar APKs en silencio** fuera de Google Play: siempre pide una confirmación. Para
  eliminarla del todo, publique en Google Play (cuenta de desarrollador, pago único de US$25), que actualiza solo.
- La primera vez Android pedirá permitir "Instalar apps desconocidas" para Alerta Armenia.
- **Windows SmartScreen** mostrará "Editor desconocido" porque el instalador no está firmado con un certificado
  de firma de código (de pago). Se elige "Más información → Ejecutar de todas formas". Las actualizaciones
  posteriores no vuelven a preguntar.
- macOS no se compila: la actualización automática exige firmar y notarizar con Apple Developer.

## Configuración necesaria en GitHub (una sola vez)

Settings → Secrets and variables → Actions.

**Secretos (obligatorios para publicar el APK):**
| Nombre | Valor |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | El texto largo del archivo `secretos-android.txt` entregado aparte |
| `ANDROID_KEYSTORE_PASSWORD` | Del mismo archivo |
| `ANDROID_KEY_ALIAS` | `alerta-armenia` |
| `ANDROID_KEY_PASSWORD` | Del mismo archivo |

> Guarde el keystore y sus contraseñas en un lugar seguro (gestor de contraseñas). **Si se pierden, ninguna app
> instalada podrá actualizarse**: Android solo acepta actualizaciones firmadas con la misma clave.

**Opcionales:**
| Tipo | Nombre | Para qué |
|---|---|---|
| Variable | `PUBLIC_API_URL` | URL HTTPS pública de su API. Queda como servidor por defecto en la app y el panel (también se puede escribir en Ajustes / inicio de sesión) |
| Secreto | `GOOGLE_MAPS_BROWSER_KEY` | Opcional. Mapa de Google en la app de PC (tiendas, lugares, tráfico) y ubicación del PC. Clave con Maps JavaScript API, Places API (New) y Geolocation API, con facturación activa y cuota diaria. Va dentro del instalador, así que es visible: restrínjala por API (las restricciones por referente no aplican al origen `app://panel`). También se puede pegar en ⚙️ dentro de la app o publicarla desde la API con `GOOGLE_MAPS_BROWSER_KEY` |
| Secreto | `GOOGLE_MAPS_MOBILE_KEY` | Mapa de Google en Android (restringida a `co.alertaarmenia.app` + SHA-1 del keystore) |
| Secreto | `EXPO_TOKEN` | Activa las actualizaciones OTA silenciosas |
| Variable | `EAS_PROJECT_ID` | Id del proyecto de Expo (OTA) |

### Activar OTA (EAS Update)
1. Cree una cuenta gratuita en expo.dev y, en `mobile/`, ejecute `npx eas-cli@latest init` (le da el `EAS_PROJECT_ID`).
2. `npx eas-cli@latest channel:create production`.
3. Cree un token en expo.dev → Account settings → Access tokens y guárdelo como secreto `EXPO_TOKEN`.
4. Guarde `EAS_PROJECT_ID` como variable del repositorio.
5. El siguiente push genera un APK con OTA activado; desde ahí, los cambios de JavaScript llegan sin reinstalar.

Sin pasos 1 a 4 todo lo demás funciona; solo cambia que las actualizaciones de Android llegan por APK.

SHA-1 del keystore (para restringir la clave de Google Maps):
`keytool -list -v -keystore alerta-armenia-release.keystore -alias alerta-armenia`
