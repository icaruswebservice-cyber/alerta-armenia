/**
 * Plugin de configuración: firma el APK de release con el keystore indicado por variables de entorno
 * (las define GitHub Actions a partir de secretos). Sin esas variables se mantiene la firma de depuración,
 * útil solo para pruebas locales: un APK con otra firma NO puede actualizar al anterior.
 */
const { withAppBuildGradle } = require("expo/config-plugins");

const RELEASE_SIGNING = `
        release {
            if (System.getenv("AA_KEYSTORE_PATH")) {
                storeFile file(System.getenv("AA_KEYSTORE_PATH"))
                storePassword System.getenv("AA_KEYSTORE_PASSWORD")
                keyAlias System.getenv("AA_KEY_ALIAS")
                keyPassword System.getenv("AA_KEY_PASSWORD")
            }
        }`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let g = cfg.modResults.contents;
    if (!g.includes("AA_KEYSTORE_PATH")) {
      g = g.replace(/signingConfigs\s*\{/, (m) => `${m}${RELEASE_SIGNING}`);
      // En el bloque buildTypes.release, cambia signingConfigs.debug por la firma de release si existe
      g = g.replace(/(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/, (_m, pre) =>
        `${pre}signingConfig System.getenv("AA_KEYSTORE_PATH") ? signingConfigs.release : signingConfigs.debug`);
      cfg.modResults.contents = g;
    }
    return cfg;
  });
};
