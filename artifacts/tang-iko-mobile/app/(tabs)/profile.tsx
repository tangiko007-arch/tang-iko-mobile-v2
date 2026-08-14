import React from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import * as Haptics from 'expo-haptics';

const ROLE_LABELS: Record<string, string> = {
  deaf_user: 'Patient / Deaf User',
  doctor_nurse: 'Doctor / Nurse',
  interpreter: 'Sign Language Interpreter',
  family_member: 'Family Member',
  hearing_user: 'General / Hearing User',
};

const ROLE_COLORS: Record<string, string> = {
  deaf_user: '#008A44',
  doctor_nurse: '#3B82F6',
  interpreter: '#F36F21',
  family_member: '#8B5CF6',
  hearing_user: '#14B8A6',
};

export default function ProfileScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { session, signOut } = useAuth();
  const router = useRouter();

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const user = session?.user;
  const displayName = user?.fullName ?? user?.phone ?? 'Utere Bassey Umo';
  const initial = displayName.charAt(0).toUpperCase();
  const roleColor = user?.role ? ROLE_COLORS[user.role] : colors.primary;

  const handleSignOut = () => {
    Alert.alert('Sign out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign out',
        style: 'destructive',
        onPress: async () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          await signOut();
          // AuthGate redirects to /auth/phone-login
        },
      },
    ]);
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: bottomPad + 90 }}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Profile</Text>
      </View>

      {/* Avatar + name */}
      <View style={styles.profileSection}>
        <View style={[styles.avatar, { backgroundColor: roleColor }]}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        <View style={styles.nameBlock}>
          <Text style={[styles.displayName, { color: colors.text }]}>
            {displayName}
          </Text>
          <Text style={[styles.phone, { color: colors.textMuted }]}>
            {user?.phone}
          </Text>
          {user?.role && (
            <View
              style={[
                styles.roleBadge,
                { backgroundColor: roleColor + '22', borderColor: roleColor + '55' },
              ]}
            >
              <Text style={[styles.roleText, { color: roleColor }]}>
                {ROLE_LABELS[user.role]}
              </Text>
            </View>
          )}
          {user?.pronouns ? (
            <Text style={[styles.pronouns, { color: colors.textMuted }]}>
              {user.pronouns}
            </Text>
          ) : null}
        </View>
      </View>

      {/* Dialect tags */}
      {user?.dialectTags && user.dialectTags.length > 0 && (
        <View style={styles.tagsSection}>
          <Text style={[styles.tagsLabel, { color: colors.textMuted }]}>
            SIGNING STYLES
          </Text>
          <View style={styles.tagsRow}>
            {user.dialectTags.map((tag) => (
              <View
                key={tag}
                style={[
                  styles.tag,
                  { backgroundColor: colors.primary + '22', borderColor: colors.primary + '55' },
                ]}
              >
                <Text style={[styles.tagText, { color: colors.primary }]}>{tag}</Text>
              </View>
            ))}
          </View>
        </View>
      )}

      {/* Emergency contact */}
      {user?.emergencyContact && (
        <View
          style={[styles.infoCard, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <Feather name="phone" size={15} color={colors.textMuted} />
          <View style={styles.infoCardText}>
            <Text style={[styles.infoCardLabel, { color: colors.textMuted }]}>
              Emergency Contact
            </Text>
            <Text style={[styles.infoCardValue, { color: colors.text }]}>
              {user.emergencyContact}
            </Text>
          </View>
        </View>
      )}

      {/* Settings rows */}
      <View style={[styles.settingsSection, { borderColor: colors.border }]}>
        <SettingsRow icon="bell" label="Notifications" colors={colors} />
        <SettingsRow icon="shield" label="Privacy" colors={colors} />
        <SettingsRow icon="zap" label="Stream Quality" colors={colors} />
        <SettingsRow icon="help-circle" label="Help & Support" colors={colors} />
      </View>

      {/* Admin Panel — visible in dev mode */}
      {__DEV__ && (
        <Pressable
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            router.push('/admin/interpreters');
          }}
          style={({ pressed }) => [
            styles.adminBtn,
            {
              backgroundColor: colors.accent + '22',
              borderColor: colors.accent,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Feather name="users" size={16} color={colors.accent} />
          <Text style={[styles.adminBtnText, { color: colors.accent }]}>
            Admin: Interpreter Approvals
          </Text>
          <Feather name="chevron-right" size={14} color={colors.accent} />
        </Pressable>
      )}

      <Pressable
        onPress={handleSignOut}
        style={({ pressed }) => [
          styles.signOutBtn,
          { borderColor: colors.destructive, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Feather name="log-out" size={16} color={colors.destructive} />
        <Text style={[styles.signOutText, { color: colors.destructive }]}>
          Sign out
        </Text>
      </Pressable>
    </ScrollView>
  );
}

function SettingsRow({
  icon,
  label,
  colors,
}: {
  icon: React.ComponentProps<typeof Feather>['name'];
  label: string;
  colors: ReturnType<typeof import('@/hooks/useColors').useColors>;
}) {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.settingsRow,
        { borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 },
      ]}
    >
      <View style={styles.settingsLeft}>
        <Feather name={icon} size={18} color={colors.textMuted} />
        <Text style={[styles.settingsLabel, { color: colors.text }]}>{label}</Text>
      </View>
      <Feather name="chevron-right" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  headerTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  profileSection: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
    paddingHorizontal: 16,
    marginBottom: 20,
  },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarText: { color: '#FFFFFF', fontSize: 30, fontWeight: '800' },
  nameBlock: { flex: 1, gap: 4, paddingTop: 4 },
  displayName: { fontSize: 20, fontWeight: '800' },
  phone: { fontSize: 13, fontWeight: '500' },
  roleBadge: {
    alignSelf: 'flex-start',
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
    marginTop: 4,
  },
  roleText: { fontSize: 11, fontWeight: '700' },
  pronouns: { fontSize: 12, marginTop: 2 },
  tagsSection: { paddingHorizontal: 16, marginBottom: 16 },
  tagsLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: { borderRadius: 20, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 5 },
  tagText: { fontSize: 12, fontWeight: '600' },
  infoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
  },
  infoCardText: { flex: 1 },
  infoCardLabel: { fontSize: 11, fontWeight: '600', marginBottom: 2 },
  infoCardValue: { fontSize: 14, fontWeight: '600' },
  settingsSection: {
    marginHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 20,
  },
  settingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderBottomWidth: 1,
  },
  settingsLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  settingsLabel: { fontSize: 15, fontWeight: '500' },
  adminBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  adminBtnText: { flex: 1, fontSize: 14, fontWeight: '700' },
  signOutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1.5,
    paddingVertical: 13,
  },
  signOutText: { fontSize: 15, fontWeight: '700' },
});
