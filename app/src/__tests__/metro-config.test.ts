// Owner 2026-12-03: the phone apps looked smaller than the web app. NativeWind's rem is 16 on the web but 14 on
// phones unless set, so every text-*, h-*, p-* and gap-* class drew at 14/16 of its size. The same rem on both.
const mockWithNativeWind = jest.fn((config: object, _options: object) => config);
jest.mock('nativewind/metro', () => ({ withNativeWind: (c: object, o: object) => mockWithNativeWind(c, o) }));
jest.mock('expo/metro-config', () => ({ getDefaultConfig: () => ({}) }));

it('phones use the same rem as the web (16), so the app and app.hellocirclo.com are the same size', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  jest.isolateModules(() => require('../../metro.config'));
  expect(mockWithNativeWind).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ input: './src/global.css', inlineRem: 16 }));
});
