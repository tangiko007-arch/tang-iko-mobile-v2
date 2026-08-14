module.exports = function (api) {
  api.cache(true);
  return {
    presets: [['babel-preset-expo', { unstable_transformImportMeta: true }]],
    plugins: [
      // react-native-reanimated must be the LAST plugin in the list.
      // babel-preset-expo does NOT auto-inject this in all Expo 54 configurations,
      // so we declare it explicitly to guarantee worklet transforms in production APKs.
      'react-native-reanimated/plugin',
    ],
  };
};
