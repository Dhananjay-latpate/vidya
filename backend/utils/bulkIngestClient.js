import { uploadLocalFileMultipart } from "./objectStorage.js";
import { packageLectureHls } from "./hlsPackager.js";
import { probeFormatDuration } from "./transcode.js";
import { formatBytes } from "./bulkIngestScan.js";

export const apiFetch = async (baseUrl, token, method, route, body) => {
  const url = `${baseUrl.replace(/\/$/, "")}${route}`;
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!response.ok) {
    const message =
      data?.message || data?.error || text || `HTTP ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
};

export const loginStudio = async (apiUrl, username, password) => {
  const data = await apiFetch(apiUrl, "", "POST", "/api/auth/token", {
    username,
    password,
  });
  if (!data?.token) throw new Error("Login did not return a token");
  if (data.user?.role !== "admin" && data.user?.role !== "teacher") {
    throw new Error("Ingest requires teacher or admin credentials");
  }
  return data.token;
};

export const listStudioCourses = async (apiUrl, token) =>
  apiFetch(apiUrl, token, "GET", "/api/studio/courses");

export const ensureSectionId = async (
  apiUrl,
  token,
  courseId,
  sectionName,
  cache,
) => {
  const key = sectionName.toLowerCase();
  if (cache.has(key)) return cache.get(key);

  const { courses } = await listStudioCourses(apiUrl, token);
  const course = courses?.find((row) => String(row.id) === String(courseId));
  if (!course) throw new Error(`Course ${courseId} not found in studio`);

  const existing = (course.sections || []).find(
    (section) =>
      section.cleanedName?.toLowerCase() === key ||
      section.originalName?.toLowerCase().includes(key),
  );
  if (existing) {
    cache.set(key, existing.id);
    return existing.id;
  }

  const created = await apiFetch(
    apiUrl,
    token,
    "POST",
    `/api/studio/courses/${courseId}/sections`,
    { title: sectionName },
  );
  const refreshed = created?.course?.sections || [];
  const match =
    refreshed.find(
      (section) =>
        section.cleanedName?.toLowerCase() === key ||
        section.originalName?.toLowerCase().includes(key),
    ) || refreshed[refreshed.length - 1];
  if (!match?.id) {
    throw new Error(`Could not create section "${sectionName}"`);
  }
  cache.set(key, match.id);
  return match.id;
};

const progressLine = (label, progress) => {
  const pct = progress.total
    ? ((100 * progress.sent) / progress.total).toFixed(1)
    : "0.0";
  process.stdout.write(
    `\r  ${label}: ${pct}% (${formatBytes(progress.sent)} / ${formatBytes(progress.total)}) part ${progress.partNumber}/${progress.partCount}   `,
  );
};

/**
 * Register + upload one local video file through studio ingest APIs.
 */
export const ingestLocalFile = async ({
  apiUrl,
  token,
  courseId,
  sectionId,
  file,
  mode,
  partSize,
  workRoot,
}) => {
  const start = await apiFetch(
    apiUrl,
    token,
    "POST",
    `/api/studio/courses/${courseId}/lectures/ingest/start`,
    {
      sectionId,
      title: file.title,
      originalFilename: file.filename,
      fileSize: file.size,
    },
  );

  console.log(
    `\n→ ${file.relativePath} (${formatBytes(file.size)}) → lecture ${start.lectureId}`,
  );

  await uploadLocalFileMultipart(start.objectKey, file.absolutePath, {
    contentType: start.contentType,
    partSize,
    onProgress: (progress) => progressLine("upload", progress),
  });
  process.stdout.write("\n");

  if (mode === "full") {
    console.log("  encoding HLS locally…");
    const packed = await packageLectureHls(
      file.absolutePath,
      start.lectureId,
      workRoot,
    );
    const duration = await probeFormatDuration(file.absolutePath);
    const finish = await apiFetch(
      apiUrl,
      token,
      "POST",
      `/api/studio/courses/${courseId}/lectures/ingest/finish`,
      {
        lectureId: start.lectureId,
        objectKey: start.objectKey,
        mode: "ready",
        hlsManifestKey: packed.hlsManifestKey,
        qualityMetadata: packed.qualityMetadata,
        duration,
      },
    );
    return { lectureId: start.lectureId, mediaStatus: finish.mediaStatus };
  }

  const finish = await apiFetch(
    apiUrl,
    token,
    "POST",
    `/api/studio/courses/${courseId}/lectures/ingest/finish`,
    {
      lectureId: start.lectureId,
      objectKey: start.objectKey,
      mode: "master",
    },
  );
  return { lectureId: start.lectureId, mediaStatus: finish.mediaStatus };
};
