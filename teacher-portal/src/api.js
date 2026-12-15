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

const putBlobWithProgress = (url, blob, signal, onBytes) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    xhr.responseType = "text";

    const abort = () => {
      try {
        xhr.abort();
      } catch {
        /* ignore */
      }
    };
    if (signal) {
      if (signal.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      signal.addEventListener("abort", abort, { once: true });
    }

    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      onBytes(event.loaded, event.total || blob.size);
    };

    xhr.onload = () => {
      signal?.removeEventListener("abort", abort);
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({
          status: xhr.status,
          etag:
            xhr.getResponseHeader("ETag") || xhr.getResponseHeader("etag"),
        });
        return;
      }
      reject(
        new Error(
          `Cloud part failed (${xhr.status}). Ask admin to allow this portal origin in R2 CORS.`,
        ),
      );
    };

    xhr.onerror = () => {
      signal?.removeEventListener("abort", abort);
      reject(new Error("Network error while uploading to cloud storage"));
    };

    xhr.onabort = () => {
      signal?.removeEventListener("abort", abort);
      reject(new DOMException("Aborted", "AbortError"));
    };

    xhr.send(blob);
  });

/**
 * Multipart PUT to R2 with byte-level progress (XHR).
 * fetch() cannot report upload progress — without this, large single-part
 * files sit at 0% until the entire PUT finishes.
 */
export const uploadPartsToR2 = async (file, init, onProgress, signal) => {
  const { partSize, parts } = init;
  const completed = [];
  let uploadedBeforePart = 0;
  const total = Math.max(1, file.size);
  let lastReported = -1;

  const report = (bytes) => {
    const percent = Math.min(100, Math.round((bytes / total) * 100));
    if (percent === lastReported) return;
    lastReported = percent;
    onProgress?.(percent);
  };

  report(0);

  for (const { partNumber, url } of parts) {
    const start = (partNumber - 1) * partSize;
    const end = Math.min(start + partSize, file.size);
    const blob = file.slice(start, end);
    const { etag: rawEtag } = await putBlobWithProgress(
      url,
      blob,
      signal,
      (loaded) => report(uploadedBeforePart + loaded),
    );
    if (!rawEtag) {
      throw new Error(`Cloud part ${partNumber} returned no ETag`);
    }
    completed.push({
      PartNumber: partNumber,
      ETag: String(rawEtag).replace(/"/g, ""),
    });
    uploadedBeforePart += blob.size;
    report(uploadedBeforePart);
  }
  return completed;
};
