import { ScrollView, Text } from "react-native";

import { s, Section } from "../components/ui";

const P = ({ children }: { children: string }) => <Text style={[s.p, { marginBottom: 8 }]}>{children}</Text>;

export default function PrivacyScreen() {
  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 16 }}>
      <Section title="Resumen">
        <P>Alerta Armenia trata datos personales conforme a la Ley 1581 de 2012 y el Decreto 1377 de 2013 (Colombia).</P>
      </Section>
      <Section title="Qué datos usamos">
        <P>Cuenta: correo, nombre y contraseña cifrada (hash).</P>
        <P>Ubicación: se usa en tu teléfono para calcular distancias. Al servidor solo se envía para consultar reportes cercanos, calcular la distancia por carretera y al crear un reporte. No guardamos el historial de tus recorridos.</P>
        <P>Reportes y votos que hagas, asociados a tu cuenta para controlar abusos.</P>
        <P>Mensajes de fuentes conectadas (WhatsApp, Telegram): solo de fuentes autorizadas; el número del remitente se seudonimiza y el texto se borra automáticamente tras 7 días.</P>
      </Section>
      <Section title="Para qué">
        <P>Mostrar y alertar reportes viales, validar su veracidad y prevenir spam. No vendemos ni compartimos tus datos con fines publicitarios.</P>
      </Section>
      <Section title="Tus derechos">
        <P>Conocer, actualizar, rectificar y suprimir tus datos, y revocar la autorización. Puedes eliminar tu cuenta desde Ajustes en cualquier momento.</P>
        <P>Responsable del tratamiento y canal de contacto: complete estos datos antes de publicar la app.</P>
      </Section>
    </ScrollView>
  );
}
