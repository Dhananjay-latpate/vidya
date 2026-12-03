import { useState, useEffect, Suspense, lazy } from "react";
import {
  BrowserRouter as Router,
  useNavigate,
  useLocation,
} from "react-router-dom";
import { App as CapacitorApp } from "@capacitor/app";
import { Preferences } from "@capacitor/preferences";
import { Capacitor } from "@capacitor/core";
import axios from "./api/axiosInstance.js";
import { SafeArea } from "capacitor-plugin-safe-area";
import Background from "./components/Background/Background";
import Loader from "./components/Loader/Loader.js";
import "./style.css";
import {
  ensureFixedServerUrl,
  FIXED_SERVER_URL,
  getConfiguredServerUrl,
  hasFixedServerUrl,
} from "./config/serverUrl.js";
import { updateCacheOnPreferenceChange } from "./api/axiosInstance.js";

const FirstStartUp = lazy(() => import("./pages/FirstStartUp"));
const AnimatedRoutes = lazy(() => import("./AnimatedRoutes"));
const AuthProvider = lazy(() =>
  import("./context/AuthContext").then((module) => ({
    default: module.AuthProvider,
  })),
);

const EXIT_ON_BACK_PATHS = ["/", "/login"];
const CACHE_KEY_FIRST_STARTUP = "first_startup_check";
const CACHE_EXPIRY = 60 * 60 * 1000;

const AppContent = () => {
  const navigate = useNavigate();
  const location = useLocation();

  const [isFirstStartUp, setIsFirstStartUp] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [appState, setAppState] = useState({
    showFirstStartUp: false,
    showMainApp: false,
  });
  SafeArea.getSafeAreaInsets().then((data) => {
    const { insets } = data;
    document.body.style.setProperty("--ion-safe-area-top", `${insets.top}px`);
    document.body.style.setProperty(
      "--ion-safe-area-right",
      `${insets.right}px`,
    );
    document.body.style.setProperty(
      "--ion-safe-area-bottom",
      `${insets.bottom}px`,
    );
    document.body.style.setProperty("--ion-safe-area-left", `${insets.left}px`);
  });
  const checkCachedValue = async (key, defaultValue = null) => {
    try {
      const cachedValue = localStorage.getItem(key);

      if (cachedValue) {
        const { value, timestamp } = JSON.parse(cachedValue);
        if (Date.now() - timestamp < CACHE_EXPIRY) {
          return value;
        }
      }

      const { value } = await Preferences.get({ key });

      if (value) {
        localStorage.setItem(
          key,
          JSON.stringify({
            value,
            timestamp: Date.now(),
          }),
        );
        return value;
      }

      return defaultValue;
    } catch (error) {
      console.error(`Error checking cached value for ${key}:`, error);
      return defaultValue;
    }
  };

  useEffect(() => {
    const initApp = async () => {
      setIsLoading(true);
      try {
        if (hasFixedServerUrl()) {
          await ensureFixedServerUrl();
          updateCacheOnPreferenceChange("IP", FIXED_SERVER_URL);
        }

        const serverURL = await getConfiguredServerUrl();
        if (!serverURL) {
          console.error("No server URL configured.");
          setIsFirstStartUp(false);
          return;
        }

        try {
          const cachedFirstStartup = await checkCachedValue(
            CACHE_KEY_FIRST_STARTUP,
          );

          if (cachedFirstStartup !== null) {
            setIsFirstStartUp(cachedFirstStartup === "true");
          } else {
            const res = await axios.get("/isFirstStartUp");
            const isFirstStart = res.data;

            localStorage.setItem(
              CACHE_KEY_FIRST_STARTUP,
              JSON.stringify({
                value: String(isFirstStart),
                timestamp: Date.now(),
              }),
            );

            await Preferences.set({
              key: CACHE_KEY_FIRST_STARTUP,
              value: String(isFirstStart),
            });

            setIsFirstStartUp(isFirstStart);
          }
        } catch (error) {
          console.error("Error checking first startup:", error);
          setIsFirstStartUp(false);
        }
      } catch (error) {
        console.error("Error initializing app:", error);
        setIsFirstStartUp(false);
      } finally {
        setIsLoading(false);
      }
    };

    initApp();
  }, []);

  useEffect(() => {
    if (isLoading) {
      setAppState({
        showFirstStartUp: false,
        showMainApp: false,
      });
      return;
    }

    if (isFirstStartUp === true) {
      setAppState({
        showFirstStartUp: true,
        showMainApp: false,
      });
      return;
    }

    setAppState({
      showFirstStartUp: false,
      showMainApp: true,
    });
  }, [isLoading, isFirstStartUp]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listener = CapacitorApp.addListener("backButton", () => {
      const isOnExitPath = EXIT_ON_BACK_PATHS.includes(location.pathname);
      if (appState.showFirstStartUp || isOnExitPath) {
        CapacitorApp.exitApp();
      } else {
        navigate(-1);
      }
    });

    return () => {
      listener.remove();
    };
  }, [location, navigate, appState]);

  if (isLoading) {
    return (
      <>
        <Background />
        <div className="skeleton-container">
          <Loader />
        </div>
      </>
    );
  }

  const handleFirstStartUpComplete = async () => {
    try {
      const falseValue = JSON.stringify({
        value: "false",
        timestamp: Date.now(),
      });
      localStorage.setItem(CACHE_KEY_FIRST_STARTUP, falseValue);
      await Preferences.set({ key: CACHE_KEY_FIRST_STARTUP, value: "false" });
    } catch (e) {
      console.error("Error clearing first startup cache:", e);
    }
    setIsFirstStartUp(false);
  };

  if (appState.showFirstStartUp) {
    return (
      <>
        <Background />
        <Suspense fallback={<Loader />}>
          <FirstStartUp onComplete={handleFirstStartUpComplete} />
        </Suspense>
      </>
    );
  }

  return (
    <Suspense
      fallback={
        <>
          <Background />
          <Loader />
        </>
      }
    >
      <AuthProvider>
        <Background />
        <AnimatedRoutes />
      </AuthProvider>
    </Suspense>
  );
};

const App = () => {
  return (
    <Router>
      <AppContent />
    </Router>
  );
};

export default App;