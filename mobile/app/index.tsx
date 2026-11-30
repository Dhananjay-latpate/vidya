import { Redirect } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { useAuth } from "../lib/AuthContext";
import { colors } from "../lib/theme";

export default function Entry() {
  const { ready, serverUrl, token } = useAuth();

  if (!ready) {
    return (
      <View style={{ flex: 1, justifyContent: "center", backgroundColor: colors.background }}>
        <ActivityIndicator color={colors.accentAlt} size="large" />
      </View>
    );
  }

  if (!serverUrl) {
    return <Redirect href="/setup" />;
  }
  if (!token) {
    return <Redirect href="/login" />;
  }
  return <Redirect href="/(app)/(tabs)/home" />;
}