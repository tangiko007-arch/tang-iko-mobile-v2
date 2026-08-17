import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { sendOtp } from '@/services/authApi';

/** Supported country codes — extend as needed */
const COUNTRY_CODES = [
  { flag: '🇳🇬', code: '+234', name: 'Nigeria' },
  { flag: '🇬🇭', code: '+233', name: 'Ghana' },
  { flag: '🇰🇪', code: '+254', name: 'Kenya' },
  { flag: '🇿🇦', code: '+27',  name: 'South Africa' },
  { flag: '🇺🇸', code: '+1',   name: 'United States' },
  { flag: '🇬🇧', code: '+44',  name: 'United Kingdom' },
];

/**
 * True when running inside the Metro bundler or Expo Go (DEV build) or
 * inside the Expo web simulator. In these modes we bypass the SMS flow
 * entirely — 123456 is accepted server-side without a prior send-otp call.
 */
const IS_DEV_OR_SIM = __DEV__ || Platform.OS === 'web';

/** Convert local number + country code to E.164 */
function toE164(countryCode: string, local: string): string {
  const digits   = local.replace(/\D/g, '');
  const stripped = digits.startsWith('0') ? digits.slice(1) : digits;
  return `${countryCode}${stripped}`;
}

export default function PhoneLoginScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [selectedCode, setSelectedCode] = useState(COUNTRY_CODES[0]);
  const [phone,        setPhone]        = useState('');
  const [loading,      setLoading]      = useState(false);
  const [showPicker,   setShowPicker]   = useState(false);

  const topPad    = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const canSend = phone.replace(/\D/g, '').length >= 7;

  const handleSend = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const e164 = toE164(selectedCode.code, phone);

    if (IS_DEV_OR_SIM) {
      // ── Dev / Simulator mode ──────────────────────────────────────────────
      // Skip the send-otp API call entirely — the server accepts "123456"
      // universally, so no SMS or OTP generation is needed.
      // Navigate instantly with devMode flag so verify-otp skips the timer.
      router.push(
        `/auth/verify-otp?phone=${encodeURIComponent(e164)}&devMode=1`
      );
      return;
    }

    // ── Real device (production) ──────────────────────────────────────────
    // Call the API: OTP is generated, logged to the Replit Console, stored
    // in the DB, and an SMS is attempted via Twilio.
    setLoading(true);
    try {
      await sendOtp(e164);
      router.push(`/auth/verify-otp?phone=${encodeURIComponent(e164)}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Something went wrong';
      Alert.alert('Error', message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Top brand mark */}
      <View style={[styles.topSection, { paddingTop: topPad + 40 }]}>
        <View
          style={[styles.logoMark, { backgroundColor: colors.primary }]}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
        >
          <Text style={styles.logoChar}>T</Text>
        </View>
        <Text style={[styles.brand, { color: colors.text }]}>
          tang<Text style={{ color: colors.accent }}>ikô</Text>
        </Text>
        <Text style={[styles.tagline, { color: colors.textMuted }]}>
          Enter your phone number to get started
        </Text>
      </View>

      {/* Phone input card */}
      <View style={styles.formSection}>
        <Text style={[styles.label, { color: colors.textMuted }]}>
          PHONE NUMBER
        </Text>

        <View style={[styles.inputRow, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          {/* Country code picker trigger */}
          <Pressable
            onPress={() => setShowPicker((p) => !p)}
            accessibilityRole="button"
            accessibilityLabel={`Country code: ${selectedCode.name} ${selectedCode.code}. Tap to change.`}
            style={[styles.codePicker, { borderRightColor: colors.border }]}
          >
            <Text style={styles.flag}>{selectedCode.flag}</Text>
            <Text style={[styles.codeText, { color: colors.text }]}>
              {selectedCode.code}
            </Text>
            <Text style={[styles.caret, { color: colors.textMuted }]}>▾</Text>
          </Pressable>

          {/* Local number input */}
          <TextInput
            style={[styles.phoneInput, { color: colors.text }]}
            placeholder="800 000 0000"
            placeholderTextColor={colors.textMuted}
            keyboardType="phone-pad"
            value={phone}
            onChangeText={setPhone}
            maxLength={15}
            returnKeyType="done"
            onSubmitEditing={canSend ? handleSend : undefined}
            autoFocus
            accessibilityLabel="Phone number"
          />
        </View>

        {/* Country picker dropdown */}
        {showPicker && (
          <View
            style={[
              styles.picker,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            {COUNTRY_CODES.map((c) => (
              <Pressable
                key={c.code}
                onPress={() => {
                  setSelectedCode(c);
                  setShowPicker(false);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${c.name} ${c.code}`}
                accessibilityState={{ selected: selectedCode.code === c.code }}
                style={({ pressed }) => [
                  styles.pickerRow,
                  { borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 },
                  selectedCode.code === c.code && {
                    backgroundColor: colors.primary + '22',
                  },
                ]}
              >
                <Text style={styles.flag}>{c.flag}</Text>
                <Text style={[styles.pickerName, { color: colors.text }]}>
                  {c.name}
                </Text>
                <Text style={[styles.pickerCode, { color: colors.textMuted }]}>
                  {c.code}
                </Text>
              </Pressable>
            ))}
          </View>
        )}

        {IS_DEV_OR_SIM ? (
          <View style={[styles.devBanner, { backgroundColor: colors.accent + '18', borderColor: colors.accent + '44' }]}>
            <Text style={[styles.devBannerText, { color: colors.accent }]}>
              🛠 Dev / Simulator — tap Send Code to skip straight to OTP entry.{'\n'}
              Use code <Text style={{ fontWeight: '800' }}>123456</Text> to verify any number.
            </Text>
          </View>
        ) : (
          <Text style={[styles.hint, { color: colors.textMuted }]}>
            {`We'll send a one-time code to ${selectedCode.code} ${phone || '…'}`}
          </Text>
        )}

        {/* Send Code button */}
        <Pressable
          onPress={handleSend}
          disabled={!canSend || loading}
          accessibilityRole="button"
          accessibilityLabel={loading ? 'Sending code' : IS_DEV_OR_SIM ? 'Continue in developer mode' : 'Send verification code'}
          accessibilityState={{ disabled: !canSend || loading }}
          style={({ pressed }) => [
            styles.sendBtn,
            {
              backgroundColor: canSend && !loading ? colors.primary : colors.muted,
              opacity:   pressed ? 0.85 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          {loading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text
              style={[
                styles.sendBtnText,
                { color: canSend ? '#FFFFFF' : colors.textMuted },
              ]}
            >
              {IS_DEV_OR_SIM ? 'Continue (Dev)' : 'Send Code'}
            </Text>
          )}
        </Pressable>
      </View>

      <Text
        style={[
          styles.terms,
          { color: colors.textMuted, paddingBottom: bottomPad + 16 },
        ]}
      >
        By continuing you agree to Tang Ikô's Terms of Service and Privacy
        Policy.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container:   { flex: 1 },
  topSection:  { alignItems: 'center', paddingHorizontal: 32, paddingBottom: 40, gap: 10 },
  logoMark: {
    width: 64, height: 64, borderRadius: 16,
    alignItems: 'center', justifyContent: 'center', marginBottom: 4,
  },
  logoChar:    { color: '#FFFFFF', fontSize: 32, fontWeight: '900' },
  brand:       { fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
  tagline:     { fontSize: 15, textAlign: 'center', lineHeight: 22 },
  formSection: { paddingHorizontal: 24, flex: 1 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 },
  inputRow: {
    flexDirection: 'row', alignItems: 'center',
    borderWidth: 1.5, borderRadius: 14, overflow: 'hidden',
  },
  codePicker: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingHorizontal: 12, paddingVertical: 14, borderRightWidth: 1,
  },
  flag:        { fontSize: 20 },
  codeText:    { fontSize: 15, fontWeight: '700' },
  caret:       { fontSize: 10 },
  phoneInput: {
    flex: 1, fontSize: 18, fontWeight: '600',
    paddingHorizontal: 14, paddingVertical: 14, letterSpacing: 1,
  },
  picker:      { borderWidth: 1, borderRadius: 12, marginTop: 6, overflow: 'hidden' },
  pickerRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1,
  },
  pickerName:    { flex: 1, fontSize: 14, fontWeight: '500' },
  pickerCode:    { fontSize: 13, fontWeight: '600' },
  hint:          { fontSize: 12, marginTop: 10, lineHeight: 18 },
  devBanner: {
    marginTop: 12, padding: 10, borderRadius: 10, borderWidth: 1,
  },
  devBannerText: { fontSize: 12, lineHeight: 18 },
  sendBtn: {
    borderRadius: 14, paddingVertical: 16,
    alignItems: 'center', justifyContent: 'center', marginTop: 24,
  },
  sendBtnText: { fontSize: 16, fontWeight: '800' },
  terms: { fontSize: 11, textAlign: 'center', paddingHorizontal: 32, lineHeight: 17 },
});
