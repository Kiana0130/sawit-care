const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Bundle the on-device TensorFlow Lite models as assets (see lib/classify-model.ts).
config.resolver.assetExts.push('tflite');

module.exports = config;
