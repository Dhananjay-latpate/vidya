import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { assetUrl, createApiClient } from "../../../lib/api";
import { useAuth } from "../../../lib/AuthContext";
import { colors } from "../../../lib/theme";

type Course = { id: string; cleanedName: string; photo?: string | null };

export default function CoursesScreen() {
  const { serverUrl, token } = useAuth();
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!serverUrl || !token) return;
    const client = createApiClient(serverUrl, token);
    const { data } = await client.get<Course[]>("/api/course/");
    setCourses(data);
  }, [serverUrl, token]);

  useEffect(() => {
    (async () => {
      try {
        await load();
      } finally {
        setLoading(false);
      }
    })();
  }, [load]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accentAlt} size="large" />
      </View>
    );
  }

  return (
    <FlatList
      contentContainerStyle={styles.list}
      data={courses}
      keyExtractor={(c) => c.id}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            try {
              await load();
            } finally {
              setRefreshing(false);
            }
          }}
          tintColor={colors.accentAlt}
        />
      }
      renderItem={({ item }) => (
        <Pressable style={styles.card} onPress={() => router.push(`/course/${item.id}`)}>
          {item.photo ? (
            <Image source={{ uri: assetUrl(serverUrl!, item.photo)! }} style={styles.image} />
          ) : (
            <View style={[styles.image, styles.placeholder]} />
          )}
          <Text style={styles.title}>{item.cleanedName}</Text>
        </Pressable>
      )}
      ListEmptyComponent={<Text style={styles.empty}>No courses published.</Text>}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  list: { padding: 16, gap: 12 },
  card: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 14,
    overflow: "hidden",
    marginBottom: 12,
  },
  image: { width: "100%", height: 140 },
  placeholder: { backgroundColor: colors.surface },
  title: { color: colors.text, padding: 14, fontSize: 16, fontWeight: "600" },
  empty: { color: colors.textMuted, textAlign: "center", marginTop: 40 },
});