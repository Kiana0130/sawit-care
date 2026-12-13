const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Bundle the on-device TensorFlow Lite models as assets (see lib/classify-model.ts).
config.resolver.assetExts.push('tflite');

// expo-sqlite's web build imports a .wasm module; Metro must treat it as an asset.
// Required by the Expo SQLite web setup guide, otherwise web bundling fails.
config.resolver.assetExts.push('wasm');

module.exports = config;
