// Hardware features Circlo doesn't need a device to have. The app is portrait only (app.config.ts `orientation`), and
// Google Play reads screenOrientation="portrait" as an implied requirement for a portrait screen, which hides Circlo
// from some tablets, Chromebooks and Android XR headsets (Play Console warning on 1.1.1). Declared optional, every
// device can install it; it still opens in portrait.
const { withAndroidManifest } = require('expo/config-plugins');

//
// Asking for a permission also makes its hardware required unless it's declared optional (Android's implied
// features): the microphone (RECORD_AUDIO, voice messages and calls, new in 1.2.0), Bluetooth (headsets on calls) and
// the camera (QR invites, photos, video calls). 1.2.0's first build lost 15 devices that way (Play Console). Without
// them Circlo still works; it just can't record, call or scan there.
const OPTIONAL_FEATURES = [
  'android.hardware.screen.portrait',
  'android.hardware.microphone',
  'android.hardware.bluetooth',
  'android.hardware.camera',
  'android.hardware.camera.autofocus',
  'android.hardware.camera.front',
];

/** Declares each of OPTIONAL_FEATURES with android:required="false". Pure; exported for tests. */
function optionalFeatures(manifest) {
  const others = (manifest['uses-feature'] ?? []).filter((f) => !OPTIONAL_FEATURES.includes(f.$['android:name']));
  manifest['uses-feature'] = [...others, ...OPTIONAL_FEATURES.map((name) => ({ $: { 'android:name': name, 'android:required': 'false' } }))];
  return manifest;
}

function withOptionalFeatures(config) {
  return withAndroidManifest(config, (cfg) => {
    cfg.modResults.manifest = optionalFeatures(cfg.modResults.manifest);
    return cfg;
  });
}

module.exports = withOptionalFeatures;
module.exports.optionalFeatures = optionalFeatures;
module.exports.OPTIONAL_FEATURES = OPTIONAL_FEATURES;
