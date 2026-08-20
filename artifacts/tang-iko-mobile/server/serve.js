/**
 * Standalone production server for Expo static builds.
 *
 * Routing rules:
 *  - GET / or /manifest with expo-platform header → native platform manifest JSON
 *  - Browser HTML navigations without expo-platform
 *      → serve from the Expo Web PWA export (SPA fallback to index.html)
 *  - Other browser requests without expo-platform
 *      → serve static PWA assets, or return an explicit 503 if no export exists
 *
 * The Expo Go QR landing page is intentionally not served here. Browser
 * visitors must never be sent to a native-client landing page.
 *
 * Zero external dependencies — uses only Node.js built-ins (http, fs, path).
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const STATIC_ROOT = path.resolve(__dirname, '..', 'static-build');
const WEB_ROOT_CANDIDATES = [
  path.join(STATIC_ROOT, 'web'),
  path.resolve(__dirname, '..', 'dist'),
];
const basePath = (process.env.BASE_PATH || '/').replace(/\/+$/, '');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wav': 'audio/wav',
  '.map': 'application/json',
};

function getWebRoot() {
  return WEB_ROOT_CANDIDATES.find((candidate) =>
    fs.existsSync(path.join(candidate, 'index.html')),
  );
}

const initialWebRoot = getWebRoot();
if (initialWebRoot) {
  console.log(`Web PWA export detected at ${initialWebRoot}.`);
} else {
  console.log('No web PWA export found. Browser navigations will return 503.');
}

function serveNativeManifest(platform, res) {
  const manifestPath = path.join(STATIC_ROOT, platform, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({ error: `Manifest not found for platform: ${platform}` }),
    );
    return;
  }

  const manifest = fs.readFileSync(manifestPath, 'utf-8');
  res.writeHead(200, {
    'content-type': 'application/json',
    'expo-protocol-version': '1',
    'expo-sfv-version': '0',
  });
  res.end(manifest);
}

/**
 * Serve a file from the web export directory.
 * Falls back to index.html for HTML navigation requests (SPA routing).
 */
function serveWebFile(webRoot, urlPath, req, res) {
  const safePath = path.normalize(urlPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(webRoot, safePath);

  if (!filePath.startsWith(webRoot)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  // Directory → try index.html inside it.
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }

  // File not found → SPA fallback: return root index.html so client-side
  // routing handles the path.
  if (!fs.existsSync(filePath)) {
    filePath = path.join(webRoot, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  // Service worker and manifest must not be cached by the browser so updates
  // are picked up promptly.
  const extraHeaders = {};
  if (ext === '.webmanifest' || path.basename(filePath) === 'sw.js') {
    extraHeaders['cache-control'] = 'no-cache';
  }

  const content = fs.readFileSync(filePath);
  res.writeHead(200, { 'content-type': contentType, ...extraHeaders });
  res.end(content);
}

function serveStaticFile(urlPath, res) {
  const safePath = path.normalize(urlPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const filePath = path.join(STATIC_ROOT, safePath);

  if (!filePath.startsWith(STATIC_ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const content = fs.readFileSync(filePath);
  res.writeHead(200, { 'content-type': contentType });
  res.end(content);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host}`);
  let pathname = url.pathname;

  if (basePath && pathname.startsWith(basePath)) {
    pathname = pathname.slice(basePath.length) || '/';
  }

  // Native Expo Go clients send an expo-platform header; route them to their
  // platform manifest regardless of path.
  const platform = req.headers['expo-platform'];
  if (platform === 'ios' || platform === 'android') {
    if (pathname === '/' || pathname === '/manifest') {
      return serveNativeManifest(platform, res);
    }
    // Other asset requests from native clients fall through to static serving.
    return serveStaticFile(pathname, res);
  }

  const webRoot = getWebRoot();
  const acceptsHtml = String(req.headers.accept || '')
    .toLowerCase()
    .includes('text/html');

  // Browser navigations must receive the PWA shell, including `/` and deep
  // links. This check is intentionally explicit so the Expo Go landing page
  // can never be returned to an ordinary browser.
  if (acceptsHtml) {
    if (!webRoot) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Web PWA export is not available.');
    }
    return serveWebFile(webRoot, pathname, req, res);
  }

  // Non-navigation browser requests are static PWA assets. Do not fall back
  // to the Expo Go QR page when an asset or export is unavailable.
  if (webRoot) {
    return serveWebFile(webRoot, pathname, req, res);
  }

  res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Web PWA export is not available.');
});

const port = parseInt(process.env.PORT || '3000', 10);
server.listen(port, '0.0.0.0', () => {
  console.log(`Serving static Expo build on port ${port}`);
  console.log(`Web PWA: ${getWebRoot() ? 'ready' : 'not built yet'}`);
});
