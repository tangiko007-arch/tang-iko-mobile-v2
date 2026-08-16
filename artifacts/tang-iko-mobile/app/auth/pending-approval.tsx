import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { fetchCurrentUser } from '@/services/authApi';

export default function PendingApprovalScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { session, signOut, saveSession } = useAuth();
  const [checking, setChecking] = useState(false);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const handleCheckStatus = async () => {
    if (checking || !session?.accessToken) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setChecking(true);
    try {
      const fresh = await fetchCurrentUser(session.accessToken);
      const status = fresh.approvalStatus;

      if (status === 'approved') {
        // Merge authoritative backend user into session; tokens preserved via spread
        await saveSession({
          ...session,
          user: {
            ...session.user,
            fullName:       fresh.fullName       ?? session.user.fullName,
            lga:            fresh.lga            ?? session.user.lga,
            state:          fresh.state          ?? session.user.state,
            avatarUrl:      fresh.avatarUrl      ?? session.user.avatarUrl,
            role:           (fresh.role as any)  ?? session.user.role,
            approvalStatus: 'approved',
            isAdmin:        fresh.isAdmin        ?? session.user.isAdmin,
          },
        });
        // AuthGate observes the updated approvalStatus and routes to /(tabs)
      } else if (status === 'pending_approval') {
        Alert.alert(
          'Still under review',
          'Your application is still under review. Please check again later.',
          [{ text: 'OK' }]
        );
      } else if (status === 'rejected') {
        Alert.alert(
          'Application not approved',
          'Your interpreter application was not approved. Please contact support if you believe this is an error.',
          [{ text: 'OK' }]
        );
      } else {
        console.warn('[pending-approval] unexpected approvalStatus:', status);
        Alert.alert(
          'Status unavailable',
          'We could not determine your application status. Please try again later.',
          [{ text: 'OK' }]
        );
      }
    } catch (err: any) {
      const msg: string = err?.message ?? '';
      if (msg.toLowerCase().includes('unauthorized')) {
        Alert.alert('Session expired', 'Please sign in again.', [
          { text: 'OK', onPress: () => signOut() },
        ]);
      } else {
        Alert.alert(
          'Connection error',
          'Could not check your approval status. Please check your connection and try again.',
          [{ text: 'OK' }]
        );
      }
    } finally {
      setChecking(false);
    }
  };

  const handleSignOut = () => {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          await signOut();
          // AuthGate will redirect to phone-login
        },
      },
    ]);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.inner, { paddingTop: topPad + 40, paddingBottom: bottomPad + 24 }]}>

        {/* Brand mark */}
        <View style={[styles.logoMark, { backgroundColor: colors.primary }]}>
          <Text style={styles.logoChar}>T</Text>
        </View>

        {/* Status card */}
        <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.primary }]}>
          {/* Icon pulse */}
          <View style={[styles.iconRing, { backgroundColor: colors.primary + '22', borderColor: colors.primary + '44' }]}>
            <View style={[styles.iconInner, { backgroundColor: colors.primary + '44' }]}>
              <Feather name="clock" size={28} color={colors.primary} />
            </View>
          </View>

          <Text style={[styles.cardTitle, { color: colors.text }]}>
            Application Under Review
          </Text>
          <Text style={[styles.cardBody, { color: colors.textMuted }]}>
            Your Interpreter Application is Awaiting Admin Approval
          </Text>

          {/* Divider */}
          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          {/* Steps */}
          <StatusStep
            number="1"
            label="Application submitted"
            done
            colors={colors}
          />
          <StatusStep
            number="2"
            label="Identity & credentials verified"
            done={false}
            colors={colors}
          />
          <StatusStep
            number="3"
            label="Admin approval granted"
            done={false}
            colors={colors}
          />
          <StatusStep
            number="4"
            label="Access to call queues unlocked"
            done={false}
            colors={colors}
          />
        </View>

        {/* User info */}
        {session?.user.fullName && (
          <View style={styles.userRow}>
            <Feather name="user" size={14} color={colors.textMuted} />
            <Text style={[styles.userName, { color: colors.textMuted }]}>
              {session.user.fullName} · {session.user.phone}
            </Text>
          </View>
        )}

        {/* Notice */}
        <View
          style={[
            styles.notice,
            {
              backgroundColor: colors.accent + '15',
              borderColor: colors.accent + '55',
            },
          ]}
        >
          <Feather name="bell" size={14} color={colors.accent} />
          <Text style={[styles.noticeText, { color: colors.accent }]}>
            You will be notified by SMS once your application is approved. Call
            queues and live sessions are restricted until then.
          </Text>
        </View>

        {/* Actions */}
        <Pressable
          onPress={handleCheckStatus}
          disabled={checking}
          style={({ pressed }) => [
            styles.checkBtn,
            {
              backgroundColor: colors.primary,
              opacity: pressed ? 0.85 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          {checking ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Feather name="refresh-cw" size={16} color="#FFFFFF" />
              <Text style={styles.checkBtnText}>Check Approval Status</Text>
            </>
          )}
        </Pressable>

        <Pressable
          onPress={handleSignOut}
          style={({ pressed }) => [
            styles.signOutBtn,
            {
              borderColor: colors.border,
              opacity: pressed ? 0.7 : 1,
            },
          ]}
        >
          <Feather name="log-out" size={16} color={colors.textMuted} />
          <Text style={[styles.signOutText, { color: colors.textMuted }]}>
            Sign Out
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function StatusStep({
  number,
  label,
  done,
  colors,
}: {
  number: string;
  label: string;
  done: boolean;
  colors: ReturnType<typeof import('@/hooks/useColors').useColors>;
}) {
  return (
    <View style={styles.step}>
      <View
        style={[
          styles.stepDot,
          {
            backgroundColor: done ? colors.primary : colors.muted,
            borderColor: done ? colors.primary : colors.border,
          },
        ]}
      >
        {done ? (
          <Feather name="check" size={10} color="#FFFFFF" />
        ) : (
          <Text style={[styles.stepNum, { color: colors.textMuted }]}>
            {number}
          </Text>
        )}
      </View>
      <Text
        style={[
          styles.stepLabel,
          { color: done ? colors.text : colors.textMuted },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  inner: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 24,
    gap: 16,
  },
  logoMark: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  logoChar: { color: '#FFFFFF', fontSize: 24, fontWeight: '900' },
  card: {
    width: '100%',
    borderRadius: 20,
    borderWidth: 1.5,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  iconRing: {
    width: 80,
    height: 80,
    borderRadius: 40,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  iconInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    letterSpacing: -0.3,
  },
  cardBody: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 8,
  },
  divider: { width: '100%', height: 1, marginVertical: 12 },
  step: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 4,
  },
  stepDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stepNum: { fontSize: 10, fontWeight: '700' },
  stepLabel: { fontSize: 13, fontWeight: '500', flex: 1 },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  userName: { fontSize: 12 },
  notice: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },
  noticeText: { flex: 1, fontSize: 12, lineHeight: 18 },
  checkBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 15,
  },
  checkBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 28,
  },
  signOutText: { fontSize: 14, fontWeight: '600' },
});
