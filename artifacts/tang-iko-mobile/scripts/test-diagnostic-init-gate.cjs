/*
 * Focused regression test for TANG-DIAG-004 initialization gating.
 *
 * Uses Node's built-in assertions and transpiles only diagnosticLogger.ts in
 * memory so AsyncStorage can be replaced with a controlled failing mock.
 * No test framework or package is required.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const loggerSource = fs.readFileSync(
  path.join(__dirname, '..', 'services', 'diagnosticLogger.ts'),
  'utf8'
);

function loadLogger(storage) {
  const compiled = ts.transpileModule(loggerSource, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  const testModule = { exports: {} };
  const localRequire = (request) => {
    if (request === '@react-native-async-storage/async-storage') {
      return { __esModule: true, default: storage };
    }
    return require(request);
  };
  new Function('exports', 'require', 'module', '__filename', '__dirname', compiled)(
    testModule.exports,
    localRequire,
    testModule,
    path.join(__dirname, '..', 'services', 'diagnosticLogger.ts'),
    path.join(__dirname, '..', 'services')
  );
  return testModule.exports;
}

async function expectReject(promise, description) {
  const result = await Promise.allSettled([promise]);
  assert.equal(result[0].status, 'rejected', description);
}

async function testStartWaitsForInitialization() {
  let releaseRead;
  const writes = [];
  const storage = {
    getItem: () => new Promise((resolve) => { releaseRead = resolve; }),
    setItem: async (_key, value) => { writes.push(value); },
    removeItem: async () => {},
  };
  const logger = loadLogger(storage);

  const initialization = logger.initializeDiagnostics();
  const start = logger.recordDiagnosticCheckpoint('ROOM_CONNECT_START', {
    screen: 'diagnostic-test',
  });
  let startSettled = false;
  start.finally(() => { startSettled = true; }).catch(() => {});

  await Promise.resolve();
  assert.equal(startSettled, false, 'START must wait for pending initialization');
  releaseRead(null);
  await Promise.all([initialization, start]);
  assert.equal(writes.length, 2, 'session and START checkpoint must both persist');
}

async function testStartRejectsWhenInitializationPersistenceFails() {
  let setCalls = 0;
  const storage = {
    getItem: async () => null,
    setItem: async () => {
      setCalls += 1;
      throw new Error('AsyncStorage unavailable');
    },
    removeItem: async () => {},
  };
  const logger = loadLogger(storage);

  const initialization = logger.initializeDiagnostics();
  const startDuringInitialization = logger.recordDiagnosticCheckpoint('VIDEO_PUBLISH_START', {
    screen: 'diagnostic-test',
  });
  await expectReject(initialization, 'initialization must reject on persistence failure');
  await expectReject(
    startDuringInitialization,
    'START must reject when its pending initialization cannot persist'
  );
  await expectReject(
    logger.recordDiagnosticCheckpoint('LOCAL_VIDEO_RENDER_START', { screen: 'diagnostic-test' }),
    'a later START must retry and reject until durable storage is available'
  );
  assert.equal(setCalls, 2, 'both initialization attempts must reach the failing durable write');
}

async function testNativeBoundaryDoesNotRunWhenStartWriteFails() {
  let setCalls = 0;
  const storage = {
    getItem: async () => null,
    setItem: async () => {
      setCalls += 1;
      if (setCalls === 2) throw new Error('START persistence failed');
    },
    removeItem: async () => {},
  };
  const logger = loadLogger(storage);
  await logger.initializeDiagnostics();

  let nativeBoundaryRan = false;
  await logger.recordDiagnosticCheckpoint('CAMERA_TRACK_CREATE_START', {
    screen: 'diagnostic-test',
  }).then(() => {
    nativeBoundaryRan = true;
  }).catch(() => {});

  assert.equal(nativeBoundaryRan, false, 'native-boundary continuation must stay gated');
  const report = await logger.reportDiagnostics();
  assert.equal(
    report.includes('CAMERA_TRACK_CREATE_START'),
    false,
    'failed START must not leak into the in-memory report'
  );
}

async function testStartRejectsWhenInitializationReadFails() {
  const storage = {
    getItem: async () => { throw new Error('AsyncStorage read unavailable'); },
    setItem: async () => { throw new Error('setItem must not be reached'); },
    removeItem: async () => {},
  };
  const logger = loadLogger(storage);
  await expectReject(
    logger.recordDiagnosticCheckpoint('ROOM_CREATE_START', { screen: 'diagnostic-test' }),
    'START must reject when the existing diagnostic store cannot be read'
  );
}

Promise.resolve()
  .then(testStartWaitsForInitialization)
  .then(testStartRejectsWhenInitializationPersistenceFails)
  .then(testNativeBoundaryDoesNotRunWhenStartWriteFails)
  .then(testStartRejectsWhenInitializationReadFails)
  .then(() => console.log('diagnostic initialization gate tests passed'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });