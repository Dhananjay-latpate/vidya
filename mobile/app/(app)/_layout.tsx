import { Stack } from "expo-router";
import { colors } from "../../lib/theme";

export default function AppStackLayout() {
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.text,
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="course/[id]" options={{ title: "Course" }} />
      <Stack.Screen
        name="player"
        options={{ title: "Watch", presentation: "fullScreenModal" }}
      />
    </Stack>
  );
}