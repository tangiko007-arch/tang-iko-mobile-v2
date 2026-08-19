const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

let metroProcess = null;

const projectRoot = path.resolve(__dirname, '..');

function findWorkspaceRoot(startDir) {
  let dir = startDir;
  while (dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  throw new Error(
    'Could not find workspace root (no pnpm-workspace.yaml found)',
  );
}

const workspaceRoot = findWorkspaceRoot(projectRoot);
const basePath = (process.env.BASE_PATH || '/').replace(/\/+$/, '');

function exitWithError(message) {
  console.error(message);
  if (metroProcess) {
    metroProcess.kill();
  }
  process.exit(1);
}

function setupSignalHandlers() {
  const cleanup = () => {
    if (metroProcess) {
      console.log('Cleaning up Metro process...');
      metroProcess.kill();
    }
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('SIGHUP', cleanup);
}

function stripProtocol(domain) {
  let urlString = domain.trim();

  if (!/^https?:\/\//i.test(urlString)) {
    urlString = `https://${urlString}`;
  }

  return new URL(urlString).host;
}

function getDeploymentDomain() {
  if (process.env.REPLIT_INTERNAL_APP_DOMAIN) {
    return stripProtocol(process.env.REPLIT_INTERNAL_APP_DOMAIN);
  }

  if (process.env.REPLIT_DEV_DOMAIN) {
    return stripProtocol(process.env.REPLIT_DEV_DOMAIN);
  }

  if (process.env.EXPO_PUBLIC_DOMAIN) {
    return stripProtocol(process.env.EXPO_PUBLIC_DOMAIN);
  }

  console.error(
    'ERROR: No deployment domain found. Set REPLIT_INTERNAL_APP_DOMAIN, REPLIT_DEV_DOMAIN, or EXPO_PUBLIC_DOMAIN',
  );
  process.exit(1);
}

function prepareDirectories(timestamp) {
  console.log('Preparing build directories...');

  const staticBuild = path.join(projectRoot, 'static-build');
  if (fs.existsSync(staticBuild)) {
    fs.rmSync(staticBuild, { recursive: true });
  }

  const dirs = [
    path.join(staticBuild, timestamp, '_expo', 'static', 'js', 'ios'),
    path.join(staticBuild, timestamp, '_expo', 'static', 'js', 'android'),
    path.join(staticBuild, 'ios'),
    path.join(staticBuild, 'android'),
    path.join(staticBuild, 'web'),
  ];

  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }

  console.log('Build:', timestamp);
}

/**
 * Expo's web export copies public assets but does not serialize runtime <Head>
 * entries into index.html. Add the PWA document metadata after the export so
 * browsers can evaluate installability before the JavaScript bundle executes.
 */
function injectPwaHead(webOutputDir) {
  const indexPath = path.join(webOutputDir, 'index.html');
  const html = fs.readFileSync(indexPath, 'utf-8');

  if (html.includes('data-tangiko-pwa="true"')) return;

  const pwaHead = `
    <meta data-tangiko-pwa="true" name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="TangIkô" />
    <meta name="theme-color" content="#0F172A" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="icon" type="image/png" sizes="192x192" href="/icon-192-maskable.png" />
    <link rel="icon" type="image/png" sizes="512x512" href="/icon-512-maskable.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
  `;

  if (!html.includes('</head>')) {
    throw new Error('Web export index.html is missing a closing head tag');
  }

  fs.writeFileSync(indexPath, html.replace('</head>', `${pwaHead}</head>`));
  console.log('Injected static PWA metadata into web index.html');
}

/**
 * Add the current export's hashed Expo JS/CSS assets to the copied service
 * worker. Cache names use a manifest-derived revision, so a new worker fully
 * caches its app shell before activation can remove the prior export's cache.
 */
function injectExpoPrecacheManifest(webOutputDir) {
  const expoStaticDir = path.join(webOutputDir, '_expo', 'static');
  const serviceWorkerPath = path.join(webOutputDir, 'sw.js');

  if (!fs.existsSync(expoStaticDir)) {
    throw new Error('Web export is missing the _expo/static asset directory');
  }
  if (!fs.existsSync(serviceWorkerPath)) {
    throw new Error('Web export is missing sw.js');
  }

  const expoAssets = [];
  const collectFiles = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        collectFiles(entryPath);
      } else if (entry.isFile()) {
        const relativePath = path
          .relative(webOutputDir, entryPath)
          .split(path.sep)
          .join('/');
        if (/^_expo\/static\/(js|css)\//.test(relativePath)) {
          expoAssets.push(`/${relativePath}`);
        }
      }
    }
  };
  collectFiles(expoStaticDir);
  expoAssets.sort();

  if (expoAssets.length === 0) {
    throw new Error('Web export did not produce Expo JS or CSS assets to precache');
  }

  const manifest = JSON.stringify(expoAssets);
  const buildId = crypto
    .createHash('sha256')
    .update(manifest)
    .digest('hex')
    .slice(0, 12);
  const manifestMarker = '/* __EXPO_PRECACHE_URLS__ */ []';
  const buildIdMarker = '__PWA_BUILD_ID__';
  const worker = fs.readFileSync(serviceWorkerPath, 'utf-8');

  if (!worker.includes(manifestMarker) || !worker.includes(buildIdMarker)) {
    throw new Error('Service worker is missing PWA precache build markers');
  }

  fs.writeFileSync(
    serviceWorkerPath,
    worker
      .replace(manifestMarker, manifest)
      .replaceAll(buildIdMarker, buildId),
  );
  console.log(
    `Injected ${expoAssets.length} Expo assets into service worker cache revision ${buildId}`,
  );
}

/**
 * Run `expo export --platform web` and copy the output plus the public/
 * directory into static-build/web/ so serve.js can serve them.
 */
async function buildWebExport() {
  console.log('Building web export (PWA)...');

  const webOutputDir = path.join(projectRoot, 'static-build', 'web');
  const publicDir = path.join(projectRoot, 'public');

  // Run expo export for web.
  await new Promise((resolve, reject) => {
    const proc = spawn(
      'pnpm',
      ['exec', 'expo', 'export', '--platform', 'web', '--output-dir', webOutputDir],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: false,
        cwd: projectRoot,
        env: process.env,
      },
    );

    if (proc.stdout) {
      proc.stdout.on('data', (data) => {
        const out = data.toString().trim();
        if (out) console.log(`[expo export web] ${out}`);
      });
    }
    if (proc.stderr) {
      proc.stderr.on('data', (data) => {
        const out = data.toString().trim();
        if (out) console.error(`[expo export web error] ${out}`);
      });
    }

    proc.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`expo export --platform web exited with code ${code}`));
      }
    });

    proc.on('error', reject);
  });

  // Copy public/ static files (manifest, sw.js, icons) into the web output
  // root so they are served at the correct paths.
  if (fs.existsSync(publicDir)) {
    const publicFiles = fs.readdirSync(publicDir);
    for (const file of publicFiles) {
      const src = path.join(publicDir, file);
      const dest = path.join(webOutputDir, file);
      if (fs.statSync(src).isFile()) {
        fs.copyFileSync(src, dest);
        console.log(`Copied public/${file} → static-build/web/${file}`);
      }
    }
  }

  injectExpoPrecacheManifest(webOutputDir);
  injectPwaHead(webOutputDir);

  // Verify expected PWA assets are present.
  const required = ['index.html', 'sw.js', 'manifest.webmanifest'];
  for (const f of required) {
    if (!fs.existsSync(path.join(webOutputDir, f))) {
      throw new Error(`Web export missing expected file: ${f}`);
    }
  }

  console.log('Web export complete');
}

function clearMetroCache() {
  console.log('Clearing Metro cache...');

  const cacheDirs = [
    path.join(projectRoot, '.metro-cache'),
    path.join(projectRoot, 'node_modules/.cache/metro'),
  ];

  for (const dir of cacheDirs) {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  console.log('Cache cleared');
}

async function checkMetroHealth() {
  try {
    const response = await fetch('http://localhost:8081/status', {
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

function getExpoPublicReplId() {
  return process.env.REPL_ID || process.env.EXPO_PUBLIC_REPL_ID;
}

async function startMetro(expoPublicDomain, expoPublicReplId) {
  const isRunning = await checkMetroHealth();
  if (isRunning) {
    console.log('Metro already running');
    return;
  }

  console.log('Starting Metro...');
  console.log(`Setting EXPO_PUBLIC_DOMAIN=${expoPublicDomain}`);
  const env = {
    ...process.env,
    EXPO_PUBLIC_DOMAIN: expoPublicDomain,
    EXPO_PUBLIC_REPL_ID: expoPublicReplId,
  };

  if (expoPublicReplId) {
    console.log(`Setting EXPO_PUBLIC_REPL_ID=${expoPublicReplId}`);
  }

  metroProcess = spawn(
    'pnpm',
    ['exec', 'expo', 'start', '--no-dev', '--minify', '--localhost'],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: false,
      cwd: projectRoot,
      env,
    },
  );

  if (metroProcess.stdout) {
    metroProcess.stdout.on('data', (data) => {
      const output = data.toString().trim();
      if (output) console.log(`[Metro] ${output}`);
    });
  }
  if (metroProcess.stderr) {
    metroProcess.stderr.on('data', (data) => {
      const output = data.toString().trim();
      if (output) console.error(`[Metro Error] ${output}`);
    });
  }

  for (let i = 0; i < 60; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));

    const healthy = await checkMetroHealth();
    if (healthy) {
      console.log('Metro ready');
      return;
    }
  }

  console.error('Metro timeout');
  process.exit(1);
}

async function downloadFile(url, outputPath) {
  const controller = new AbortController();
  const fiveMinMS = 5 * 60 * 1_000;
  const timeoutId = setTimeout(() => controller.abort(), fiveMinMS);

  try {
    console.log(`Downloading: ${url}`);
    const response = await fetch(url, { signal: controller.signal });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const file = fs.createWriteStream(outputPath);
    await pipeline(Readable.fromWeb(response.body), file);

    const fileSize = fs.statSync(outputPath).size;

    if (fileSize === 0) {
      fs.unlinkSync(outputPath);
      throw new Error('Downloaded file is empty');
    }
  } catch (error) {
    if (fs.existsSync(outputPath)) {
      fs.unlinkSync(outputPath);
    }

    if (error.name === 'AbortError') {
      throw new Error(`Download timeout after 5m: ${url}`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function downloadBundle(platform, timestamp) {
  const entryPath = path.resolve(
    projectRoot,
    'node_modules',
    'expo-router',
    'entry',
  );
  const bundlePath = path.relative(workspaceRoot, entryPath);
  const url = new URL(`http://localhost:8081/${bundlePath}.bundle`);
  url.searchParams.set('platform', platform);
  url.searchParams.set('dev', 'false');
  url.searchParams.set('hot', 'false');
  url.searchParams.set('lazy', 'false');
  url.searchParams.set('minify', 'true');

  const output = path.join(
    'static-build',
    timestamp,
    '_expo',
    'static',
    'js',
    platform,
    'bundle.js',
  );

  console.log(`Fetching ${platform} bundle...`);
  await downloadFile(url.toString(), output);
  console.log(`${platform} bundle ready`);
}

async function downloadManifest(platform) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 300_000);

  try {
    console.log(`Fetching ${platform} manifest...`);
    const response = await fetch('http://localhost:8081/manifest', {
      headers: { 'expo-platform': platform },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const manifest = await response.json();
    console.log(`${platform} manifest ready`);
    return manifest;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw new Error(
        `Manifest download timeout after 5m for platform: ${platform}`,
      );
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function downloadBundlesAndManifests(timestamp) {
  console.log('Downloading bundles and manifests...');
  console.log('This may take several minutes for production builds...');

  try {
    // Bundles are sequential — Metro can't handle both platforms simultaneously
    // without stalling. Manifests are cheap and run in parallel after.
    await downloadBundle('ios', timestamp);
    await downloadBundle('android', timestamp);

    const [iosManifest, androidManifest] = await Promise.all([
      downloadManifest('ios'),
      downloadManifest('android'),
    ]);

    console.log('All downloads completed successfully');
    return { ios: iosManifest, android: androidManifest };
  } catch (error) {
    exitWithError(`Download failed: ${error.message}`);
  }
}

function extractAssets(timestamp) {
  const staticBuild = path.join(projectRoot, 'static-build');
  const bundles = {
    ios: fs.readFileSync(
      path.join(
        staticBuild,
        timestamp,
        '_expo',
        'static',
        'js',
        'ios',
        'bundle.js',
      ),
      'utf-8',
    ),
    android: fs.readFileSync(
      path.join(
        staticBuild,
        timestamp,
        '_expo',
        'static',
        'js',
        'android',
        'bundle.js',
      ),
      'utf-8',
    ),
  };

  const assetsMap = new Map();
  const assetPattern =
    /httpServerLocation:"([^"]+)"[^}]*hash:"([^"]+)"[^}]*name:"([^"]+)"[^}]*type:"([^"]+)"/g;

  const extractFromBundle = (bundle, platform) => {
    for (const match of bundle.matchAll(assetPattern)) {
      const originalPath = match[1];
      const filename = match[3] + '.' + match[4];

      const tempUrl = new URL(`http://localhost:8081${originalPath}`);
      const unstablePath = tempUrl.searchParams.get('unstable_path');

      if (!unstablePath) {
        throw new Error(`Asset missing unstable_path: ${originalPath}`);
      }

      const decodedPath = decodeURIComponent(unstablePath);
      const key = path.posix.join(decodedPath, filename);

      if (!assetsMap.has(key)) {
        const asset = {
          url: path.posix.join('/', decodedPath, filename),
          originalPath: originalPath,
          filename: filename,
          relativePath: decodedPath,
          hash: match[2],
          platforms: new Set(),
        };

        assetsMap.set(key, asset);
      }
      assetsMap.get(key).platforms.add(platform);
    }
  };

  extractFromBundle(bundles.ios, 'ios');
  extractFromBundle(bundles.android, 'android');

  return Array.from(assetsMap.values());
}

async function downloadAssets(assets, timestamp) {
  if (assets.length === 0) {
    return 0;
  }

  console.log('Copying assets...');
  let successCount = 0;
  const failures = [];

  const downloadPromises = assets.map(async (asset) => {
    const tempUrl = new URL(`http://localhost:8081${asset.originalPath}`);
    const unstablePath = tempUrl.searchParams.get('unstable_path');

    if (!unstablePath) {
      throw new Error(`Asset missing unstable_path: ${asset.originalPath}`);
    }

    const decodedPath = decodeURIComponent(unstablePath);

    const outputDir = path.join(
      projectRoot,
      'static-build',
      timestamp,
      '_expo',
      'static',
      'js',
      asset.relativePath,
    );
    fs.mkdirSync(outputDir, { recursive: true });
    const output = path.join(outputDir, asset.filename);

    try {
      const candidates = [
        path.join(projectRoot, decodedPath, asset.filename),
        path.join(workspaceRoot, decodedPath, asset.filename),
      ];
      const found = candidates.find((p) => fs.existsSync(p));
      if (!found) {
        throw new Error(`Asset not found on disk: ${asset.filename}`);
      }
      fs.copyFileSync(found, output);
      successCount++;
    } catch (error) {
      failures.push({
        filename: asset.filename,
        error: error.message,
        url: asset.originalPath,
      });
    }
  });

  await Promise.all(downloadPromises);

  if (failures.length > 0) {
    const errorMsg =
      `Failed to download ${failures.length} asset(s):\n` +
      failures
        .map((f) => `  - ${f.filename}: ${f.error} (${f.url})`)
        .join('\n');
    exitWithError(errorMsg);
  }

  console.log(`Copied ${successCount} assets`);
  return successCount;
}

function updateBundleUrls(timestamp, baseUrl) {
  const updateForPlatform = (platform) => {
    const bundlePath = path.join(
      projectRoot,
      'static-build',
      timestamp,
      '_expo',
      'static',
      'js',
      platform,
      'bundle.js',
    );
    let bundle = fs.readFileSync(bundlePath, 'utf-8');

    bundle = bundle.replace(
      /httpServerLocation:"(\/[^"]+)"/g,
      (_match, capturedPath) => {
        const tempUrl = new URL(`http://localhost:8081${capturedPath}`);
        const unstablePath = tempUrl.searchParams.get('unstable_path');

        if (!unstablePath) {
          throw new Error(
            `Asset missing unstable_path in bundle: ${capturedPath}`,
          );
        }

        const decodedPath = decodeURIComponent(unstablePath);
        return `httpServerLocation:"${baseUrl}${basePath}/${timestamp}/_expo/static/js/${decodedPath}"`;
      },
    );

    fs.writeFileSync(bundlePath, bundle);
  };

  updateForPlatform('ios');
  updateForPlatform('android');
  console.log('Updated bundle URLs');
}

function updateManifests(manifests, timestamp, baseUrl, assetsByHash) {
  const updateForPlatform = (platform, manifest) => {
    if (!manifest.launchAsset || !manifest.extra) {
      exitWithError(`Malformed manifest for ${platform}`);
    }

    manifest.launchAsset.url = `${baseUrl}${basePath}/${timestamp}/_expo/static/js/${platform}/bundle.js`;
    manifest.launchAsset.key = `bundle-${timestamp}`;
    manifest.createdAt = new Date(
      Number(timestamp.split('-')[0]),
    ).toISOString();
    manifest.extra.expoClient.hostUri =
      baseUrl.replace('https://', '') + '/' + platform;
    manifest.extra.expoGo.debuggerHost =
      baseUrl.replace('https://', '') + '/' + platform;
    manifest.extra.expoGo.packagerOpts.dev = false;

    if (manifest.assets && manifest.assets.length > 0) {
      manifest.assets.forEach((asset) => {
        if (!asset.url) return;

        const hash = asset.hash;
        if (!hash) return;

        const assetInfo = assetsByHash.get(hash);
        if (!assetInfo) return;

        asset.url = `${baseUrl}${basePath}/${timestamp}/_expo/static/js/${assetInfo.relativePath}/${assetInfo.filename}`;
      });
    }

    fs.writeFileSync(
      path.join(projectRoot, 'static-build', platform, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
    );
  };

  updateForPlatform('ios', manifests.ios);
  updateForPlatform('android', manifests.android);
  console.log('Manifests updated');
}

async function main() {
  console.log('Building static Expo Go deployment...');

  setupSignalHandlers();

  const domain = getDeploymentDomain();
  const expoPublicReplId = getExpoPublicReplId();
  const baseUrl = `https://${domain}`;
  const timestamp = `${Date.now()}-${process.pid}`;

  prepareDirectories(timestamp);
  clearMetroCache();

  await startMetro(domain, expoPublicReplId);

  const downloadTimeout = 600000;
  const downloadPromise = downloadBundlesAndManifests(timestamp);
  const timeoutPromise = new Promise((_, reject) => {
    setTimeout(() => {
      reject(
        new Error(
          `Overall download timeout after ${downloadTimeout / 1000} seconds. ` +
            'Metro may be struggling to generate bundles. Check Metro logs above.',
        ),
      );
    }, downloadTimeout);
  });

  const manifests = await Promise.race([downloadPromise, timeoutPromise]);

  console.log('Processing assets...');
  const assets = extractAssets(timestamp);
  console.log('Found', assets.length, 'unique asset(s)');

  const assetsByHash = new Map();
  for (const asset of assets) {
    assetsByHash.set(asset.hash, {
      relativePath: asset.relativePath,
      filename: asset.filename,
    });
  }

  const assetCount = await downloadAssets(assets, timestamp);

  if (assetCount > 0) {
    updateBundleUrls(timestamp, baseUrl);
  }

  console.log('Updating manifests and creating landing page...');
  updateManifests(manifests, timestamp, baseUrl, assetsByHash);

  // Build the Expo Web PWA export (runs independently of the native bundles).
  await buildWebExport();

  console.log('Build complete! Deploy to:', baseUrl);

  if (metroProcess) {
    metroProcess.kill();
  }
  process.exit(0);
}

main().catch((error) => {
  console.error('Build failed:', error.message);
  if (metroProcess) {
    metroProcess.kill();
  }
  process.exit(1);
});
