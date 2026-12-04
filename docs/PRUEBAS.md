# Pruebas

## Resultado actual (4 de diciembre de 2026)

| Suite | Comando | Resultado |
|---|---|---|
| Backend (pytest, PostgreSQL 16 + PostGIS 3.4 reales) | `cd backend && pytest` | **59 aprobadas** |
| Motor de alertas (Jest) | `cd mobile && npm test` | **13 aprobadas** |
| Tipos de la app móvil | `cd mobile && npm run typecheck` | sin errores |
| Empaquetado Android (Metro/Hermes) | `cd mobile && npx expo export --platform android` | compila |
| Panel admin | `cd admin && npm run build` | compila |
| Extremo a extremo (API + worker + Redis) | `python scripts/e2e_smoke.py` | **15 verificaciones** |

## Qué cubren
**IA y lenguaje local** (`test_ai_rules.py`, `test_ai_llm.py`): los ejemplos del enunciado ("Pilas por la 19",
"Retén bajando para el aeropuerto", "Movilidad lenta por el norte"…), intersecciones ("calle 21 con carrera 15"),
abreviaturas (cll, cra, kra, nte), preguntas que no son reportes, saludos, mensajes antiguos ("ayer…"), avisos de
despeje ("ya se fueron"). Para OpenAI y Gemini se valida el formato de la petición, la lectura del JSON, el cálculo
de costo y el respaldo por reglas cuando el proveedor falla.

**Precisión geográfica** (`test_pipeline.py`): nunca se crea un punto para "el centro" o "la 19"; el geocodificador
rechaza resultados que son solo "la ciudad" o caen fuera del área; la ubicación compartida por WhatsApp se usa tal
cual.

**Validación** : 5 fuentes distintas reportando el mismo hecho a menos de 300 m forman **un** incidente
confirmado; la misma persona en dos grupos cuenta como **una** fuente; hechos lejanos o de otra categoría no se
mezclan; caducidad (activo → posiblemente activo → vencido); votos "ya no está".

**Alertas en movimiento** (`engine.test.ts`): recorrido simulado a 12 m/s hacia un incidente a 4 km → avisos a 3, 2
y 1 km exactamente una vez cada uno; ruido de GPS de ±40 m alrededor del umbral no repite; incidentes detrás no
avisan; incidente a 400 m en línea recta pero a 4,2 km por carretera no avisa; reinicio tras enfriamiento.

**Seguridad**: firma de WhatsApp, tokens de Telegram y webhooks, roles, bloqueo de cuentas, límite de reportes por
hora, cobertura geográfica, borrado de cuenta.

## Lo que NO se pudo probar aquí (requiere dispositivo o claves reales)
- GPS real, notificaciones y voz en un teléfono, servicio en primer plano de Android y modo "Siempre" de iOS.
  → Instale un *development build* (`npx eas-cli build --profile development`) y siga la lista de abajo.
- Llamadas reales a Google, OpenAI, Gemini, Meta y Telegram (se simularon con `respx`).
- Teselas del mapa en el panel (la red del entorno de pruebas bloquea OpenStreetMap).

## Lista de prueba en campo (Armenia)
1. Con la app abierta, maneje hacia un reporte real confirmado: verifique voz a 3, 2 y 1 km y que no se repita.
2. Active "Con la app cerrada", abra Waze o Google Maps y repita: debe llegar notificación con sonido y voz.
3. Pase por el punto y siga: no debe volver a avisar.
4. Vía paralela (p. ej. un incidente en la Avenida Bolívar mientras va por una calle paralela): con clave de
   Google, no debe avisar si la distancia por carretera supera el radio.
5. Mida la batería durante 1 hora de conducción con segundo plano activo.
6. Xiaomi/Huawei/Samsung: confirme que el servicio no se detiene; si se detiene, excluya la app de la
   optimización de batería (Ajustes de la app lo explica).
