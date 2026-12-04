# Política de tratamiento de datos personales (borrador)

> Borrador técnico para revisión jurídica. Complete los datos del responsable antes de publicar la app.
> Marco: Ley 1581 de 2012, Decreto 1377 de 2013 (compilado en el Decreto 1074 de 2015) y guías de la SIC.

**Responsable:** [razón social, NIT, dirección, correo y teléfono de contacto].

## Datos que se tratan y finalidad
| Dato | Finalidad | Conservación |
|---|---|---|
| Correo, nombre, contraseña (hash bcrypt) | Cuenta, control de abuso | Hasta que el titular elimine su cuenta |
| Ubicación en tiempo real | Calcular distancias y avisar reportes cercanos. Se procesa en el teléfono; al servidor solo llega en consultas puntuales (reportes cercanos, distancia por ruta, nombre de la vía) | No se guarda historial de recorridos |
| Ubicación de un reporte creado por el usuario | Mostrar el incidente | Hasta 180 días tras vencer el incidente |
| Mensajes de fuentes autorizadas (WhatsApp/Telegram) | Extraer reportes viales | Texto: 7 días. Remitente: seudónimo HMAC, nunca el número |
| Votos y reputación | Validación comunitaria y antispam | Mientras exista la cuenta |
| Fotos opcionales | Evidencia del reporte | Con el reporte |

## Principios aplicados en el software
- **Consentimiento previo y expreso** en el registro (`accept_privacy`) y uno **adicional** para ubicación en
  segundo plano, con fecha registrada (`/auth/me/consent`).
- **Minimización:** no se guardan conversaciones completas; las fuentes no aprobadas no almacenan texto; el texto se
  purga automáticamente; los números se seudonimizan.
- **Supresión:** el titular elimina su cuenta desde Ajustes (`DELETE /auth/me`); sus reportes quedan anónimos.
- **Seguridad:** contraseñas con bcrypt, JWT firmado, secretos solo en variables de entorno, firma HMAC en webhooks,
  límites de solicitudes, roles (usuario, moderador, administrador) y registro de auditoría de moderación.

## Derechos del titular
Conocer, actualizar, rectificar y suprimir sus datos; revocar la autorización; presentar quejas ante la
Superintendencia de Industria y Comercio. Canal de atención: [correo]. Plazo de respuesta: 10 días hábiles para
consultas y 15 para reclamos (Ley 1581, arts. 14 y 15).

## Pendientes antes del lanzamiento
- Registrar la base de datos en el RNBD de la SIC si la organización está obligada.
- Revisar la política con un abogado y publicar la versión final en la tienda y en la app.
- Definir el acuerdo con los administradores de grupos que reenvían mensajes (autorización de sus miembros).
