const apiBase = "";

export const apiGet = async (path, headers = {}) => {
  const response = await fetch(`${apiBase}${path}`, {
    headers: { Accept: "application/json", ...headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
};

export const apiPost = async (path, body, headers = {}) => {
  const response = await fetch(`${apiBase}${path}`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...headers,
    },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
};

export const uploadPartsToR2 = async (file, init, onProgress, signal) => {
  const { partSize, parts } = init;
  const completed = [];
  let uploaded = 0;
  for (const { partNumber, url } of parts) {
    const start = (partNumber - 1) * partSize;
    const end = Math.min(start + partSize, file.size);
    const blob = file.slice(start, end);
    const response = await fetch(url, { method: "PUT", body: blob, signal });
    if (!response.ok) {
      throw new Error(
        `Cloud part ${partNumber} failed (${response.status}). Ask admin to allow this portal origin in R2 CORS.`,
      );
    }
    const rawEtag =
      response.headers.get("ETag") || response.headers.get("etag");
    if (!rawEtag) {
      throw new Error(`Cloud part ${partNumber} returned no ETag`);
    }
    completed.push({
      PartNumber: partNumber,
      ETag: rawEtag.replace(/"/g, ""),
    });
    uploaded += blob.size;
    onProgress(Math.round((uploaded / file.size) * 100));
  }
  return completed;
};
