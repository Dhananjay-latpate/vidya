import axios, { type AxiosInstance } from "axios";

export function normalizeServerUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function createApiClient(serverUrl: string, token?: string | null): AxiosInstance {
  return axios.create({
    baseURL: normalizeServerUrl(serverUrl),
    timeout: 60_000,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  });
}

export type BrandConfig = {
  appName: string;
  shortName: string;
  tagline: string;
};

export type AuthUser = {
  id: string;
  username: string;
  role: string;
};

export type HomePayload = {
  continueWatching: Array<{
    id: string;
    course?: { id: string; cleanedName: string; photo?: string };
    lecture?: { cleanedName: string };
  }>;
  featuredCourse?: { id: string; cleanedName: string; photo?: string };
  latestCourse: Array<{ id: string; cleanedName: string; photo?: string }>;
};

export function assetUrl(serverUrl: string, fileName?: string | null): string | null {
  if (!fileName) return null;
  if (fileName.startsWith("http")) return fileName;
  return `${normalizeServerUrl(serverUrl)}/assets/${fileName}`;
}

export function hlsPlaybackUrl(
  serverUrl: string,
  lectureId: string,
  token: string,
): string {
  const base = normalizeServerUrl(serverUrl);
  const q = `token=${encodeURIComponent(token)}&profile=auto`;
  return `${base}/api/course/hls/${lectureId}/playlist.m3u8?${q}`;
}

export function directStreamUrl(
  serverUrl: string,
  lectureId: string,
  token: string,
): string {
  const base = normalizeServerUrl(serverUrl);
  return `${base}/api/course/stream/${lectureId}?token=${encodeURIComponent(token)}`;
}