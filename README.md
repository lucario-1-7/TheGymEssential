# TheGymEssential

**A workout logger that also keeps up with the research.**

Most gym apps only record what you did. TheGymEssential also brings you new studies on muscle
growth, strength and training, explained in plain words, with an honest view of how much each
one should change your own training. The logger and the research sit side by side, one tap apart.

It is free. There is no account and no subscription, and your workouts stay on your phone. (Backup to Google Drive)

**[Download the Android app (APK)](https://github.com/lucario-1-7/TheGymEssential/releases/latest/download/TheGymEssential.apk)**

<p>
  <img src=".github/images/research-new.webp" width="24%" alt="Research: the list of new reports">
  <img src=".github/images/research-report.webp" width="24%" alt="A report, with the main result as bars">
  <img src=".github/images/research-comparison.webp" width="24%" alt="How a new study compares with earlier research">
  <img src=".github/images/train-home.webp" width="24%" alt="Train: today's workout and last time's sets">
</p>

## Research

New fitness studies come out every day. Most people only hear about them through headlines and
short videos, which rarely say how small or short a study was. Research does that reading for you.

Every day it searches PubMed, picks up to three new papers that matter to people who lift, and
writes a short report on each. A report answers four questions:

| Section | What it tells you |
|---|---|
| **What this paper found** | The main result in numbers, and whether the difference was clear |
| **What existing research shows** | Whether it supports, conflicts with or adds to earlier studies, with links to them |
| **How much weight to give it** | How far to trust it, based on the design, the people, the length, the measurements and the funding |
| **For your training** | What it means for your own training, even if the answer is "change nothing" |

You can:

- read new reports under **New**, and find the ones you've read under **Old**, with search and topic filters
- save the ones you want to keep
- open the paper itself on PubMed from every report
- read everything offline once it has been downloaded

### Where the reports come from

1. **Choosing.** Fixed rules pick the papers by topic, by study design and by how much the
   participants are like people who lift. What a study found never counts, so surprising results
   get no head start.
2. **Writing.** An AI model writes the report from the paper's own text. That is the full text
   when its licence allows it, and otherwise the abstract. Each report says which one it was.
3. **Checking.** Code compares the report with the paper, and a second AI model looks for
   mistakes in meaning. A report that doesn't pass isn't published.
4. **Comparing.** The study is set next to a library of more than 300 earlier papers. Each paper
   in it was approved by hand.
5. **Following up.** Every day the pipeline asks PubMed whether a paper was corrected or
   retracted. If one was, its report says so, even if you read it long ago.

AI can still get things wrong, and one study rarely settles a question. Read the paper before
you make a big change. Nothing here is medical advice.

## Train

The logger is built around one idea: progressive overload. It shows what you lifted last time,
so you know what to beat today.

- **Session logging** with planned and actual sets, warm-ups, left and right sides, RIR and RPE
- **Weight suggestions** based on how hard your last session was
- **Workout programs** with a weekly schedule and targets for each exercise
- **Personal records**, celebrated when you log one and listed again after the workout
- **Progress charts** for each exercise, such as estimated 1RM, with plateau detection
- **Weekly sets and volume** for each muscle
- **Bodyweight** with a trend chart
- **Missed sessions**, which the app asks you about

## Installing and updating

Open the downloaded file on your phone, and allow installs from your browser when Android asks.
You need Android 7 or newer with an up-to-date Android System WebView. To update, install the
newer APK over the old one. Your workouts stay where they are.

### Your data

Your workouts are stored on your phone, and there is no server with a copy. You can back them up
to a private folder in your own Google Drive, under **More > Backup**. The last 10 backups are
kept, and a new phone can restore from them.

Backups are not automatic. **Back up before you uninstall the app**, because uninstalling deletes
everything on the phone that isn't in a backup yet.

The app uses the internet for two things only: downloading reports, which are the same for
everyone, and the Drive backup. It sends no data about how you use it.

## How it works

```
Once a day, on GitHub Actions                 On your phone

PubMed                                        Train       logs workouts in an on-device database
  |                                           Research    reads the downloaded reports
pipeline/  chooses, writes, checks,              ^
  |        compares                              |
report files on GitHub Pages  -------------------+
```

There is no server. The app never talks to PubMed or to an AI model and holds no keys for them. It
only downloads finished files.

| Folder | What is in it |
|---|---|
| `frontend/` | The app: React 19, Vite, Tailwind CSS, shadcn/ui, Dexie (IndexedDB), Recharts, and Capacitor for Android |
| `frontend/src/research/` | Everything that belongs to Research |
| `frontend/src/local/` | The on-device database behind the workout log |
| `pipeline/` | The Python pipeline that makes the reports, with [its own README](pipeline/README.md) |
| `backend/` | An older FastAPI and Postgres server, no longer used |

## Run it yourself

```bash
cd frontend
npm install
npm run dev      # start the dev server at http://localhost:5173
npm run build    # production build into dist/
npm run lint
node --test "tests/*.test.js"
```

This runs the app in a browser. For the phone, see the Android section below.

`npm run dev` shows a few sample reports in Research, plus buttons to act out problems such as
no internet. A production build uses the real feed. To use a feed of your own, set
`VITE_RESEARCH_FEED_URL`. Setting up the pipeline is explained in
[`pipeline/README.md`](pipeline/README.md).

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

The Android project is in `frontend/android/`. You need the Android SDK and JDK 21, which Gradle
finds by itself. Don't recreate the folder with `npx cap add android`, because it has changes of
its own: the signing setup, the version number, the splash screen, the sign-in address and the
measuring of the status bar in `MainActivity.java`.

One-time setup:

1. Create a keystore once and keep it private and backed up (never commit it). Without this
   exact file and its password, installed copies of the app can never be updated again:
   `keytool -genkeypair -v -keystore thegymessential-release.jks -keyalg RSA -keysize 2048 -validity 10000 -alias thegym`
2. Create `frontend/android/keystore.properties` (gitignored) with `storeFile`, `storePassword`,
   `keyAlias` and `keyPassword`. Without it, builds use the debug key.
3. For Google sign-in with your own client, put its reversed ID in the `android:scheme` line of
   `frontend/android/app/src/main/AndroidManifest.xml`.

Android only installs an APK over an existing app if both were signed with the same key and
the version code has not gone down. Signing both build types with one key means any build
updates the app in place. Uninstalling instead would delete the workouts stored on the phone.

Build:

```bash
cd frontend
npm run apk      # on macOS/Linux, run the same steps with ./gradlew
```

The APK is at `frontend/android/app/build/outputs/apk/release/app-release.apk`.

`gradlew assembleSideBySide` builds "TGE Test" instead, which installs next to the real app and
can't touch its data.

The signing certificate is not tied to Google sign-in (the Android build uses an
iOS-type OAuth client), so there is no SHA-1 to register. For other people to sign in,
either add them as test users while the OAuth consent screen is in Testing mode, or
publish the consent screen to production. Because `drive.appdata` is a non-sensitive
scope, publishing does not require Google's verification review.

