import { router } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useAuth } from "../../../lib/AuthContext";
import { colors } from "../../../lib/theme";

export default function SettingsScreen() {
  const { user, serverUrl, logout, brand } = useAuth();

  const handleLogout = async () => {
    await logout();
    router.replace("/login");
  };

  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Settings</Text>
      <View style={styles.block}>
        <Text style={styles.label}>App</Text>
        <Text style={styles.value}>{brand?.appName ?? "Eklavya Foundation"}</Text>
      </View>
      <View style={styles.block}>
        <Text style={styles.label}>Signed in as</Text>
        <Text style={styles.value}>{user?.username}</Text>
        <Text style={styles.meta}>Role: {user?.role}</Text>
      </View>
      <View style={styles.block}>
        <Text style={styles.label}>Server</Text>
        <Text style={styles.value} selectable>
          {serverUrl}
        </Text>
      </View>
      <Pressable style={styles.buttonSecondary} onPress={() => router.push("/setup")}>
        <Text style={styles.buttonSecondaryText}>Change server URL</Text>
      </Pressable>
      <Pressable style={styles.buttonDanger} onPress={handleLogout}>
        <Text style={styles.buttonDangerText}>Log out</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, gap: 16 },
  heading: { color: colors.text, fontSize: 24, fontWeight: "700" },
  block: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 12,
    padding: 16,
    gap: 4,
  },
  label: { color: colors.textMuted, fontSize: 12, textTransform: "uppercase" },
  value: { color: colors.text, fontSize: 16 },
  meta: { color: colors.textMuted, fontSize: 13 },
  buttonSecondary: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
  },
  buttonSecondaryText: { color: colors.accentAlt, fontWeight: "600" },
  buttonDanger: {
    backgroundColor: colors.danger,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 8,
  },
  buttonDangerText: { color: colors.text, fontWeight: "600" },
});