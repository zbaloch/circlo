// eslint-disable-next-line @typescript-eslint/no-require-imports
const { optionalFeatures, OPTIONAL_FEATURES } = require('../../plugins/with-optional-features');

/**
 * Circlo is portrait only, which Google Play reads as "needs a portrait screen" and so hides it from some tablets,
 * Chromebooks and Android XR headsets (Play Console, 1.1.1). Declaring the feature optional keeps every device in.
 */
describe('optional hardware features', () => {
  it('declares a portrait screen as not required, once, keeping other features', () => {
    const manifest = { $: {}, 'uses-feature': [{ $: { 'android:name': 'android.hardware.camera', 'android:required': 'false' } }] };
    const out = optionalFeatures(optionalFeatures(manifest));
    expect(OPTIONAL_FEATURES).toContain('android.hardware.screen.portrait');
    const names = out['uses-feature'].map((f: { $: Record<string, string> }) => f.$['android:name']);
    // Each once (the camera was already there), all optional.
    expect(names.filter((n: string) => n === 'android.hardware.camera')).toHaveLength(1);
    expect(names).toContain('android.hardware.screen.portrait');
    expect(out['uses-feature'].every((f: { $: Record<string, string> }) => f.$['android:required'] === 'false')).toBe(true);
  });

  it('keeps the hardware behind calls and voice messages optional, so no device is dropped', () => {
    // Asking for the microphone, Bluetooth or camera would otherwise make them required (Play Console, 1.2.0).
    expect(OPTIONAL_FEATURES).toEqual(expect.arrayContaining(['android.hardware.microphone', 'android.hardware.bluetooth', 'android.hardware.camera']));
  });

  it('turns a required declaration into an optional one', () => {
    const manifest = { $: {}, 'uses-feature': [{ $: { 'android:name': 'android.hardware.screen.portrait' } }] };
    const portrait = optionalFeatures(manifest)['uses-feature'].filter((f: { $: Record<string, string> }) => f.$['android:name'] === 'android.hardware.screen.portrait');
    expect(portrait).toEqual([{ $: { 'android:name': 'android.hardware.screen.portrait', 'android:required': 'false' } }]);
  });
});
