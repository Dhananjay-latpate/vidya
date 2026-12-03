import { Preferences } from "@capacitor/preferences";

const CACHE_KEY_IP = "IP";

const trimTrailingSlash = (url) => url.replace(/\/$/, "");

/**
 * Production backend — override at build time with REACT_APP_FIXED_SERVER_URL.
 */
export const FIXED_SERVER_URL = trimTrailingSlash(
  (process.env.REACT_APP_FIXED_SERVER_URL || "").trim() ||
    "https://vidya-production-ec1d03bb.up.railway.app",
);

export const hasFixedServerUrl = () => Boolean(FIXED_SERVER_URL);

export const getConfiguredServerUrl = async () => {
  if (FIXED_SERVER_URL) {
    return FIXED_SERVER_URL;
  }
  try {
    const { value } = await Preferences.get({ key: CACHE_KEY_IP });
    return value ? trimTrailingSlash(value) : null;
  } catch {
    return null;
  }
};

/** Persist fixed URL to preferences so existing IP reads keep working. */
export const ensureFixedServerUrl = async () => {
  if (!FIXED_SERVER_URL) {
    return false;
  }
  await Preferences.set({ key: CACHE_KEY_IP, value: FIXED_SERVER_URL });
  localStorage.setItem(
    CACHE_KEY_IP,
    JSON.stringify({
      value: FIXED_SERVER_URL,
      timestamp: Date.now(),
    }),
  );
  return true;
};