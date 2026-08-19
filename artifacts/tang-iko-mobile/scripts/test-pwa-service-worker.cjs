const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const origin = 'https://tang-iko.test';
const workerPath = path.join(
  __dirname,
  '..',
  'static-build',
  'web',
  'sw.js',
);

if (!fs.existsSync(workerPath)) {
  throw new Error('Build the web export before running this test: pnpm run build');
}

const workerSource = fs.readFileSync(workerPath, 'utf8');
assert.equal(
  workerSource.includes('__PWA_BUILD_ID__'),
  false,
  'The built worker must include a build-specific cache revision',
);
assert.equal(
  workerSource.includes('__EXPO_PRECACHE_URLS__'),
  false,
  'The built worker must include its exported Expo asset manifest',
);

const handlers = {};
const stores = new Map();
let fetchImpl = async () => {
  throw new Error('Network was not configured for this test');
};

function requestKey(request) {
  const value = typeof request === 'string' ? request : request.url;
  return value.startsWith('/') ? `${origin}${value}` : value;
}

function response(source) {
  return {
    ok: true,
    source,
    clone() {
      return response(source);
    },
  };
}

function createCache(name) {
  if (!stores.has(name)) stores.set(name, new Map());
  const store = stores.get(name);

  return {
    async addAll(urls) {
      for (const url of urls) {
        store.set(requestKey(url), response('precache'));
      }
    },
    async put(request, cachedResponse) {
      store.set(requestKey(request), cachedResponse);
    },
  };
}

const caches = {
  open: async (name) => createCache(name),
  match: async (request, options = {}) => {
    const key = requestKey(request);
    if (options.cacheName) return stores.get(options.cacheName)?.get(key);
    for (const store of stores.values()) {
      if (store.has(key)) return store.get(key);
    }
    return undefined;
  },
  keys: async () => [...stores.keys()],
  delete: async (name) => stores.delete(name),
};

const context = {
  self: {
    location: { origin },
    addEventListener(type, handler) {
      handlers[type] = handler;
    },
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  },
  caches,
  fetch: (...args) => fetchImpl(...args),
  Response: { error: () => ({ ok: false, source: 'error' }) },
  URL,
  Promise,
};

vm.runInNewContext(workerSource, context, { filename: workerPath });

async function runLifecycle(type) {
  const waitUntil = [];
  handlers[type]({
    waitUntil(promise) {
      waitUntil.push(promise);
    },
  });
  await Promise.all(waitUntil);
}

async function dispatchFetch(pathname) {
  const waitUntil = [];
  let responsePromise;

  handlers.fetch({
    request: {
      method: 'GET',
      url: `${origin}${pathname}`,
    },
    waitUntil(promise) {
      waitUntil.push(promise);
    },
    respondWith(promise) {
      responsePromise = promise;
    },
  });

  const result = await responsePromise;
  await Promise.all(waitUntil);
  return result;
}

(async () => {
  // Simulate an installed older worker before the current worker begins its
  // install. Its cache must survive until the new worker has precached assets.
  stores.set('tang-iko-shell-v3', new Map());

  await runLifecycle('install');

  const cacheNamesAfterInstall = await caches.keys();
  const shellCacheName = cacheNamesAfterInstall.find((name) =>
    name.startsWith('tang-iko-shell-v4-'),
  );
  assert.ok(shellCacheName, 'The current shell cache should be created at install');
  assert.ok(
    cacheNamesAfterInstall.includes('tang-iko-shell-v3'),
    'The previous cache must remain available until activation',
  );

  const shellCache = stores.get(shellCacheName);
  const precachedBundle = [...shellCache.keys()].find((url) =>
    url.includes('/_expo/static/js/'),
  );
  const precachedStylesheet = [...shellCache.keys()].find((url) =>
    url.includes('/_expo/static/css/'),
  );
  assert.ok(precachedBundle, 'The exported Expo JavaScript bundle must be precached');
  assert.ok(
    precachedStylesheet,
    'The exported Expo stylesheet must be precached',
  );

  await runLifecycle('activate');
  assert.equal(
    stores.has('tang-iko-shell-v3'),
    false,
    'The previous cache should be removed only after the new install completed',
  );

  // Simulate closing the PWA after an upgrade and reopening with no network.
  fetchImpl = async () => {
    throw new Error('offline');
  };
  const offlineBundle = await dispatchFetch(
    new URL(precachedBundle).pathname,
  );
  assert.equal(
    offlineBundle.source,
    'precache',
    'A cached Expo bundle must be served while offline after activation',
  );
  const offlineStylesheet = await dispatchFetch(
    new URL(precachedStylesheet).pathname,
  );
  assert.equal(
    offlineStylesheet.source,
    'precache',
    'A cached Expo stylesheet must be served while offline after activation',
  );

  // Reconnect and confirm a cached bundle returns immediately while a fresh
  // copy is written to the runtime cache for the next request.
  fetchImpl = async () => response('revalidated');
  const staleBundle = await dispatchFetch(new URL(precachedBundle).pathname);
  assert.equal(
    staleBundle.source,
    'precache',
    'A cached bundle should be returned before background revalidation finishes',
  );
  const runtimeCacheName = (await caches.keys()).find((name) =>
    name.startsWith('tang-iko-runtime-v4-'),
  );
  assert.equal(
    stores.get(runtimeCacheName).get(precachedBundle).source,
    'revalidated',
    'Reconnected requests must refresh the runtime cache',
  );

  console.log(
    'PWA service-worker test passed: offline fresh/upgrade startup and stale-while-revalidate are covered.',
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});