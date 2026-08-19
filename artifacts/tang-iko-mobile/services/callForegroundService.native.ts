import { NativeModules, Platform } from 'react-native';

type CallForegroundServiceModule = {
  start(useCamera: boolean): Promise<void>;
  stop(): Promise<void>;
  isRunning(): Promise<boolean>;
};

const nativeService = NativeModules.CallForegroundService as
  | CallForegroundServiceModule
  | undefined;

let startOperation: Promise<void> | null = null;
let serviceStarted = false;
let serviceUsesCamera = false;

function requireNativeService(): CallForegroundServiceModule {
  if (!nativeService) {
    throw new Error(
      'Call foreground service is unavailable. Rebuild the Android development client.',
    );
  }
  return nativeService;
}

export async function startCallForegroundService(useCamera: boolean): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (startOperation) return startOperation;

  const service = requireNativeService();
  if (serviceStarted) {
    if (await service.isRunning()) {
      if (!useCamera || serviceUsesCamera) return;
    } else {
      serviceStarted = false;
      serviceUsesCamera = false;
    }
  }
  const pending = service.start(useCamera).then(() => {
    serviceStarted = true;
    serviceUsesCamera = serviceUsesCamera || useCamera;
  });
  startOperation = pending;
  try {
    await pending;
  } finally {
    if (startOperation === pending) startOperation = null;
  }
}

export async function stopCallForegroundService(): Promise<void> {
  if (Platform.OS !== 'android' || !nativeService) return;

  const pendingStart = startOperation;
  if (pendingStart) {
    try {
      await pendingStart;
    } catch {
      // A failed start has no foreground service to stop.
    }
  }

  try {
    await nativeService.stop();
  } finally {
    serviceStarted = false;
    serviceUsesCamera = false;
  }
}

export async function isCallForegroundServiceRunning(): Promise<boolean> {
  if (Platform.OS !== 'android' || !nativeService) return false;
  return nativeService.isRunning();
}