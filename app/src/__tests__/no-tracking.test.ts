// eslint-disable-next-line @typescript-eslint/no-require-imports
const { blockPermissions, BLOCKED_PERMISSIONS, IOS_PRIVACY_MANIFEST } = require('../../plugins/with-no-tracking');

describe('no tracking', () => {
  it('removes install-referrer and advertising-id permissions from the merged Android manifest', () => {
    const manifest = blockPermissions({ $: {}, 'uses-permission': [{ $: { 'android:name': 'android.permission.INTERNET' } }, { $: { 'android:name': 'com.google.android.gms.permission.AD_ID' } }] });
    const perms = manifest['uses-permission'].map((p: { $: Record<string, string> }) => p.$);
    expect(perms).toContainEqual({ 'android:name': 'android.permission.INTERNET' });
    expect(perms).not.toContainEqual({ 'android:name': 'com.google.android.gms.permission.AD_ID' });
    for (const name of BLOCKED_PERMISSIONS) expect(perms).toContainEqual({ 'android:name': name, 'tools:node': 'remove' });
    expect(BLOCKED_PERMISSIONS).toContain('com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE');
    // Push on Android comes through Firebase, which needs this one.
    expect(BLOCKED_PERMISSIONS).not.toContain('com.google.android.c2dm.permission.RECEIVE');
    // The photo picker needs no permission; broad photo access would need a Play declaration.
    expect(BLOCKED_PERMISSIONS).toContain('android.permission.READ_MEDIA_IMAGES');
    expect(BLOCKED_PERMISSIONS).toContain('android.permission.READ_MEDIA_VIDEO');
    expect(BLOCKED_PERMISSIONS).toContain('android.permission.SYSTEM_ALERT_WINDOW');
    expect(manifest.$['xmlns:tools']).toBe('http://schemas.android.com/tools');
  });

  it('declares no tracking, and only analytics data, in the iOS privacy manifest', () => {
    expect(IOS_PRIVACY_MANIFEST).toMatchObject({ NSPrivacyTracking: false, NSPrivacyTrackingDomains: [] });
    // Only the usage counts in Aptabase (owner 2026-12-10): never linked to the person, never tracking, only analytics.
    const types = IOS_PRIVACY_MANIFEST.NSPrivacyCollectedDataTypes as Record<string, unknown>[];
    expect(types.map((t) => t.NSPrivacyCollectedDataType)).toEqual(['NSPrivacyCollectedDataTypeProductInteraction', 'NSPrivacyCollectedDataTypeCoarseLocation']);
    for (const t of types) {
      expect(t).toMatchObject({ NSPrivacyCollectedDataTypeLinked: false, NSPrivacyCollectedDataTypeTracking: false, NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAnalytics'] });
    }
  });
});
