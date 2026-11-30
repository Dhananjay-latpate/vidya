# Eklavya Foundation — Expo mobile app

React Native client for the Eklavya Foundation lecture server. Uses **JWT** (`POST /api/auth/token`) and **HLS** streaming with the same backend as the web UI.

## Prerequisites

- Node.js 20+
- [Expo account](https://expo.dev/signup) (free tier works for internal builds)
- Apple Developer account (for **TestFlight / App Store** iOS builds)
- Google Play Console (for **Play Store** Android builds)

## Configure

1. Copy `.env.example` → `.env` and set `EXPO_PUBLIC_DEFAULT_API_URL` to your deployed server (HTTPS).
2. For local HTTP dev builds only, set `EXPO_PUBLIC_ALLOW_HTTP=true`.

## Development

```bash
cd mobile
npm install
npm start
```

Scan the QR code with **Expo Go**, or run a development build (see EAS below).

## EAS Build (iOS + Android packages)

One-time setup:

```bash
cd mobile
npx eas login
npx eas init   # links project — copies projectId into app.config.ts extra.eas
```

Build installable packages:

| Goal | Command |
|------|---------|
| **Android APK** (shareable, no Play Store) | `npm run build:preview` or `eas build -p android --profile preview` |
| **Android AAB** (Play Store) | `npm run build:android` |
| **iOS** (TestFlight / App Store) | `npm run build:ios` |

Upload to stores:

```bash
npm run submit:android
npm run submit:ios
```

### Bundle identifiers

Configured in `app.config.ts` (change before store release if needed):

- **iOS:** `org.eklavyafoundation.lectures`
- **Android:** `org.eklavyafoundation.lectures`

## App flow

1. **Server URL** — points at your Railway/Docker backend.
2. **Login** — same users as the web app.
3. **Home / Courses** — browse catalog.
4. **Player** — HLS via `/api/course/hls/:lectureId/...?token=...`.

## Notes

- Production servers should use **HTTPS** so iOS App Transport Security is satisfied.
- Set `TRUST_PROXY=1` and `SESSION_SECURE=true` on the backend when deployed behind HTTPS.