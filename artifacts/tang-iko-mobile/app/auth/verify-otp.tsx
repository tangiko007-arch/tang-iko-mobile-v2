import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { sendOtp, verifyOtp } from '@/services/authApi';

const OTP_LENGTH     = 6;
const RESEND_SECONDS = 120;

/**
 * True when running inside Metro/Expo Go (dev build) or the Expo web simulator.
 * Also true when the phone-login screen passed ?devMode=1 in the URL, which it
 * does whenever IS_DEV_OR_SIM was true there (belt-and-suspenders check).
 */
const IS_DEV_RUNTIME = __DEV__ || Platform.OS === 'web';

export default function VerifyOtpScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { saveSession } = useAuth();
  const { phone, devMode } = useLocalSearchParams<{ phone: string; devMode?: string }>();

  // devMode=1 is passed by phone-login when it skipped the send-otp call.
  // Combine with the runtime flag so a real-device debug build also skips the timer.
  const isDevMode = IS_DEV_RUNTIME || devMode === '1';

  const [digits,      setDigits]      = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [loading,     setLoading]     = useState(false);
  const [resending,   setResending]   = useState(false);

  // ── Timer — disabled in dev/sim mode ──────────────────────────────────────
  // Start at 0 in dev mode so the countdown never renders and "Resend code"
  // is available immediately. On real devices start at RESEND_SECONDS.
  const [resendTimer, setResendTimer] = useState(isDevMode ? 0 : RESEND_SECONDS);

  const inputRefs = useRef<(TextInput | null)[]>(Array(OTP_LENGTH).fill(null));

  const topPad    = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  // Countdown — only ticks when timer > 0 (i.e. never in dev mode)
  useEffect(() => {
    if (resendTimer <= 0) return;
    const id = setInterval(() => setResendTimer((t) => t - 1), 1000);
    return () => clearInterval(id);
  }, [resendTimer]);

  const formatTimer = (s: number) =>
    `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  // ── Digit input handling ──────────────────────────────────────────────────

  const handleDigitChange = useCallback(
    (index: number, value: string) => {
      const char = value.replace(/\D/g, '').slice(-1);
      const next = [...digits];
      next[index] = char;
      setDigits(next);

      if (char && index < OTP_LENGTH - 1) {
        inputRefs.current[index + 1]?.focus();
      }

      // Auto-submit when all 6 digits are filled
      if (char && index === OTP_LENGTH - 1) {
        const full = [...next.slice(0, index), char].join('');
        if (full.length === OTP_LENGTH) {
          handleVerify(full);
        }
      }
    },
    [digits]
  );

  const handleKeyPress = useCallback(
    (index: number, key: string) => {
      if (key === 'Backspace' && !digits[index] && index > 0) {
        inputRefs.current[index - 1]?.focus();
        const next    = [...digits];
        next[index - 1] = '';
        setDigits(next);
      }
    },
    [digits]
  );

  // ── Verify ────────────────────────────────────────────────────────────────

  const handleVerify = useCallback(
    async (code: string) => {
      if (loading) return;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setLoading(true);
      try {
        const result = await verifyOtp(phone ?? '', code);

        if (result.isNewUser || !result.isOnboarded) {
          // New user or incomplete onboarding → role selection
          router.replace(
            // Cast required: string concatenation loses the typed-route literal type
            (`/auth/role-selection?userId=${result.userId}` +
            `&accessToken=${result.accessToken}` +
            `&refreshToken=${result.refreshToken}` +
            `&phone=${encodeURIComponent(phone ?? '')}`) as any
          );
        } else {
          // Returning, fully onboarded user — restore full session
          await saveSession({
            accessToken:  result.accessToken,
            refreshToken: result.refreshToken,
            user: {
              id:             result.userId,
              phone:          phone ?? '',
              role:           (result.role as any)           ?? 'deaf_user',
              approvalStatus: (result.approvalStatus as any) ?? null,
              fullName:       result.fullName  ?? undefined,
              isAdmin:        result.isAdmin   ?? false,
              avatarUrl:      result.avatarUrl ?? null,
            },
          });
          // AuthGate will redirect to /(tabs)
        }
      } catch (err) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        const message = err instanceof Error ? err.message : 'Verification failed';
        Alert.alert('Invalid code', message);
        setDigits(Array(OTP_LENGTH).fill(''));
        inputRefs.current[0]?.focus();
      } finally {
        setLoading(false);
      }
    },
    [phone, loading, saveSession, router]
  );

  // ── Resend ────────────────────────────────────────────────────────────────

  const handleResend = async () => {
    setResending(true);
    try {
      await sendOtp(phone ?? '');
      // In dev mode keep timer at 0 so countdown never starts again
      setResendTimer(isDevMode ? 0 : RESEND_SECONDS);
      setDigits(Array(OTP_LENGTH).fill(''));
      inputRefs.current[0]?.focus();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      Alert.alert('Error', 'Could not resend code. Try again.');
    } finally {
      setResending(false);
    }
  };

  const code = digits.join('');

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 16 }]}>
        <Pressable
          onPress={() => router.back()}
          accessibilityLabel="Go back"
          accessibilityRole="button"
          hitSlop={12}
          style={({ pressed }) => [
            styles.backBtn,
            { backgroundColor: colors.surface, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Text style={[styles.backArrow, { color: colors.text }]}>←</Text>
        </Pressable>
      </View>

      <View style={styles.body}>
        <Text style={[styles.title, { color: colors.text }]}>
          Verify your number
        </Text>

        {isDevMode ? (
          // ── Dev / Simulator subtitle ────────────────────────────────────
          <View style={[styles.devBanner, { backgroundColor: colors.accent + '18', borderColor: colors.accent + '44' }]}>
            <Text style={[styles.devBannerTitle, { color: colors.accent }]}>
              🛠 Dev / Simulator Mode
            </Text>
            <Text style={[styles.devBannerBody, { color: colors.accent }]}>
              Type <Text style={{ fontWeight: '800' }}>123456</Text> to verify{' '}
              <Text style={{ fontWeight: '700' }}>{phone}</Text>
              {'\n'}No SMS sent. Timer disabled.
            </Text>
          </View>
        ) : (
          // ── Real device subtitle ────────────────────────────────────────
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            We sent a 6-digit code to{'\n'}
            <Text style={{ color: colors.primary, fontWeight: '700' }}>
              {phone}
            </Text>
          </Text>
        )}

        {/* OTP boxes */}
        <View style={styles.otpRow}>
          {digits.map((d, i) => (
            <TextInput
              key={i}
              ref={(r) => { inputRefs.current[i] = r; }}
              style={[
                styles.otpBox,
                {
                  backgroundColor: colors.surface,
                  borderColor:     d ? colors.primary : colors.border,
                  color:           colors.text,
                },
              ]}
              value={d}
              onChangeText={(v) => handleDigitChange(i, v)}
              onKeyPress={({ nativeEvent }) => handleKeyPress(i, nativeEvent.key)}
              keyboardType="number-pad"
              maxLength={1}
              textAlign="center"
              selectTextOnFocus
              autoFocus={i === 0}
              editable={!loading}
              accessibilityLabel={`Digit ${i + 1} of ${OTP_LENGTH}`}
            />
          ))}
        </View>

        {loading && (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={colors.primary} />
            <Text style={[styles.loadingText, { color: colors.textMuted }]}>
              Verifying…
            </Text>
          </View>
        )}

        {/* Verify button (manual fallback) */}
        {!loading && (
          <Pressable
            onPress={() => handleVerify(code)}
            disabled={code.length !== OTP_LENGTH}
            accessibilityRole="button"
            accessibilityLabel="Verify code"
            accessibilityState={{ disabled: code.length !== OTP_LENGTH }}
            style={({ pressed }) => [
              styles.verifyBtn,
              {
                backgroundColor: code.length === OTP_LENGTH ? colors.primary : colors.muted,
                opacity:   pressed ? 0.85 : 1,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              },
            ]}
          >
            <Text
              style={[
                styles.verifyBtnText,
                { color: code.length === OTP_LENGTH ? '#FFFFFF' : colors.textMuted },
              ]}
            >
              Verify
            </Text>
          </Pressable>
        )}

        {/* Resend row — timer shown on real devices; link shown immediately in dev mode */}
        <View style={styles.resendRow}>
          {resendTimer > 0 ? (
            <Text style={[styles.resendTimer, { color: colors.textMuted }]}>
              Resend code in{' '}
              <Text style={{ color: colors.text, fontWeight: '700' }}>
                {formatTimer(resendTimer)}
              </Text>
            </Text>
          ) : (
            <Pressable
              onPress={handleResend}
              disabled={resending}
              accessibilityRole="button"
              accessibilityLabel={resending ? 'Sending new code' : 'Resend code'}
              accessibilityState={{ disabled: resending }}
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            >
              <Text style={[styles.resendLink, { color: colors.primary }]}>
                {resending ? 'Sending…' : 'Resend code'}
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      <View style={{ paddingBottom: bottomPad + 16 }} />
    </View>
  );
}

const styles = StyleSheet.create({
  container:  { flex: 1 },
  header:     { paddingHorizontal: 20, paddingBottom: 8 },
  backBtn: {
    width: 38, height: 38, borderRadius: 19,
    alignItems: 'center', justifyContent: 'center',
  },
  backArrow:  { fontSize: 20, fontWeight: '600' },
  body: {
    flex: 1, paddingHorizontal: 28, paddingTop: 24, alignItems: 'center',
  },
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, marginBottom: 14 },
  subtitle: {
    fontSize: 15, textAlign: 'center', lineHeight: 23, marginBottom: 36,
  },
  // Dev banner
  devBanner: {
    width: '100%', borderRadius: 12, borderWidth: 1,
    padding: 14, marginBottom: 28, gap: 4,
  },
  devBannerTitle: { fontSize: 13, fontWeight: '800' },
  devBannerBody:  { fontSize: 12, lineHeight: 19 },
  // OTP
  otpRow:  { flexDirection: 'row', gap: 10, marginBottom: 32 },
  otpBox: {
    width: 46, height: 58, borderRadius: 12, borderWidth: 2,
    fontSize: 24, fontWeight: '800',
  },
  loadingRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 20,
  },
  loadingText:  { fontSize: 14 },
  verifyBtn: {
    width: '100%', borderRadius: 14, paddingVertical: 16,
    alignItems: 'center', marginBottom: 20,
  },
  verifyBtnText: { fontSize: 16, fontWeight: '800' },
  resendRow:    { marginTop: 4 },
  resendTimer:  { fontSize: 13 },
  resendLink:   { fontSize: 14, fontWeight: '700' },
});
