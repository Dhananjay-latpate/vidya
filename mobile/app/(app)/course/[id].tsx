import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { createApiClient } from "../../../lib/api";
import { useAuth } from "../../../lib/AuthContext";
import { colors } from "../../../lib/theme";

type Lecture = {
  id: string;
  cleanedName: string;
  type: string;
  duration?: number;
};

type Section = {
  id: string;
  cleanedName: string;
  lectures?: Lecture[];
};

type CourseDetail = {
  course: {
    id: string;
    cleanedName: string;
    description?: string;
    sections?: Section[];
  };
};

export default function CourseDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { serverUrl, token } = useAuth();
  const [detail, setDetail] = useState<CourseDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!serverUrl || !token || !id) return;
    const client = createApiClient(serverUrl, token);
    const { data } = await client.post<CourseDetail>("/api/course/individual", {
      CourseId: id,
    });
    setDetail(data);
  }, [serverUrl, token, id]);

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

  const course = detail?.course;
  const sections =
    course?.sections?.map((section) => ({
      title: section.cleanedName,
      data: (section.lectures ?? []).filter((l) => l.type?.toLowerCase() === "video"),
    })) ?? [];

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{course?.cleanedName}</Text>
      {course?.description ? (
        <Text style={styles.description}>{course.description}</Text>
      ) : null}
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        renderSectionHeader={({ section }) => (
          <Text style={styles.sectionHeader}>{section.title}</Text>
        )}
        renderItem={({ item }) => (
          <Pressable
            style={styles.lecture}
            onPress={() =>
              router.push({
                pathname: "/(app)/player",
                params: { courseId: id, lectureId: item.id, title: item.cleanedName },
              })
            }
          >
            <Text style={styles.lectureTitle}>{item.cleanedName}</Text>
            {item.duration ? (
              <Text style={styles.lectureMeta}>
                {Math.round(item.duration / 60)} min
              </Text>
            ) : null}
          </Pressable>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No video lectures in this course.</Text>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16 },
  center: { flex: 1, justifyContent: "center", alignItems: "center" },
  title: { color: colors.text, fontSize: 22, fontWeight: "700", marginBottom: 8 },
  description: { color: colors.textMuted, marginBottom: 16, lineHeight: 20 },
  sectionHeader: {
    color: colors.accentAlt,
    fontWeight: "600",
    marginTop: 16,
    marginBottom: 8,
    fontSize: 14,
    textTransform: "uppercase",
  },
  lecture: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: 10,
    padding: 14,
    marginBottom: 8,
  },
  lectureTitle: { color: colors.text, fontSize: 16 },
  lectureMeta: { color: colors.textMuted, fontSize: 12, marginTop: 4 },
  empty: { color: colors.textMuted, textAlign: "center", marginTop: 32 },
});