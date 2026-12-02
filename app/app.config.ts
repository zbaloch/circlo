import type { ExpoConfig } from 'expo/config';

// Names and identifiers follow docs/PLAN.md section 0A. Secrets never go here: signing keys come from EAS credentials or
// the release workflow's secrets. Push is content-free and sent by Circlo's server straight to Apple (APNs) and Google
// (FCM); their keys live only on the server (CIRCLO_APNS_*, CIRCLO_FCM_*). Android builds need the Firebase project's
// google-services.json for FCM: the release workflow writes it from a secret and passes its path in
// GOOGLE_SERVICES_FILE. It is git-ignored and never committed. Without it, Android uses background checks instead.
const googleServicesFile = process.env.GOOGLE_SERVICES_FILE;
// Development builds talk to the local server over plain HTTP (LAN / emulator). Release builds are HTTPS-only.
const isDev = process.env.APP_VARIANT !== 'production';
// Release builds pin the API host's keys; host and pins come from EAS environment variables (plugins/pinning.js).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pinning = require('./plugins/pinning').pinningFromEnv(process.env);
// Brand and surface colours come from the design tokens, so native assets match the app.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { colors } = require('./src/theme/tokens');
// Store builds need a higher build number each time; the release workflow passes its run number.
const buildNumber = process.env.CIRCLO_BUILD_NUMBER;

/** Why Circlo asks for the microphone (iPhone's permission popup). */
const MICROPHONE = 'Circlo uses the microphone for voice messages and calls.';
/** Why Circlo asks for the camera. */
const CAMERA = 'Circlo uses the camera for video calls, to scan friend invites and to take photos you share.';

const config: ExpoConfig = {
  name: 'Circlo',
  slug: 'circlo',
  scheme: 'circlo',
  version: '1.2.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  userInterfaceStyle: 'automatic',
  ios: {
    // com.circlo.app was already taken on Apple's side, so iOS uses com.hellocirclo.app (owner decision 2026-10-31), and
    // Android uses the same ID so both stores and Firebase match (owner decision 2026-11-04).
    bundleIdentifier: 'com.hellocirclo.app',
    ...(buildNumber ? { buildNumber } : {}),
    // Brand pack (ios/AppIcon.appiconset): the dotted "o" on white, plus dark and tinted (iOS 18) variants.
    icon: {
      light: './assets/images/icon.png',
      dark: './assets/images/icon-ios-dark.png',
      tinted: './assets/images/icon-ios-tinted.png',
    },
    supportsTablet: false,
    // Invite links (https://www.hellocirclo.com/i/<token>) open the app: www.hellocirclo.com serves the matching
    // apple-app-site-association (circlo-web), and the App ID has the Associated Domains capability. Every link to the
    // web app (app.hellocirclo.com, as in Circlo's emails) opens the same screen in the app when it's installed
    // (public/.well-known; owner decision 2026-11-08).
    associatedDomains: ['applinks:www.hellocirclo.com', 'applinks:app.hellocirclo.com'],
    // Export compliance: only standard, published encryption (HTTPS/TLS, and calls' DTLS-SRTP through WebRTC), which
    // is exempt.
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: 'com.hellocirclo.app',
    ...(buildNumber ? { versionCode: Number(buildNumber) } : {}),
    adaptiveIcon: {
      backgroundColor: colors.brand.background,
      foregroundImage: './assets/images/adaptive-icon-foreground.png',
      monochromeImage: './assets/images/adaptive-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // The WebRTC plugin asks for "display over other apps"; Circlo's incoming-call screen is drawn inside the app, so it
    // isn't needed, and Google Play reviews apps that hold it.
    blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'],
    ...(googleServicesFile ? { googleServicesFile } : {}),
    // Invite links open the app (www.hellocirclo.com serves the matching assetlinks.json), and so do links to the web app.
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [{ scheme: 'https', host: 'www.hellocirclo.com', pathPrefix: '/i' }],
      },
      // Every link to the web app opens the same screen in the app (the web app serves assetlinks.json).
      {
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [{ scheme: 'https', host: 'app.hellocirclo.com' }],
      },
    ],
  },
  // The web app (app.hellocirclo.com): the same screens, exported as a static single-page app.
  web: {
    bundler: 'metro',
    output: 'single',
    favicon: './assets/images/favicon.png',
    name: 'Circlo',
    shortName: 'Circlo',
    themeColor: colors.brand.accent,
    backgroundColor: colors.brand.background,
  },
  // Which Apple push service this build's tokens belong to (it must match the aps-environment entitlement below), and
  // whether this Android build can receive FCM pushes.
  extra: { pushService: isDev ? 'apns_sandbox' : 'apns', androidPush: !!googleServicesFile },
  plugins: [
    'expo-router',
    // No install attribution, advertising ids or tracking on either platform.
    './plugins/with-no-tracking',
    './plugins/with-optional-features',
    // The session lives in the Android Keystore / iOS Keychain; excluded from Android Auto Backup.
    ['expo-secure-store', { configureAndroidBackup: true }],
    ['./plugins/with-network-security', { allowAllCleartext: isDev, pinning }],
    // The microphone is for voice messages (expo-audio). Every plugin that touches it gets the same sentence: one that
    // says `false` removes the iPhone's reason and blocks Android's RECORD_AUDIO for every package.
    ['expo-camera', { cameraPermission: CAMERA, microphonePermission: MICROPHONE, recordAudioAndroid: false }],
    [
      'expo-image-picker',
      {
        photosPermission: 'Circlo lets you pick photos and videos to share with the people you choose. Location and camera details are removed first.',
        cameraPermission: CAMERA,
        microphonePermission: MICROPHONE,
      },
    ],
    // supportsBackgroundPlayback must stay true: with false, this plugin removes iOS's "audio" background mode that
    // podcasts (expo-audio) and calls (CallKit) need. Videos still stop in the background: no player asks to keep going.
    ['expo-video', { supportsPictureInPicture: false, supportsBackgroundPlayback: true }],
    // Calls: peer-to-peer WebRTC (lib/rtc), the same permission sentences as everywhere else.
    ['@config-plugins/react-native-webrtc', { cameraPermission: CAMERA, microphonePermission: MICROPHONE }],
    // Podcast episodes in Feeds keep playing with the screen locked, with lock-screen controls (iOS background audio,
    // Android's media playback service). Voice messages record with the microphone, only while the chat is open
    // (no background recording).
    ['expo-audio', { microphonePermission: MICROPHONE, recordAudioAndroid: true, enableBackgroundPlayback: true, enableBackgroundRecording: false }],
    // Content-free remote push on both platforms (lib/background-check). iPhone: TestFlight and App Store builds use
    // Apple's production service, development builds the sandbox. Android: FCM when built with google-services.json.
    [
      'expo-notifications',
      { icon: './assets/images/notification-icon.png', color: colors.brand.accent, enableRemoteNotifications: true, mode: isDev ? 'development' : 'production' },
    ],
    // Background checks for new activity (iOS BGTaskScheduler, Android WorkManager).
    'expo-background-task',
    // Calls ring with Circlo closed and keep going in the background (owner 2026-12-02; lib/system-calls): CallKit with
    // VoIP pushes on iPhones (adds the voip and audio background modes), Android's Telecom with its incoming-call screen
    // from a data message (MANAGE_OWN_CALLS, USE_FULL_SCREEN_INTENT, FOREGROUND_SERVICE_PHONE_CALL). Calls stay out of
    // the iPhone's Recents, which sync to iCloud. Rings for 45 s, as the server does.
    [
      'expo-callkit-telecom',
      {
        microphonePermission: MICROPHONE,
        cameraPermission: CAMERA,
        incomingCallTimeout: 45,
        outgoingCallTimeout: 60,
        fulfillAnswerCallTimeout: 30,
        includesCallsInRecents: false,
        supportsVideo: true,
        iconTemplateIos: './assets/images/notification-icon.png',
        notificationIconAndroid: './assets/images/notification-icon.png',
      },
    ],
    // Release builds shrink code with R8, which removed WorkManager's Room database (created by reflection), so the
    // app crashed at start: "Failed to create an instance of class androidx.work.impl.WorkDatabase". Keep Room's
    // generated databases.
    [
      'expo-build-properties',
      {
        android: {
          extraProguardRules: [
            '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
            '-keep class androidx.work.impl.WorkDatabase_Impl { *; }',
            '-keep class androidx.work.impl.** extends androidx.room.RoomDatabase { *; }',
            // Calls (react-native-webrtc): its native code reaches these classes through JNI, and R8 stopped the
            // release build on one it couldn't find (org.webrtc.Dav1dDecoder$Natives). Keep WebRTC as it is.
            '-keep class org.webrtc.** { *; }',
            '-dontwarn org.webrtc.**',
          ].join('\n'),
        },
      },
    ],
    // The wordmark: gray-900 with a sky-500 dot on white; white with a sky-400 dot on gray-950 in dark mode.
    [
      'expo-splash-screen',
      {
        backgroundColor: colors.brand.background,
        image: './assets/images/splash-wordmark.png',
        imageWidth: 180,
        resizeMode: 'contain',
        dark: { backgroundColor: colors.brand['background-dark'], image: './assets/images/splash-wordmark-dark.png' },
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
};

export default config;
