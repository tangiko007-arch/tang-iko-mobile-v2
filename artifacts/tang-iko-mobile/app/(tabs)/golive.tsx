/**
 * Emergency — Request Live Interpreter
 *
 * Replaces the previous "Go Live" streaming screen.
 * Dispatches an urgent request for an on-ground physical interpreter
 * to meet the user in person at their location.
 */

import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { requestEmergencyInterpreter } from '@/services/authApi';

// ─── Status steps shown in the dispatch modal ─────────────────────────────────
const DISPATCH_STEPS = [
  { icon: 'send'      as const, label: 'Request received'         },
  { icon: 'users'     as const, label: 'Locating available interpreter' },
  { icon: 'map-pin'   as const, label: 'Dispatcher notified'      },
  { icon: 'check-circle' as const, label: 'Interpreter en route'  },
];

export default function EmergencyScreen() {
  const colors  = useColors();
  const insets  = useSafeAreaInsets();
  const { session } = useAuth();

  const [addressDetails, setAddressDetails]             = useState('');
  const [situationDescription, setSituationDescription] = useState('');
  const [loading, setLoading]                           = useState(false);
  const [confirming, setConfirming]         = useState(false);
  const [dispatched, setDispatched]         = useState(false);
  const [dispatchMsg, setDispatchMsg]       = useState('');
  const [requestId, setRequestId]           = useState<string | null>(null);
  const [activeStep, setActiveStep]         = useState(0);

  const topPad    = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const user = session?.user;
  const lga  = user?.lga ?? 'your LGA';

  // ── Step 1: user taps the big button ──────────────────────────────────────
  const handleRequest = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    setConfirming(true);
  };

  // ── Step 2: user confirms in bottom sheet ─────────────────────────────────
  const handleConfirm = async () => {
    setConfirming(false);
    setLoading(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

    try {
      // Attempt to get GPS coordinates (best-effort, never blocks the request)
      let latitude:  number | undefined;
      let longitude: number | undefined;
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === 'granted') {
          const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
          latitude  = loc.coords.latitude;
          longitude = loc.coords.longitude;
        }
      } catch {
        // GPS unavailable — proceed without coordinates
      }

      const result = await requestEmergencyInterpreter(
        {
          addressDetails:       addressDetails.trim() || undefined,
          latitude,
          longitude,
          situationDescription: situationDescription.trim() || undefined,
        },
        session?.accessToken ?? ''
      );

      setRequestId(result.requestId);
      setDispatchMsg(result.message);
      setLoading(false);
      setDispatched(true);

      // Animate through status steps
      let step = 0;
      const tick = setInterval(() => {
        step += 1;
        setActiveStep(step);
        if (step >= DISPATCH_STEPS.length - 1) clearInterval(tick);
      }, 1400);
    } catch (err) {
      setLoading(false);
      Alert.alert(
        'Request failed',
        err instanceof Error ? err.message : 'Could not submit emergency request. Please try again.',
        [{ text: 'Retry', onPress: handleRequest }]
      );
    }
  };

  const handleDismiss = () => {
    setDispatched(false);
    setActiveStep(0);
    setAddressDetails('');
    setSituationDescription('');
    setRequestId(null);
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: bottomPad + 90 }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Emergency</Text>
        <Text style={[styles.headerSub, { color: colors.textMuted }]}>
          Request an on-ground sign language interpreter
        </Text>
      </View>

      {/* Info card */}
      <View style={[styles.infoCard, { backgroundColor: '#E63946' + '18', borderColor: '#E63946' + '44' }]}>
        <Feather name="alert-triangle" size={18} color="#E63946" />
        <Text style={[styles.infoText, { color: colors.text }]}>
          A certified NSL interpreter will be physically dispatched to your location.
          Use this for medical appointments, legal proceedings, or urgent communication needs.
        </Text>
      </View>

      {/* User context row */}
      <View style={[styles.contextCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.contextRow}>
          <Feather name="user" size={14} color={colors.primary} />
          <Text style={[styles.contextLabel, { color: colors.textMuted }]}>Name</Text>
          <Text style={[styles.contextValue, { color: colors.text }]}>
            {user?.fullName ?? user?.phone ?? '—'}
          </Text>
        </View>
        <View style={[styles.contextDivider, { backgroundColor: colors.border }]} />
        <View style={styles.contextRow}>
          <Feather name="map-pin" size={14} color={colors.primary} />
          <Text style={[styles.contextLabel, { color: colors.textMuted }]}>LGA</Text>
          <Text style={[styles.contextValue, { color: colors.text }]}>{lga}</Text>
        </View>
        <View style={[styles.contextDivider, { backgroundColor: colors.border }]} />
        <View style={styles.contextRow}>
          <Feather name="phone" size={14} color={colors.primary} />
          <Text style={[styles.contextLabel, { color: colors.textMuted }]}>Phone</Text>
          <Text style={[styles.contextValue, { color: colors.text }]}>
            {user?.phone ?? '—'}
          </Text>
        </View>
      </View>

      {/* Optional address detail */}
      <View style={styles.form}>
        <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
          LOCATION / ADDRESS DETAILS (optional)
        </Text>
        <TextInput
          style={[
            styles.input,
            { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border },
          ]}
          value={addressDetails}
          onChangeText={setAddressDetails}
          placeholder="e.g. University of Uyo Teaching Hospital, Block C, Ward 4"
          placeholderTextColor={colors.textMuted}
          multiline
          numberOfLines={3}
          maxLength={200}
          textAlignVertical="top"
        />
      </View>

      {/* Situation description */}
      <View style={styles.form}>
        <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
          EMERGENCY SITUATION (optional)
        </Text>
        <TextInput
          style={[
            styles.input,
            { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border },
          ]}
          value={situationDescription}
          onChangeText={setSituationDescription}
          placeholder="Briefly describe the situation needing urgent physical interpreter"
          placeholderTextColor={colors.textMuted}
          multiline
          numberOfLines={3}
          maxLength={300}
          textAlignVertical="top"
        />
      </View>

      {/* Emergency button */}
      <View style={styles.btnWrap}>
        <Pressable
          onPress={handleRequest}
          disabled={loading}
          style={({ pressed }) => [
            styles.emergencyBtn,
            {
              backgroundColor: loading ? '#E63946' + '88' : '#E63946',
              opacity:   pressed ? 0.87 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          {loading ? (
            <>
              <ActivityIndicator color="#FFFFFF" />
              <Text style={styles.emergencyBtnText}>Submitting request…</Text>
            </>
          ) : (
            <>
              <Feather name="alert-triangle" size={20} color="#FFFFFF" />
              <Text style={styles.emergencyBtnText}>Emergency — Request Physical Interpreter</Text>
            </>
          )}
        </Pressable>
        <Text style={[styles.btnNote, { color: colors.textMuted }]}>
          Your name, phone number, and LGA will be shared with the dispatch team.
        </Text>
      </View>

      {/* ── Confirmation bottom sheet ── */}
      <Modal
        visible={confirming}
        transparent
        animationType="slide"
        onRequestClose={() => setConfirming(false)}
        statusBarTranslucent
      >
        <Pressable style={styles.scrim} onPress={() => setConfirming(false)}>
          <View style={[styles.sheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.sheetHandle}>
              <View style={[styles.handleBar, { backgroundColor: colors.border }]} />
            </View>

            <View style={[styles.confirmIcon, { backgroundColor: '#E63946' + '18' }]}>
              <Feather name="alert-triangle" size={32} color="#E63946" />
            </View>

            <Text style={[styles.sheetTitle, { color: colors.text }]}>
              Confirm Emergency Request
            </Text>
            <Text style={[styles.sheetBody, { color: colors.textMuted }]}>
              A physical interpreter will be dispatched to meet you in{' '}
              <Text style={{ color: colors.text, fontWeight: '700' }}>{lga}</Text>.
              {'\n\n'}Your contact details will be shared with the dispatch coordinator.
            </Text>

            <View style={styles.sheetBtns}>
              <Pressable
                onPress={() => setConfirming(false)}
                style={({ pressed }) => [
                  styles.cancelBtn,
                  { backgroundColor: colors.muted, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <Text style={[styles.cancelBtnText, { color: colors.textMuted }]}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={handleConfirm}
                style={({ pressed }) => [
                  styles.confirmBtn,
                  { backgroundColor: '#E63946', opacity: pressed ? 0.85 : 1 },
                ]}
              >
                <Feather name="send" size={15} color="#FFFFFF" />
                <Text style={styles.confirmBtnText}>Dispatch Now</Text>
              </Pressable>
            </View>
          </View>
        </Pressable>
      </Modal>

      {/* ── Dispatch status modal ── */}
      <Modal
        visible={dispatched}
        transparent
        animationType="fade"
        onRequestClose={handleDismiss}
        statusBarTranslucent
      >
        <View style={styles.statusOverlay}>
          <View style={[styles.statusCard, { backgroundColor: colors.surface, borderColor: '#008A44' + '55' }]}>
            {/* Success icon */}
            <View style={[styles.successRing, { borderColor: '#008A44' + '44' }]}>
              <View style={[styles.successCore, { backgroundColor: '#008A44' }]}>
                <Feather name="check" size={28} color="#FFFFFF" />
              </View>
            </View>

            <Text style={[styles.statusTitle, { color: colors.text }]}>
              Interpreter Requested
            </Text>
            <Text style={[styles.statusMsg, { color: colors.textMuted }]}>
              {dispatchMsg || `Dispatch team notified for ${lga}`}
            </Text>

            {requestId && (
              <Text style={[styles.requestIdText, { color: colors.textMuted }]}>
                Request ID: {requestId.slice(0, 8).toUpperCase()}
              </Text>
            )}

            {/* Animated step list */}
            <View style={styles.stepList}>
              {DISPATCH_STEPS.map((step, i) => {
                const done    = i <= activeStep;
                const current = i === activeStep;
                return (
                  <View key={i} style={styles.stepRow}>
                    <View
                      style={[
                        styles.stepDot,
                        {
                          backgroundColor: done ? '#008A44' : colors.muted,
                          borderColor:     done ? '#008A44' : colors.border,
                        },
                      ]}
                    >
                      {current ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : done ? (
                        <Feather name="check" size={11} color="#FFFFFF" />
                      ) : (
                        <Feather name={step.icon} size={11} color={colors.textMuted} />
                      )}
                    </View>
                    <Text
                      style={[
                        styles.stepLabel,
                        { color: done ? colors.text : colors.textMuted, fontWeight: done ? '600' : '400' },
                      ]}
                    >
                      {step.label}
                    </Text>
                  </View>
                );
              })}
            </View>

            <Pressable
              onPress={handleDismiss}
              style={({ pressed }) => [
                styles.doneBtn,
                { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 },
              ]}
            >
              <Text style={styles.doneBtnText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },

  // Header
  header:      { paddingHorizontal: 16, paddingBottom: 12 },
  headerTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, marginBottom: 4 },
  headerSub:   { fontSize: 13, lineHeight: 19 },

  // Info card
  infoCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
  },
  infoText: { flex: 1, fontSize: 13, lineHeight: 19 },

  // Context card
  contextCard: {
    marginHorizontal: 16,
    marginBottom: 20,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  contextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  contextLabel: { fontSize: 12, fontWeight: '600', width: 44 },
  contextValue: { fontSize: 14, fontWeight: '500', flex: 1 },
  contextDivider: { height: 1, marginHorizontal: 16 },

  // Form
  form:       { paddingHorizontal: 16, marginBottom: 24 },
  fieldLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    minHeight: 80,
  },

  // Emergency button
  btnWrap:      { paddingHorizontal: 16, marginBottom: 8 },
  emergencyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 16,
    paddingVertical: 18,
    marginBottom: 10,
    shadowColor: '#E63946',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 6,
  },
  emergencyBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', letterSpacing: 0.2 },
  btnNote:          { fontSize: 11, textAlign: 'center', lineHeight: 16 },

  // Confirmation sheet
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    paddingBottom: 36,
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  sheetHandle:  { alignItems: 'center', paddingTop: 10, paddingBottom: 16, width: '100%' },
  handleBar:    { width: 38, height: 4, borderRadius: 2 },
  confirmIcon:  { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  sheetTitle:   { fontSize: 20, fontWeight: '800', textAlign: 'center', marginBottom: 10 },
  sheetBody:    { fontSize: 14, lineHeight: 21, textAlign: 'center', marginBottom: 28 },
  sheetBtns:    { flexDirection: 'row', gap: 12, width: '100%' },
  cancelBtn:    { flex: 1, borderRadius: 14, paddingVertical: 15, alignItems: 'center' },
  cancelBtnText:{ fontSize: 15, fontWeight: '700' },
  confirmBtn:   { flex: 2, flexDirection: 'row', gap: 8, borderRadius: 14, paddingVertical: 15, alignItems: 'center', justifyContent: 'center' },
  confirmBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },

  // Dispatch status modal
  statusOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  statusCard: {
    width: '100%',
    borderRadius: 24,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
  },
  successRing: { width: 88, height: 88, borderRadius: 44, borderWidth: 3, alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  successCore: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center' },
  statusTitle: { fontSize: 22, fontWeight: '800', textAlign: 'center', marginBottom: 8 },
  statusMsg:   { fontSize: 14, lineHeight: 21, textAlign: 'center', marginBottom: 6 },
  requestIdText: { fontSize: 11, marginBottom: 24 },
  stepList:    { width: '100%', gap: 12, marginBottom: 28 },
  stepRow:     { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepDot: {
    width: 28, height: 28, borderRadius: 14,
    borderWidth: 2, alignItems: 'center', justifyContent: 'center',
  },
  stepLabel: { fontSize: 13, flex: 1 },
  doneBtn:   { width: '100%', borderRadius: 14, paddingVertical: 16, alignItems: 'center' },
  doneBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
});
