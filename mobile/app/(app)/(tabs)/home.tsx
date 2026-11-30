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
import { assetUrl, createApiClient, type HomePayload } from "../../../lib/api";
import { useAuth } from "../../../lib/AuthContext";
import { colors } from "../../../lib/theme";

type CourseCard = { id: string; cleanedName: string; photo?: string | null };

export default function HomeScreen() {
  const { serverUrl, token, brand } = useAuth();
  const [data, setData] = useState<HomePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!serverUrl || !token) return;
    const client = createApiClient(serverUrl, token);
    const res = await client.get<HomePayload>("/api/home");
    setData(res.data);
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

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accentAlt} size="large" />
      </View>
    );
  }

  const latest: CourseCard[] = data?.latestCourse ?? [];

  return (
    <View style={styles.container}>
      <Text style={styles.heading}>{brand?.shortName ?? "Home"}</Text>
      {data?.featuredCourse ? (
        <Pressable
          style={styles.featured}
          onPress={() => router.push(`/course/${data.featuredCourse!.id}`)}
        >
          {data.featuredCourse.photo ? (
            <Image
              source={{ uri: assetUrl(serverUrl!, data.featuredCourse.photo)! }}
              style={styles.featuredImage}
            />
          ) : null}
          <View style={styles.featuredBody}>
            <Text style={styles.featuredLabel}>Featured</Text>
            <Text style={styles.featuredTitle}>{data.featuredCourse.cleanedName}</Text>
          </View>
        </Pressable>
      ) : null}
      <Text style={styles.section}>Latest courses</Text>
      <FlatList
        data={latest}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accentAlt} />}
        renderItem={({ item }) => (
          <Pressable
            style={styles.row}
            onPress={() => router.push(`/course/${item.id}`)}
          >
            {item.photo ? (
              <Image
                source={{ uri: assetUrl(serverUrl!, item.photo)! }}
                style={styles.thumb}
              />
            ) : (
              <View style={[styles.thumb, styles.thumbPlaceholder]} />
            )}
            <Text style={styles.rowTitle}>{item.cleanedName}</Text>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No courses yet.</Text>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16 },
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  heading: { color: colors.text, fontSize: 24, fontWeight: "700", marginBottom: 12 },
  featured: {
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: colors.surfaceAlt,
    marginBottom: 20,
  },
  featuredImage: { width: "100%", height: 160 },
  featuredBody: { padding: 16 },
  featuredLabel: { color: colors.accentAlt, fontSize: 12, textTransform: "uppercase" },
  featuredTitle: { color: colors.text, fontSize: 18, fontWeight: "600", marginTop: 4 },
  section: { color: colors.textMuted, marginBottom: 8, fontSize: 14 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  thumb: { width: 56, height: 56, borderRadius: 8 },
  thumbPlaceholder: { backgroundColor: colors.surface },
  rowTitle: { color: colors.text, flex: 1, fontSize: 16 },
  empty: { color: colors.textMuted, marginTop: 24, textAlign: "center" },
});