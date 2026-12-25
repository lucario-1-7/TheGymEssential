# TheGymEssential

A local-first workout logger built around one idea: progressive overload. Log your
sets, see what you lifted last time, and track volume and strength over time. No
account, no server, no subscription. Your data stays on your device and you can back
it up to your own Google Drive.

## Features

- **Session logging** with planned-vs-actual sets, warm-up and unilateral (left/right) tracking, and RIR/RPE.
- **Workout programs** with a weekly schedule and per-exercise targets.
- **Last-time reference** on the dashboard so you know what to beat this session.
- **Progress charts** per exercise (estimated 1RM and more) with plateau detection, powered by Recharts.
- **Per-muscle volume tracker** for the week or all time.
- **Bodyweight tracking** with a trend chart.
- **Missed-session prompts** to keep you honest about skipped training days.
- **Research**, a separate mode with short, AI-written reports on new fitness studies from PubMed: what a study found, how much weight to give it, and what it means for your training. Read offline, save and search them.
- **Google Drive backup and restore**, versioned (last 10 kept) in a private app folder, with a first-launch restore-or-start-fresh screen.
- **Dark UI** with a near-black theme and a single violet accent, a desktop sidebar, and a mobile bottom tab bar.

## Tech

- React 19 + Vite, React Router
- Tailwind CSS + shadcn/ui components, Geist font, lucide icons
- Dexie (IndexedDB) as the on-device store, so the app runs fully offline
- Recharts for charts, Motion (Framer Motion) for light transitions
- Capacitor for the Android build

The app is local-first: `frontend/src/api` dispatches to an on-device store in
`frontend/src/local` (Dexie/IndexedDB) rather than a server, so there is no auth, and
logging works without a connection. Only two features use the internet: the Google Drive
backup, and Research, which downloads finished reports as plain files. A FastAPI + Postgres
backend still lives in `backend/` from an earlier version but is deprecated and unused.

The reports are made by a Python pipeline in `pipeline/`, which runs once a day on GitHub
Actions and publishes them with GitHub Pages. It is not part of the app. See
[`docs/10_RESEARCH.md`](docs/10_RESEARCH.md) and [`pipeline/README.md`](pipeline/README.md).

## Getting started

```bash
cd frontend
npm install
npm run dev      # start the dev server at http://localhost:5173
npm run build    # production build into dist/
```

Cloning this repo and running the steps above gives you the **web app**, not the
Android app. The native Android project (`frontend/android/`) is intentionally not
committed, so a fresh clone has nothing native to build until you add the platform
yourself (see the Android section below).

### Google Drive backup (optional)

Backup uses an in-app Google sign-in scoped to `drive.appdata` only, so the app can
see just its own backup folder and nothing else in your Drive. To enable it:

1. In the [Google Cloud Console](https://console.cloud.google.com), create a project and enable the Google Drive API.
2. Configure the OAuth consent screen (External), add the `https://www.googleapis.com/auth/drive.appdata` scope, and add yourself as a test user.
3. Create an OAuth client ID of type Web application, with `http://localhost:5173` as an authorized JavaScript origin.
4. Copy `frontend/.env.example` to `frontend/.env` and set `VITE_GOOGLE_CLIENT_ID` to your client ID.

Sign-in works on the web/PWA (Google Identity Services) and inside the Android build,
where OAuth runs in the system browser with PKCE. The Android build authenticates
against an iOS-type OAuth client (the only client type whose custom-scheme redirect
works from a browser flow); set its client id as `VITE_GOOGLE_ANDROID_CLIENT_ID`.

## Android (Capacitor)

The Android build targets Capacitor 8 and compiles against JDK 21. The `android/`
project is not committed, so on a fresh clone you create it once:

```bash
cd frontend
npm install
npx cap add android
```

After adding the platform, add the Google OAuth redirect intent-filter to
`android/app/src/main/AndroidManifest.xml`: a VIEW/BROWSABLE intent-filter on
`MainActivity` with `<data android:scheme="com.googleusercontent.apps.YOUR_IOS_CLIENT_ID" />`,
so sign-in can return to the app.

One-time setup:

1. Create a keystore once and keep it private and backed up (never commit it). Without this
   exact file and its password, installed copies of the app can never be updated again:
   `keytool -genkeypair -v -keystore thegymessential-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias thegym`
2. Create `frontend/android/keystore.properties` (gitignored) with `storeFile`, `storePassword`, `keyAlias`, and `keyPassword`.
3. In `frontend/android/app/build.gradle`:
   - load `keystore.properties` into a `signingConfigs.release` block, and use it for both the
     `debug` and `release` build types
   - set `versionCode` to a number that rises with every build, such as
     `(int) (System.currentTimeMillis() / 60000)`

4. Match the splash to the app's opening screen (`#boot` in `index.html`), or the app flashes the
   default white Capacitor splash. In `android/app/src/main/res/values/styles.xml`, give
   `AppTheme.NoActionBarLaunch` a `windowSplashScreenBackground` of `#0a0a0b` and your icon as
   `windowSplashScreenAnimatedIcon`, and set `android:windowBackground` in
   `AppTheme.NoActionBar` to the same color.

Android only installs an APK over an existing app if both were signed with the same key and
the version code has not gone down. Signing both build types with one key means any build
updates the app in place. Uninstalling instead would delete the workouts stored on the phone.

Build (JDK 21, set with `org.gradle.java.home` in `android/gradle.properties` or `JAVA_HOME`):

```bash
cd frontend
npm run apk      # on macOS/Linux, run the same steps with ./gradlew
```

The APK is at `frontend/android/app/build/outputs/apk/release/app-release.apk`.

The signing certificate is not tied to Google sign-in (the Android build uses an
iOS-type OAuth client), so there is no SHA-1 to register. For other people to sign in,
either add them as test users while the OAuth consent screen is in Testing mode, or
publish the consent screen to production. Because `drive.appdata` is a non-sensitive
scope, publishing does not require Google's verification review.
