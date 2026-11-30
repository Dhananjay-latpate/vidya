import type { ConfigContext } from "expo/config";

const allowHttp = process.env.EXPO_PUBLIC_ALLOW_HTTP === "true";

export default ({ config }: ConfigContext) => ({
  ...config,
  name: "Eklavya Foundation",
  slug: "eklavya-foundation",
  scheme: "eklavya",
  version: "1.1.0",
  orientation: "default",
  icon: "./assets/icon.png",
  userInterfaceStyle: "dark",
  splash: {
    image: "./assets/splash-icon.png",
    resizeMode: "contain",
    backgroundColor: "#0A2463",
  },
  ios: {
    bundleIdentifier: "org.eklavyafoundation.lectures",
    supportsTablet: true,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      ...(allowHttp
        ? { NSAppTransportSecurity: { NSAllowsArbitraryLoads: true } }
        : {}),
    },
  },
  android: {
    package: "org.eklavyafoundation.lectures",
    adaptiveIcon: {
      backgroundColor: "#0A2463",
      foregroundImage: "./assets/android-icon-foreground.png",
      backgroundImage: "./assets/android-icon-background.png",
      monochromeImage: "./assets/android-icon-monochrome.png",
    },
  },
  web: {
    favicon: "./assets/favicon.png",
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-video",
    [
      "expo-build-properties",
      {
        android: {
          usesCleartextTraffic: allowHttp,
        },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    defaultApiUrl: process.env.EXPO_PUBLIC_DEFAULT_API_URL ?? "",
    eas: {
      projectId: process.env.EAS_PROJECT_ID,
    },
    router: {},
  },
});