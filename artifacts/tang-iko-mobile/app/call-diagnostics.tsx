/**
 * app/call-diagnostics.tsx — TANG-DIAG-005
 *
 * Internal Call Diagnostics screen.
 * Shows app version info, previous and current diagnostic sessions,
 * chronological checkpoints, last successful checkpoint, and last error.
 *
 * Buttons: "Copy Diagnostic Report" and "Clear Logs".
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Feather from '@expo/vector-icons/Feather';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { useRouter } from 'expo-router';
import appConfig from '../app.json';
import { useTheme } from '@/context/ThemeContext';
import {
  type DiagnosticCheckpointRecord,
  type DiagnosticSession,
  type DiagnosticStore,
  clearDiagnostics,
  reportDiagnostics,
  subscribeToDiagnostics,
} from '@/services/diagnosticLogger';

// ─── App build info ────────────────────────────────────────────────────────────

const STATIC_EXPO_CONFIG = appConfig.expo;
const APP_VERSION = STATIC_EXPO_CONFIG.version ?? Constants.expoConfig?.version ?? '—';
const EXPO_EXTRA = Constants.expoConfig?.extra as Record<string, unknown> | undefined;

const VERSION_CODE = (
  STATIC_EXPO_CONFIG.android?.versionCode ??
  Constants.expoConfig?.android?.versionCode ??
  Constants.expoConfig?.ios?.buildNumber ??
  EXPO_EXTRA?.androidVersionCode ??
  '—'
).toString();

// Use the actual runtime version string from Constants; fall back to the
// runtimeVersion field in the config (which may be an object with a policy key).
const _runtimeVersionRaw = Constants.expoConfig?.runtimeVersion as
  | string
  | { policy: string }
  | undefined;
const RUNTIME_STR: string =
  Constants.expoRuntimeVersion != null && Constants.expoRuntimeVersion !== ''
    ? Constants.expoRuntimeVersion
    : typeof _runtimeVersionRaw === 'string'
      ? _runtimeVersionRaw
      : typeof _runtimeVersionRaw === 'object' && _runtimeVersionRaw != null
        ? `policy:${_runtimeVersionRaw.policy}`
        : APP_VERSION;

// Build profile: read from extra.buildProfile (set by EAS at build time),
// fall back to a safe heuristic from executionEnvironment.
const _extraBuildProfile = EXPO_EXTRA?.buildProfile;
const _extraBuildMarker =
  STATIC_EXPO_CONFIG.extra?.diagnosticBuild ?? EXPO_EXTRA?.diagnosticBuild;
const BUILD_PROFILE: string =
  typeof _extraBuildProfile === 'string' && _extraBuildProfile !== ''
    ? _extraBuildProfile
    : Constants.executionEnvironment === ExecutionEnvironment.StoreClient
      ? 'production'
      : Constants.executionEnvironment === ExecutionEnvironment.Standalone
        ? 'production'
        : Constants.executionEnvironment === ExecutionEnvironment.Bare
          ? 'development'
          : Constants.executionEnvironment ?? 'unknown';

// Build info object passed to reportDiagnostics so the report header is complete
const BUILD_INFO = {
  version:      APP_VERSION,
  versionCode:  VERSION_CODE,
  runtime:      RUNTIME_STR,
  buildProfile: BUILD_PROFILE,
  buildMarker:
    typeof _extraBuildMarker === 'string' && _extraBuildMarker !== ''
      ? _extraBuildMarker
      : undefined,
} as const;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function fmtTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour:   '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function fmtDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function getLastSuccessful(
  cps: DiagnosticCheckpointRecord[]
): DiagnosticCheckpointRecord | undefined {
  for (let i = cps.length - 1; i >= 0; i--) {
    const checkpoint = cps[i].checkpoint;
    if (
      !cps[i].error &&
      (
        checkpoint.endsWith('_OK') ||
        checkpoint.endsWith('_READY') ||
        checkpoint.endsWith('_RESULT') ||
        checkpoint.endsWith('_FOUND') ||
        checkpoint === 'CALL_CONNECTED'
      )
    ) {
      return cps[i];
    }
  }
  return undefined;
}

function getLastError(
  cps: DiagnosticCheckpointRecord[]
): DiagnosticCheckpointRecord | undefined {
  for (let i = cps.length - 1; i >= 0; i--) {
    if (cps[i].error) return cps[i];
  }
  return undefined;
}

/**
 * shareOrCopyReport — on web uses navigator.clipboard when available;
 * on native uses React Native Share (no new dependency).
 * Returns whether the content was copied to clipboard (true) or only shared (false).
 */
async function shareOrCopyReport(text: string): Promise<boolean> {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    return true; // actually copied
  }
  // React Native Share — no expo-clipboard dependency
  await Share.share({ message: text, title: 'Tang Ikô Diagnostic Report' });
  return false; // shared via sheet, not copied to clipboard
}

// ─── Sub-components ────────────────────────────────────────────────────────────

function InfoRow({
  label,
  value,
  colors,
}: {
  label:  string;
  value:  string;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  return (
    <View style={compStyles.infoRow} testID={`info-row-${label}`}>
      <Text style={[compStyles.infoLabel, { color: colors.textMuted }]}>{label}</Text>
      <Text
        style={[compStyles.infoValue, { color: colors.text }]}
        selectable
        testID={`info-value-${label}`}
      >
        {value}
      </Text>
    </View>
  );
}

function CheckpointRow({
  cp,
  index,
  colors,
}: {
  cp:     DiagnosticCheckpointRecord;
  index:  number;
  colors: ReturnType<typeof useTheme>['colors'];
}) {
  const hasError = !!cp.error;
  return (
    <View
      style={[
        compStyles.cpRow,
        { borderLeftColor: hasError ? colors.destructive : colors.primary },
      ]}
      testID={`checkpoint-row-${index}`}
    >
      <Text style={[compStyles.cpTime, { color: colors.textMuted }]} selectable>
        {fmtTime(cp.timestamp)}
      </Text>
      <Text
        style={[compStyles.cpName, { color: hasError ? colors.destructive : colors.text }]}
        selectable
      >
        {cp.checkpoint}
      </Text>
      <Text style={[compStyles.cpMeta, { color: colors.textMuted }]} selectable>
        {cp.screen}
        {cp.callId   ? ` · ${cp.callId}`   : ''}
        {cp.callType ? ` · ${cp.callType}` : ''}
        {cp.status   ? ` · ${cp.status}`   : ''}
      </Text>
      {cp.error ? (
        <Text style={[compStyles.cpError, { color: colors.destructive }]} selectable>
          {cp.error}
        </Text>
      ) : null}
      {cp.metadata ? (
        <Text style={[compStyles.cpMeta, { color: colors.textMuted }]} selectable>
          {JSON.stringify(cp.metadata)}
        </Text>
      ) : null}
    </View>
  );
}

function SessionBlock({
  session,
  label,
  colors,
  isHighContrast,
}: {
  session:        DiagnosticSession;
  label:          string;
  colors:         ReturnType<typeof useTheme>['colors'];
  isHighContrast: boolean;
}) {
  const [expanded, setExpanded] = useState(label === 'Current Session');
  const lastOk  = getLastSuccessful(session.checkpoints);
  const lastErr = getLastError(session.checkpoints);

  return (
    <View
      style={[compStyles.sessionBlock, { backgroundColor: colors.surface, borderColor: colors.border }]}
      testID={`session-block-${label.replace(/\s+/g, '-').toLowerCase()}`}
    >
      {/* Header */}
      <Pressable
        onPress={() => setExpanded(e => !e)}
        style={compStyles.sessionHeader}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${session.checkpoints.length} checkpoints. Tap to ${expanded ? 'collapse' : 'expand'}`}
        testID={`session-toggle-${label.replace(/\s+/g, '-').toLowerCase()}`}
      >
        <View style={compStyles.sessionHeaderLeft}>
          <Feather
            name={label === 'Current Session' ? 'activity' : 'clock'}
            size={isHighContrast ? 18 : 14}
            color={colors.primary}
          />
          <Text
            style={[
              compStyles.sessionLabel,
              { color: colors.text, fontSize: isHighContrast ? 16 : 13 },
            ]}
          >
            {label}
          </Text>
          {session.interrupted && (
            <View style={[compStyles.badge, { backgroundColor: colors.destructive }]}>
              <Text style={compStyles.badgeText}>INTERRUPTED</Text>
            </View>
          )}
        </View>
        <Feather
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={colors.textMuted}
        />
      </Pressable>

      {/* Summary rows */}
      <View style={compStyles.sessionMeta}>
        <Text style={[compStyles.metaText, { color: colors.textMuted }]} selectable>
          Started: {fmtDateTime(session.startedAt)}
        </Text>
        {session.endedAt ? (
          <Text style={[compStyles.metaText, { color: colors.textMuted }]} selectable>
            Ended: {fmtDateTime(session.endedAt)}
          </Text>
        ) : null}
        <Text style={[compStyles.metaText, { color: colors.textMuted }]} selectable>
          Checkpoints: {session.checkpoints.length}
        </Text>
      </View>

      {/* Last successful / last error summary */}
      {lastOk && (
        <View
          style={[
            compStyles.summaryRow,
            { borderColor: colors.primary + '40', backgroundColor: colors.primary + '10' },
          ]}
          testID="last-successful-checkpoint"
        >
          <Feather name="check-circle" size={12} color={colors.primary} />
          <Text style={[compStyles.summaryText, { color: colors.primary }]} selectable>
            Last OK: {lastOk.checkpoint} @ {fmtTime(lastOk.timestamp)}
          </Text>
        </View>
      )}
      {lastErr && (
        <View
          style={[
            compStyles.summaryRow,
            { borderColor: colors.destructive + '40', backgroundColor: colors.destructive + '10' },
          ]}
          testID="last-error-checkpoint"
        >
          <Feather name="alert-circle" size={12} color={colors.destructive} />
          <Text style={[compStyles.summaryText, { color: colors.destructive }]} selectable>
            Last Error: {lastErr.checkpoint} — {lastErr.error}
          </Text>
        </View>
      )}

      {/* Checkpoint list */}
      {expanded && session.checkpoints.length > 0 && (
        <View style={compStyles.cpList} testID="checkpoint-list">
          {session.checkpoints.map((cp, i) => (
            <CheckpointRow key={i} cp={cp} index={i} colors={colors} />
          ))}
        </View>
      )}
      {expanded && session.checkpoints.length === 0 && (
        <Text style={[compStyles.emptyText, { color: colors.textMuted }]}>
          No checkpoints recorded.
        </Text>
      )}
    </View>
  );
}

// ─── Main screen ───────────────────────────────────────────────────────────────

export default function CallDiagnosticsScreen() {
  const { colors, isHighContrast, minTouchTarget } = useTheme();
  const insets  = useSafeAreaInsets();
  const router  = useRouter();
  const topPad  = Platform.OS === 'web' ? 67 : insets.top;

  const [store, setStore]       = useState<DiagnosticStore | null>(null);
  const [copying, setCopying]   = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearConfirmVisible, setClearConfirmVisible] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);
  const reportActionLabel =
    Platform.OS === 'web' ? 'Copy Diagnostic Report' : 'Share Diagnostic Report';

  useEffect(() => {
    unsubRef.current = subscribeToDiagnostics(setStore);
    return () => { unsubRef.current?.(); };
  }, []);

  // ── Sessions ────────────────────────────────────────────────────────────────
  const sessions: Array<{ session: DiagnosticSession; label: string }> = [];
  if (store) {
    for (let i = 0; i < store.sessions.length; i++) {
      const isLast = i === store.sessions.length - 1;
      const prevIndex = store.sessions.length - 1 - i;
      sessions.push({
        session: store.sessions[i],
        label:   isLast
          ? 'Current Session'
          : prevIndex > 0
            ? `Previous Session ${prevIndex}`
            : 'Previous Session',
      });
    }
  }

  // ── Actions ─────────────────────────────────────────────────────────────────
  const handleCopy = useCallback(async () => {
    setCopying(true);
    setActionMessage(null);
    try {
      const report  = await reportDiagnostics(BUILD_INFO);
      const copied  = await shareOrCopyReport(report);
      setActionMessage(
        copied
          ? 'Diagnostic report copied to clipboard.'
          : 'Diagnostic report opened in the device share sheet.'
      );
    } catch {
      setActionMessage(
        Platform.OS === 'web'
          ? 'Could not copy the report. Select the diagnostic text and copy it manually.'
          : 'Could not open the device share sheet.'
      );
    } finally {
      setCopying(false);
    }
  }, []);

  const handleClear = useCallback(() => {
    setActionMessage(null);
    setClearConfirmVisible(true);
  }, []);

  const confirmClear = useCallback(async () => {
    setClearing(true);
    try {
      await clearDiagnostics();
      setClearConfirmVisible(false);
      setActionMessage('Diagnostics cleared.');
    } catch {
      setActionMessage('Could not clear diagnostics.');
    } finally {
      setClearing(false);
    }
  }, []);

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <View
      style={[styles.root, { backgroundColor: colors.background }]}
      testID="call-diagnostics-screen"
    >
      {/* Header */}
      <SafeAreaView>
        <View
          style={[styles.header, { paddingTop: topPad + 4, borderBottomColor: colors.border }]}
        >
          <Pressable
            onPress={() => router.back()}
            style={styles.backBtn}
            accessibilityLabel="Go back"
            accessibilityRole="button"
            testID="back-button"
            hitSlop={8}
          >
            <Feather name="arrow-left" size={isHighContrast ? 24 : 20} color={colors.text} />
          </Pressable>
          <Feather name="activity" size={isHighContrast ? 24 : 20} color={colors.primary} />
          <Text
            style={[styles.headerTitle, { color: colors.text, fontSize: isHighContrast ? 20 : 17 }]}
          >
            Call Diagnostics
          </Text>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 100) },
        ]}
        showsVerticalScrollIndicator={false}
        testID="diagnostics-scroll"
      >
        {/* ── App Info ────────────────────────────────────────────────────── */}
        <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>APP BUILD</Text>
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <InfoRow label="Version"       value={APP_VERSION}   colors={colors} />
          <InfoRow label="Version Code"  value={VERSION_CODE}  colors={colors} />
          <InfoRow label="Runtime"       value={RUNTIME_STR}   colors={colors} />
          <InfoRow label="Build Profile" value={BUILD_PROFILE} colors={colors} />
          {BUILD_INFO.buildMarker ? (
            <InfoRow label="Build Marker" value={BUILD_INFO.buildMarker} colors={colors} />
          ) : null}
          <InfoRow label="Platform"      value={Platform.OS}   colors={colors} />
        </View>

        {/* ── Interruption banner ─────────────────────────────────────────── */}
        {store?.previousSessionInterrupted && (
          <View
            style={[
              styles.interruptBanner,
              { backgroundColor: colors.destructive + '18', borderColor: colors.destructive },
            ]}
            accessible
            accessibilityRole="alert"
            testID="interrupted-banner"
          >
            <Feather name="alert-triangle" size={16} color={colors.destructive} />
            <View style={styles.interruptText}>
              <Text style={[styles.interruptTitle, { color: colors.destructive }]}>
                PREVIOUS_SESSION_INTERRUPTED
              </Text>
              <Text style={[styles.interruptBody, { color: colors.textMuted }]}>
                The previous app session did not end cleanly (no shutdown checkpoint recorded).
                This may indicate a crash or OS-forced termination — no native causation is implied.
              </Text>
              {store.previousSessionFinalCheckpoint && (
                <Text style={[styles.interruptFinal, { color: colors.textMuted }]} selectable>
                  Final checkpoint: {store.previousSessionFinalCheckpoint.checkpoint}
                  {' '}@ {fmtTime(store.previousSessionFinalCheckpoint.timestamp)}
                </Text>
              )}
            </View>
          </View>
        )}

        {/* ── Sessions ────────────────────────────────────────────────────── */}
        <Text style={[styles.sectionLabel, { color: colors.textMuted, marginTop: 20 }]}>
          SESSIONS
        </Text>

        {!store ? (
          <View style={styles.loadingRow} testID="loading-indicator">
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={[styles.loadingText, { color: colors.textMuted }]}>Loading…</Text>
          </View>
        ) : sessions.length === 0 ? (
          <Text style={[styles.emptyText, { color: colors.textMuted }]} testID="no-sessions">
            No sessions recorded yet.
          </Text>
        ) : (
          // Reverse: current session on top
          [...sessions].reverse().map(({ session, label }) => (
            <SessionBlock
              key={session.sessionId}
              session={session}
              label={label}
              colors={colors}
              isHighContrast={isHighContrast}
            />
          ))
        )}

        {/* ── Action buttons ──────────────────────────────────────────────── */}
        <View style={styles.actions}>
          <Pressable
            onPress={handleCopy}
            disabled={copying}
            style={({ pressed }) => [
              styles.btn,
              {
                backgroundColor: colors.primary,
                opacity:         pressed || copying ? 0.75 : 1,
                minHeight:       minTouchTarget,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel={reportActionLabel}
            accessibilityHint={
              Platform.OS === 'web'
                ? 'Copies the safe diagnostic report to the clipboard'
                : 'Opens the device share sheet for the safe diagnostic report'
            }
            testID="copy-diagnostic-report"
          >
            {copying ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Feather name={Platform.OS === 'web' ? 'copy' : 'share-2'} size={16} color="#fff" />
            )}
            <Text style={styles.btnText}>{reportActionLabel}</Text>
          </Pressable>

          <Pressable
            onPress={handleClear}
            disabled={clearing}
            style={({ pressed }) => [
              styles.btn,
              styles.btnDestructive,
              {
                borderColor:     colors.destructive,
                backgroundColor: colors.destructive + '15',
                opacity:         pressed || clearing ? 0.75 : 1,
                minHeight:       minTouchTarget,
              },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Clear Logs"
            testID="clear-diagnostics"
          >
            {clearing ? (
              <ActivityIndicator size="small" color={colors.destructive} />
            ) : (
              <Feather name="trash-2" size={16} color={colors.destructive} />
            )}
            <Text style={[styles.btnText, { color: colors.destructive }]}>Clear Logs</Text>
          </Pressable>

          {actionMessage ? (
            <Text
              style={[styles.actionMessage, { color: colors.textMuted }]}
              accessibilityLiveRegion="polite"
              selectable
              testID="diagnostic-action-message"
            >
              {actionMessage}
            </Text>
          ) : null}
        </View>
      </ScrollView>

      <Modal
        visible={clearConfirmVisible}
        transparent
        animationType="fade"
        onRequestClose={() => {
          if (!clearing) setClearConfirmVisible(false);
        }}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
            accessible
            accessibilityViewIsModal
            testID="clear-diagnostics-confirmation"
          >
            <Feather name="alert-triangle" size={24} color={colors.destructive} />
            <Text style={[styles.modalTitle, { color: colors.text }]}>Clear Logs?</Text>
            <Text style={[styles.modalBody, { color: colors.textMuted }]}>
              Remove all recorded diagnostic sessions and checkpoints?
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setClearConfirmVisible(false)}
                disabled={clearing}
                style={[
                  styles.modalButton,
                  { borderColor: colors.border, minHeight: minTouchTarget },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Cancel clearing diagnostics"
                testID="cancel-clear-diagnostics"
              >
                <Text style={[styles.modalButtonText, { color: colors.text }]}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={confirmClear}
                disabled={clearing}
                style={[
                  styles.modalButton,
                  { backgroundColor: colors.destructive, minHeight: minTouchTarget },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Confirm clear diagnostics"
                testID="confirm-clear-diagnostics"
              >
                {clearing ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={[styles.modalButtonText, { color: '#fff' }]}>Clear</Text>
                )}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  root:   { flex: 1 },
  header: {
    flexDirection:     'row',
    alignItems:        'center',
    gap:               10,
    paddingHorizontal: 16,
    paddingBottom:     14,
    borderBottomWidth: 1,
  },
  backBtn:     { padding: 4, marginRight: 2 },
  headerTitle: { fontWeight: '700', flex: 1 },

  content: { paddingHorizontal: 16, paddingTop: 18 },

  sectionLabel: {
    fontSize:      11,
    fontWeight:    '700',
    letterSpacing: 1.2,
    marginBottom:  8,
    marginLeft:    2,
  },

  card: {
    borderRadius:      12,
    borderWidth:       1,
    paddingVertical:   4,
    paddingHorizontal: 14,
    marginBottom:      16,
  },

  interruptBanner: {
    flexDirection:     'row',
    alignItems:        'flex-start',
    gap:               10,
    borderRadius:      12,
    borderWidth:       1.5,
    padding:           14,
    marginBottom:      8,
  },
  interruptText:  { flex: 1 },
  interruptTitle: { fontWeight: '800', fontSize: 12, marginBottom: 4, letterSpacing: 0.5 },
  interruptBody:  { fontSize: 12, lineHeight: 18 },
  interruptFinal: { fontSize: 11, marginTop: 6, fontStyle: 'italic' },

  loadingRow:  { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16 },
  loadingText: { fontSize: 13 },
  emptyText:   { fontSize: 13, textAlign: 'center', padding: 24 },

  actions: { gap: 12, marginTop: 24 },
  actionMessage: {
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  btn: {
    flexDirection:   'row',
    alignItems:      'center',
    justifyContent:  'center',
    gap:             8,
    borderRadius:    14,
    paddingVertical: 14,
  },
  btnDestructive: {
    borderWidth:     1.5,
    backgroundColor: 'transparent',
  },
  btnText: {
    color:      '#ffffff',
    fontWeight: '700',
    fontSize:   15,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderWidth: 1,
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
  },
  modalTitle: {
    marginTop: 12,
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  modalBody: {
    marginTop: 8,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  modalActions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 20,
    width: '100%',
  },
  modalButton: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  modalButtonText: {
    fontSize: 14,
    fontWeight: '700',
  },
});

const compStyles = StyleSheet.create({
  infoRow: {
    flexDirection:     'row',
    justifyContent:    'space-between',
    alignItems:        'center',
    paddingVertical:   9,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(128,128,128,0.15)',
  },
  infoLabel: { fontSize: 12, fontWeight: '600' },
  infoValue: { fontSize: 13, fontWeight: '400', maxWidth: '65%', textAlign: 'right' },

  sessionBlock: {
    borderRadius: 12,
    borderWidth:  1,
    marginBottom: 12,
    overflow:     'hidden',
  },
  sessionHeader: {
    flexDirection:     'row',
    alignItems:        'center',
    justifyContent:    'space-between',
    paddingHorizontal: 14,
    paddingVertical:   12,
  },
  sessionHeaderLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  sessionLabel:      { fontWeight: '700' },

  badge: {
    borderRadius:      6,
    paddingHorizontal: 6,
    paddingVertical:   2,
  },
  badgeText: { color: '#fff', fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },

  sessionMeta: {
    paddingHorizontal: 14,
    paddingBottom:     8,
    gap:               2,
  },
  metaText: { fontSize: 11 },

  summaryRow: {
    flexDirection:    'row',
    alignItems:       'flex-start',
    gap:              6,
    marginHorizontal: 14,
    marginBottom:     8,
    padding:          8,
    borderRadius:     8,
    borderWidth:      1,
  },
  summaryText: { fontSize: 11, flex: 1, lineHeight: 16 },

  cpList: { paddingHorizontal: 14, paddingBottom: 12, gap: 4 },
  cpRow: {
    paddingLeft:     10,
    paddingVertical: 6,
    borderLeftWidth: 2,
    marginBottom:    2,
  },
  cpTime:  { fontSize: 10, fontFamily: Platform.OS !== 'web' ? undefined : 'monospace' },
  cpName:  { fontSize: 12, fontWeight: '600', marginTop: 1 },
  cpMeta:  { fontSize: 10, marginTop: 1 },
  cpError: { fontSize: 11, marginTop: 2, fontStyle: 'italic' },

  emptyText: { fontSize: 12, textAlign: 'center', padding: 16 },
});
