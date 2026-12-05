import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Switch, Text, View } from "react-native";

import { ApiError } from "../api/client";
import { Button, Field, s } from "../components/ui";
import { useAuth } from "../store/auth";
import { colors } from "../theme";

export default function LoginScreen() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [accept, setAccept] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setErr(null);
    setBusy(true);
    try {
      if (mode === "login") await login(email.trim(), password);
      else await register(email.trim(), password, name.trim());
      router.back();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "No hay conexión con el servidor");
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>{mode === "login" ? "Inicia sesión" : "Crea tu cuenta"}</Text>
      <Text style={[s.p, { marginBottom: 20, marginTop: 6 }]}>Necesitas una cuenta para reportar y confirmar. Ver el mapa y recibir alertas no la requiere.</Text>
      {mode === "register" ? <Field label="Nombre" value={name} onChangeText={setName} autoCapitalize="words" /> : null}
      <Field label="Correo" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field label="Contraseña (mínimo 8 caracteres)" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
      {mode === "register" ? (
        <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 16 }}>
          <Switch value={accept} onValueChange={setAccept} trackColor={{ true: colors.accent, false: colors.border }} />
          <Text style={[s.p, { flex: 1, marginLeft: 10 }]}>
            Acepto la{" "}
            <Text style={{ color: colors.accent }} onPress={() => router.push("/privacy")}>política de tratamiento de datos</Text>
          </Text>
        </View>
      ) : null}
      {err ? <Text style={{ color: colors.danger, marginBottom: 12 }}>{err}</Text> : null}
      <Button title={mode === "login" ? "Entrar" : "Crear cuenta"} onPress={submit} loading={busy}
        disabled={!email || password.length < 8 || (mode === "register" && (!accept || name.trim().length < 2))} />
      <Pressable onPress={() => setMode(mode === "login" ? "register" : "login")} style={{ marginTop: 18, alignItems: "center" }}>
        <Text style={{ color: colors.accent }}>{mode === "login" ? "¿No tienes cuenta? Regístrate" : "Ya tengo cuenta"}</Text>
      </Pressable>
      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} style={{ marginTop: 18, alignItems: "center" }}>
        <Text style={{ color: colors.muted }}>Ahora no, seguir en el mapa</Text>
      </Pressable>
    </ScrollView>
  );
}
