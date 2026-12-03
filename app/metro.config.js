const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');

const config = getDefaultConfig(__dirname);

// rem is 16 on phones too (NativeWind's default there is 14), so the apps are the same size as the web app.
module.exports = withNativeWind(config, { input: './src/global.css', inlineRem: 16 });
