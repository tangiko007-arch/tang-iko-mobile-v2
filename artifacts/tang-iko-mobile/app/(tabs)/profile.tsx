import React, { useState } from 'react';
import {
  Alert,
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

export default function ProfileScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user, signIn, signOut, updateProfile } = useAuth();
  const [isEditing, setIsEditing] = useState(false);
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');
  const [bio, setBio] = useState(user?.bio ?? '');
  const [guestUsername, setGuestUsername] = useState('');
  const [guestName, setGuestName] = useState('');

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const avatarColor = '#008A44';
  const initial = user?.displayName.charAt(0).toUpperCase() ?? '?';

  const handleSave = async () => {
    if (!displayName.trim() || !username.trim()) return;
    await updateProfile({ displayName: displayName.trim(), username: username.trim(), bio: bio.trim() });
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setIsEditing(false);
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
        },
      },
    ]);
  };

  const handleJoin = async () => {
    if (!guestUsername.trim() || !guestName.trim()) {
      Alert.alert('Fill in both fields');
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    await signIn(guestUsername.trim(), guestName.trim());
  };

  // Guest / onboarding view
  if (!user) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={[styles.onboardWrap, { paddingTop: topPad + 40 }]}>
          <View style={[styles.bigLogo, { backgroundColor: colors.primary }]}>
            <Text style={styles.bigLogoChar}>T</Text>
          </View>
          <Text style={[styles.onboardTitle, { color: colors.text }]}>
            Join tang<Text style={{ color: colors.accent }}>ikô</Text>
          </Text>
          <Text style={[styles.onboardSub, { color: colors.textMuted }]}>
            Create your profile to start streaming and connect with creators.
          </Text>

          <TextInput
            style={[styles.input, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border }]}
            placeholder="Display name"
            placeholderTextColor={colors.textMuted}
            value={guestName}
            onChangeText={setGuestName}
            maxLength={40}
          />
          <TextInput
            style={[styles.input, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border }]}
            placeholder="Username (no spaces)"
            placeholderTextColor={colors.textMuted}
            value={guestUsername}
            onChangeText={(t) => setGuestUsername(t.replace(/\s/g, '').toLowerCase())}
            autoCapitalize="none"
            maxLength={30}
          />
          <Pressable
            onPress={handleJoin}
            style={({ pressed }) => [
              styles.joinBtn,
              { backgroundColor: colors.primary, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={styles.joinBtnText}>Get Started</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: bottomPad + 90 }}
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <Text style={[styles.headerTitle, { color: colors.text }]}>Profile</Text>
        <Pressable
          onPress={() => {
            if (isEditing) handleSave();
            else setIsEditing(true);
          }}
          style={({ pressed }) => [
            styles.editBtn,
            { backgroundColor: colors.surface, borderColor: colors.border, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Feather name={isEditing ? 'check' : 'edit-2'} size={15} color={isEditing ? colors.primary : colors.text} />
          <Text style={[styles.editBtnText, { color: isEditing ? colors.primary : colors.text }]}>
            {isEditing ? 'Save' : 'Edit'}
          </Text>
        </Pressable>
      </View>

      {/* Avatar + name */}
      <View style={styles.profileSection}>
        <View style={[styles.avatar, { backgroundColor: avatarColor }]}>
          <Text style={styles.avatarText}>{initial}</Text>
        </View>
        {isEditing ? (
          <View style={styles.editFields}>
            <TextInput
              style={[styles.editInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.primary }]}
              value={displayName}
              onChangeText={setDisplayName}
              placeholder="Display name"
              placeholderTextColor={colors.textMuted}
              maxLength={40}
            />
            <TextInput
              style={[styles.editInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border }]}
              value={username}
              onChangeText={(t) => setUsername(t.replace(/\s/g, '').toLowerCase())}
              placeholder="username"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              maxLength={30}
            />
            <TextInput
              style={[styles.editInput, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border }]}
              value={bio}
              onChangeText={setBio}
              placeholder="Bio"
              placeholderTextColor={colors.textMuted}
              multiline
              maxLength={120}
            />
          </View>
        ) : (
          <View style={styles.nameBlock}>
            <Text style={[styles.displayName, { color: colors.text }]}>{user.displayName}</Text>
            <Text style={[styles.username, { color: colors.textMuted }]}>@{user.username}</Text>
            {!!user.bio && (
              <Text style={[styles.bio, { color: colors.textMuted }]}>{user.bio}</Text>
            )}
          </View>
        )}
      </View>

      {/* Stats */}
      <View style={[styles.statsRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <StatItem label="Followers" value={user.followers} colors={colors} />
        <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
        <StatItem label="Following" value={user.following} colors={colors} />
        <View style={[styles.statDivider, { backgroundColor: colors.border }]} />
        <StatItem label="Streams" value={user.totalStreams} colors={colors} />
      </View>

      {/* Settings rows */}
      <View style={[styles.settingsSection, { borderColor: colors.border }]}>
        <SettingsRow icon="bell" label="Notifications" colors={colors} />
        <SettingsRow icon="shield" label="Privacy" colors={colors} />
        <SettingsRow icon="zap" label="Stream Quality" colors={colors} />
        <SettingsRow icon="help-circle" label="Help & Support" colors={colors} />
      </View>

      <Pressable
        onPress={handleSignOut}
        style={({ pressed }) => [
          styles.signOutBtn,
          { borderColor: colors.destructive, opacity: pressed ? 0.7 : 1 },
        ]}
      >
        <Feather name="log-out" size={16} color={colors.destructive} />
        <Text style={[styles.signOutText, { color: colors.destructive }]}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

function StatItem({ label, value, colors }: { label: string; value: number; colors: ReturnType<typeof import('@/hooks/useColors').useColors> }) {
  return (
    <View style={styles.statItem}>
      <Text style={[styles.statValue, { color: colors.text }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: colors.textMuted }]}>{label}</Text>
    </View>
  );
}

function SettingsRow({ icon, label, colors }: { icon: React.ComponentProps<typeof Feather>['name']; label: string; colors: ReturnType<typeof import('@/hooks/useColors').useColors> }) {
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  headerTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  editBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  editBtnText: { fontSize: 13, fontWeight: '600' },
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
  nameBlock: { flex: 1, gap: 3, paddingTop: 8 },
  displayName: { fontSize: 20, fontWeight: '800' },
  username: { fontSize: 13, fontWeight: '500' },
  bio: { fontSize: 13, marginTop: 4, lineHeight: 18 },
  editFields: { flex: 1, gap: 8 },
  editInput: {
    borderRadius: 10,
    borderWidth: 1.5,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  statsRow: {
    flexDirection: 'row',
    marginHorizontal: 16,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 16,
    marginBottom: 20,
  },
  statItem: { flex: 1, alignItems: 'center', gap: 3 },
  statValue: { fontSize: 20, fontWeight: '800' },
  statLabel: { fontSize: 11, fontWeight: '500' },
  statDivider: { width: 1, marginVertical: 4 },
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
  // Onboarding
  onboardWrap: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: 32,
    gap: 12,
  },
  bigLogo: {
    width: 80,
    height: 80,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  bigLogoChar: { color: '#FFFFFF', fontSize: 40, fontWeight: '900' },
  onboardTitle: { fontSize: 28, fontWeight: '800', letterSpacing: -0.5 },
  onboardSub: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 12,
  },
  input: {
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  joinBtn: {
    width: '100%',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 8,
  },
  joinBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
});
