import Constants from "expo-constants";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  createApiClient,
  type AuthUser,
  type BrandConfig,
  normalizeServerUrl,
} from "./api";
import {
  clearSession,
  getServerUrl,
  getToken,
  setServerUrl as persistServerUrl,
  setToken as persistToken,
} from "./storage";

type AuthState = {
  ready: boolean;
  serverUrl: string | null;
  token: string | null;
  user: AuthUser | null;
  brand: BrandConfig | null;
  loading: boolean;
  error: string | null;
  setServer: (url: string) => Promise<void>;
  login: (username: string, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

const defaultServerFromEnv = (): string | null => {
  const extra = Constants.expoConfig?.extra as { defaultApiUrl?: string } | undefined;
  const fromExtra = extra?.defaultApiUrl?.trim();
  if (fromExtra) return normalizeServerUrl(fromExtra);
  const fromEnv = process.env.EXPO_PUBLIC_DEFAULT_API_URL?.trim();
  return fromEnv ? normalizeServerUrl(fromEnv) : null;
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [brand, setBrand] = useState<BrandConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchBrand = useCallback(async (baseUrl: string) => {
    try {
      const client = createApiClient(baseUrl);
      const { data } = await client.get<BrandConfig>("/api/brand");
      setBrand(data);
    } catch {
      setBrand({
        appName: "Eklavya Foundation",
        shortName: "Eklavya",
        tagline: "Lecture media server",
      });
    }
  }, []);

  const refreshUser = useCallback(async () => {
    if (!serverUrl || !token) {
      setUser(null);
      return;
    }
    const client = createApiClient(serverUrl, token);
    const { data } = await client.get<AuthUser>("/api/auth/user");
    setUser(data);
  }, [serverUrl, token]);

  useEffect(() => {
    (async () => {
      const storedUrl = await getServerUrl();
      const storedToken = await getToken();
      const resolvedUrl = storedUrl ?? defaultServerFromEnv();
      setServerUrl(resolvedUrl);
      setToken(storedToken);
      if (resolvedUrl) {
        await fetchBrand(resolvedUrl);
      }
      if (resolvedUrl && storedToken) {
        try {
          const client = createApiClient(resolvedUrl, storedToken);
          const { data } = await client.get<AuthUser>("/api/auth/user");
          setUser(data);
        } catch {
          await clearSession();
          setToken(null);
          setUser(null);
        }
      }
      setReady(true);
    })();
  }, [fetchBrand]);

  const setServer = useCallback(
    async (url: string) => {
      const normalized = normalizeServerUrl(url);
      await persistServerUrl(normalized);
      setServerUrl(normalized);
      await fetchBrand(normalized);
      setError(null);
    },
    [fetchBrand],
  );

  const login = useCallback(
    async (username: string, password: string) => {
      if (!serverUrl) {
        setError("Set your server URL first.");
        return false;
      }
      setLoading(true);
      setError(null);
      try {
        const client = createApiClient(serverUrl);
        const { data } = await client.post<{ token: string; user: AuthUser }>(
          "/api/auth/token",
          { username, password },
        );
        await persistToken(data.token);
        setToken(data.token);
        setUser(data.user);
        return true;
      } catch (err: unknown) {
        setError("Invalid credentials or server unreachable.");
        console.error(err);
        return false;
      } finally {
        setLoading(false);
      }
    },
    [serverUrl],
  );

  const logout = useCallback(async () => {
    await clearSession();
    setToken(null);
    setUser(null);
    setError(null);
  }, []);

  const value = useMemo(
    () => ({
      ready,
      serverUrl,
      token,
      user,
      brand,
      loading,
      error,
      setServer,
      login,
      logout,
      refreshUser,
    }),
    [
      ready,
      serverUrl,
      token,
      user,
      brand,
      loading,
      error,
      setServer,
      login,
      logout,
      refreshUser,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}