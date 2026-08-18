const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// ── pnpm workspace symlink support ────────────────────────────────────────────
// pnpm installs packages as symlinks pointing into node_modules/.pnpm/<pkg>/
// at the WORKSPACE ROOT (two levels up from this package).  Metro must:
//   1. Follow symlinks (unstable_enableSymlinks)
//   2. Watch the workspace-root node_modules so the symlink targets are visible
//   3. Look in both the local and root node_modules when resolving modules
const workspaceRoot = path.resolve(__dirname, '../..');

config.watchFolders = [
  ...(config.watchFolders ?? []),
  workspaceRoot,
];

// ── Block pnpm temporary directories from the Metro watcher ──────────────────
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
  // Allow Metro to follow pnpm symlinks into the workspace-root .pnpm store
  unstable_enableSymlinks: true,
  // Include workspace-root node_modules in the module resolution search path
  nodeModulesPaths: [
    path.resolve(workspaceRoot, 'node_modules'),
    path.resolve(__dirname, 'node_modules'),
  ],
  blockList: [
    ...normalised,
    // pnpm ephemeral install dirs  e.g. livekit-client_tmp_4064
    /node_modules[/\\]\.pnpm[/\\].*_tmp_.*/,
    /node_modules[/\\].*_tmp_.*/,
  ],
};

module.exports = config;
