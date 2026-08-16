const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Block pnpm temporary directories from the Metro watcher.
// During package installs pnpm creates short-lived *_tmp_* dirs that disappear
// before Metro can stat them, causing ENOENT crashes on the FallbackWatcher.
//
// IMPORTANT: Metro's blockList combiner requires all patterns to be RegExps with
// identical flags. existingBlockList may itself be an array, so we must flatten
// it (never nest it) before appending our extra patterns.
const existingBlockList = config.resolver?.blockList;
const normalised = !existingBlockList
  ? []
  : Array.isArray(existingBlockList)
    ? existingBlockList
    : [existingBlockList];

config.resolver = {
  ...config.resolver,
  blockList: [
    ...normalised,
    // pnpm ephemeral install dirs  e.g. livekit-client_tmp_4064
    /node_modules[/\\]\.pnpm[/\\].*_tmp_.*/,
    /node_modules[/\\].*_tmp_.*/,
  ],
};

module.exports = config;
