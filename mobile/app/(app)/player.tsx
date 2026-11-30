import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";
import { hlsPlaybackUrl } from "../../lib/api";
import { useAuth } from "../../lib/AuthContext";
import { colors } from "../../lib/theme";

export default function PlayerScreen() {
  const { lectureId, title } = useLocalSearchParams<{
    courseId?: string;
    lectureId?: string;
    title?: string;
  }>();
  const { serverUrl, token } = useAuth();

  const playbackUrl = useMemo(() => {
    if (!serverUrl || !token || !lectureId) return null;
    return hlsPlaybackUrl(serverUrl, lectureId, token);
  }, [serverUrl, token, lectureId]);

  const player = useVideoPlayer(playbackUrl, (p) => {
    p.loop = false;
    p.play();
  });

  useEffect(() => {
    if (!playbackUrl) return;
    player.replace(playbackUrl);
    player.play();
  }, [playbackUrl, player]);

  if (!lectureId || !serverUrl || !token) {
    return (
      <View style={styles.center}>
        <Text style={styles.error}>Missing lecture or session.</Text>
      </View>
    );
  }

  if (!playbackUrl) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accentAlt} size="large" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{title ?? "Lecture"}</Text>
      <VideoView style={styles.video} player={player} nativeControls fullscreenOptions={{ enable: true }} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#000", paddingTop: 8 },
  center: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background },
  title: { color: colors.text, paddingHorizontal: 16, paddingBottom: 8, fontSize: 16, fontWeight: "600" },
  video: { flex: 1, width: "100%" },
  error: { color: colors.danger },
});