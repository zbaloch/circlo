// No tracking (owner rule: nothing about a user is collected except what they post for others to see).
// Android: strips permissions that only serve install attribution or advertising, even when a library declares them
// (expo-application, pulled in by expo-notifications, declares the Play install-referrer permission; Circlo never
// calls it). iOS: the privacy manifest says Circlo does no tracking, and declares the usage counts sent to Aptabase
// (owner 2026-12-10, lib/analytics): product interaction, and the coarse location (country) Aptabase works out from
// the IP address, neither linked to the person nor used for tracking, only for analytics.
const { withAndroidManifest } = require('expo/config-plugins');

const BLOCKED_PERMISSIONS = [
  'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
  'com.google.android.gms.permission.AD_ID',
  'android.permission.ACCESS_ADSERVICES_AD_ID',
  'android.permission.ACCESS_ADSERVICES_ATTRIBUTION',
  'android.permission.ACCESS_ADSERVICES_TOPICS',
  // Photos are picked with Android's photo picker, which needs no permission. Broad access to the photo library would
  // need a Google Play declaration Circlo can't justify (a library may still declare it, e.g. for screenshot detection).
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
  // Drawing over other apps: Expo's template adds it for React Native's developer menu; Circlo never needs it.
  'android.permission.SYSTEM_ALERT_WINDOW',
];
// Not blocked: com.google.android.c2dm.permission.RECEIVE, which Firebase needs to deliver Circlo's content-free pushes.

/** Adds tools:node="remove" entries so the merged manifest drops these permissions. Pure; exported for tests. */
function blockPermissions(manifest) {
  manifest.$ = { ...manifest.$, 'xmlns:tools': 'http://schemas.android.com/tools' };
  const kept = (manifest['uses-permission'] ?? []).filter((p) => !BLOCKED_PERMISSIONS.includes(p.$['android:name']));
  manifest['uses-permission'] = [...kept, ...BLOCKED_PERMISSIONS.map((name) => ({ $: { 'android:name': name, 'tools:node': 'remove' } }))];
  return manifest;
}

const analytics = (type) => ({
  NSPrivacyCollectedDataType: type,
  NSPrivacyCollectedDataTypeLinked: false,
  NSPrivacyCollectedDataTypeTracking: false,
  NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAnalytics'],
});
const IOS_PRIVACY_MANIFEST = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyCollectedDataTypes: [analytics('NSPrivacyCollectedDataTypeProductInteraction'), analytics('NSPrivacyCollectedDataTypeCoarseLocation')],
};

function withNoTracking(config) {
  config.ios = { ...config.ios, privacyManifests: { ...config.ios?.privacyManifests, ...IOS_PRIVACY_MANIFEST } };
  return withAndroidManifest(config, (cfg) => {
    cfg.modResults.manifest = blockPermissions(cfg.modResults.manifest);
    return cfg;
  });
}

module.exports = withNoTracking;
module.exports.blockPermissions = blockPermissions;
module.exports.BLOCKED_PERMISSIONS = BLOCKED_PERMISSIONS;
module.exports.IOS_PRIVACY_MANIFEST = IOS_PRIVACY_MANIFEST;
