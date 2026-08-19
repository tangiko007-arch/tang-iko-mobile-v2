import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

type NavigatorWithStandalone = Navigator & { standalone?: boolean };

function isStandalone() {
  if (typeof window === 'undefined') return false;

  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as NavigatorWithStandalone).standalone === true
  );
}

function isIosBrowser() {
  if (typeof navigator === 'undefined') return false;

  return (
    /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/**
 * Provides an install path on platforms that expose one:
 * - Chrome / Edge: calls the deferred beforeinstallprompt event from a user tap.
 * - iOS Safari: explains the browser's Add to Home Screen flow.
 *
 * The component returns nothing for native builds and for already-installed web apps.
 */
export function PwaInstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosInstructions, setShowIosInstructions] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (Platform.OS !== 'web' || isStandalone()) return;

    setShowIosInstructions(isIosBrowser());

    const handleBeforeInstallPrompt = (event: Event) => {
      // Keep the browser prompt for our accessible, user-initiated Install button.
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setDeferredPrompt(null);
      setShowIosInstructions(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return;

    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
    }
  };

  if (
    Platform.OS !== 'web' ||
    dismissed ||
    (!deferredPrompt && !showIosInstructions)
  ) {
    return null;
  }

  const isIosOnly = !deferredPrompt && showIosInstructions;

  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      style={styles.container}
    >
      <View style={styles.content}>
        <View style={styles.copy}>
          <Text style={styles.title}>
            {isIosOnly ? 'Add Tang Ikô to your Home Screen' : 'Install Tang Ikô'}
          </Text>
          <Text style={styles.message}>
            {isIosOnly
              ? 'Tap Share, then choose “Add to Home Screen” to use Tang Ikô like an app.'
              : 'Install the app for quick access and a full-screen experience.'}
          </Text>
        </View>

        {!isIosOnly && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Install Tang Ikô"
            onPress={() => void install()}
            style={({ pressed }) => [styles.installButton, pressed && styles.pressed]}
          >
            <Text style={styles.installButtonText}>Install</Text>
          </Pressable>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss install message"
          hitSlop={12}
          onPress={() => setDismissed(true)}
          style={({ pressed }) => [styles.dismissButton, pressed && styles.pressed]}
        >
          <Text style={styles.dismissButtonText}>×</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 20,
    zIndex: 100,
  },
  content: {
    alignItems: 'center',
    backgroundColor: '#172033',
    borderColor: '#334155',
    borderRadius: 16,
    borderWidth: 1,
    elevation: 8,
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 16,
  },
  copy: {
    flex: 1,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 3,
  },
  message: {
    color: '#CBD5E1',
    fontSize: 12,
    lineHeight: 17,
  },
  installButton: {
    backgroundColor: '#008A44',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  installButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  dismissButton: {
    alignItems: 'center',
    height: 28,
    justifyContent: 'center',
    marginLeft: -4,
    width: 28,
  },
  dismissButtonText: {
    color: '#94A3B8',
    fontSize: 24,
    lineHeight: 26,
  },
  pressed: {
    opacity: 0.72,
  },
});