import React, { useState, useCallback } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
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
import { useRouter, useFocusEffect } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import * as ImagePicker      from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { updateProfile, uploadAvatar, fetchCurrentUser } from '@/services/authApi';

const ROLE_LABELS: Record<string, string> = {
  deaf_user:    'Patient / Deaf User',
  doctor_nurse: 'Doctor / Nurse',
  interpreter:  'Sign Language Interpreter',
  family_member:'Family Member',
  hearing_user: 'General / Hearing User',
};

const ROLE_COLORS: Record<string, string> = {
  deaf_user:    '#008A44',
  doctor_nurse: '#3B82F6',
  interpreter:  '#F36F21',
  family_member:'#8B5CF6',
  hearing_user: '#14B8A6',
};

// ─── Edit Profile Modal ───────────────────────────────────────────────────────

interface EditProfileModalProps {
  visible: boolean;
  initial: { fullName: string; lga: string; state: string };
  onClose: () => void;
  onSave: (fields: { fullName: string; lga: string; state: string }) => Promise<void>;
  colors: ReturnType<typeof import('@/hooks/useColors').useColors>;
}

function EditProfileModal({ visible, initial, onClose, onSave, colors }: EditProfileModalProps) {
  const [fullName, setFullName] = useState(initial.fullName);
  const [lga, setLga]           = useState(initial.lga);
  const [state, setState]       = useState(initial.state);
  const [saving, setSaving]     = useState(false);

  // Reset fields when modal opens
  React.useEffect(() => {
    if (visible) {
      setFullName(initial.fullName);
      setLga(initial.lga);
      setState(initial.state);
    }
  }, [visible]);

  const handleSave = async () => {
    if (!fullName.trim()) {
      Alert.alert('Validation', 'Full name is required.');
      return;
    }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setSaving(true);
    try {
      await onSave({ fullName: fullName.trim(), lga: lga.trim(), state: state.trim() });
      onClose();
    } catch (err: any) {
      console.warn('[EditProfileModal] save failed:', err?.message);
      Alert.alert('Profile update failed', 'Could not update your profile. Please check your connection and try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={[styles.modalOverlay]} onPress={onClose}>
        <Pressable
          onPress={() => {}} // prevent closing when tapping the sheet
          style={[styles.modalSheet, { backgroundColor: colors.surface }]}
        >
          <View style={[styles.modalHandle, { backgroundColor: colors.border }]} />
          <Text style={[styles.modalTitle, { color: colors.text }]}>Edit Profile</Text>

          <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>FULL NAME</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}
            value={fullName}
            onChangeText={setFullName}
            placeholder="Your full name"
            placeholderTextColor={colors.textMuted}
            returnKeyType="next"
            autoFocus
            accessibilityLabel="Full name"
          />

          <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>STATE</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}
            value={state}
            onChangeText={setState}
            placeholder="e.g. Akwa Ibom"
            placeholderTextColor={colors.textMuted}
            returnKeyType="next"
            accessibilityLabel="State"
          />

          <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>LGA</Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}
            value={lga}
            onChangeText={setLga}
            placeholder="e.g. Uyo, Ikot Ekpene"
            placeholderTextColor={colors.textMuted}
            returnKeyType="done"
            onSubmitEditing={handleSave}
            accessibilityLabel="Local Government Area"
          />

          <Pressable
            onPress={handleSave}
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel={saving ? 'Saving changes' : 'Save changes'}
            accessibilityState={{ disabled: saving }}
            style={({ pressed }) => [
              styles.saveBtn,
              { backgroundColor: saving ? '#008A44' + '88' : '#008A44', opacity: pressed ? 0.87 : 1 },
            ]}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.saveBtnText}>Save Changes</Text>
            )}
          </Pressable>

          <Pressable
            onPress={onClose}
            style={styles.cancelBtn}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={[styles.cancelBtnText, { color: colors.textMuted }]}>Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

// ─── Main screen ──────────────────────────────────────────────────────────────

export default function ProfileScreen() {
  const colors    = useColors();
  const insets    = useSafeAreaInsets();
  const { session, saveSession, signOut } = useAuth();
  const router    = useRouter();

  const topPad    = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const user        = session?.user;
  const displayName = user?.fullName ?? user?.phone ?? 'User';
  const initial     = displayName.charAt(0).toUpperCase();
  const roleColor   = user?.role ? (ROLE_COLORS[user.role] ?? colors.primary) : colors.primary;

  const [editModalVisible, setEditModalVisible] = useState(false);
  const [localAvatarUri, setLocalAvatarUri]    = useState<string | null>(
    user?.avatarUrl?.startsWith('data:') ? null : (user?.avatarUrl ?? null)
  );
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(
    user?.avatarUrl ?? null
  );
  const [savingAvatar, setSavingAvatar]   = useState(false);

  // ── Re-fetch user profile every time screen gains focus ───────────────────
  useFocusEffect(
    useCallback(() => {
      if (!session?.accessToken) return;
      fetchCurrentUser(session.accessToken)
        .then(async (fresh) => {
          if (!session) return;
          await saveSession({
            ...session,
            user: {
              ...session.user,
              fullName:       fresh.fullName       ?? session.user.fullName,
              lga:            fresh.lga            ?? session.user.lga,
              state:          fresh.state          ?? session.user.state,
              avatarUrl:      fresh.avatarUrl      ?? session.user.avatarUrl,
              isAdmin:        fresh.isAdmin,
              role:           (fresh.role as any)  ?? session.user.role,
              approvalStatus: (fresh.approvalStatus as any) ?? session.user.approvalStatus,
            },
          });
          // Sync avatar display state with fresh server value
          if (fresh.avatarUrl) {
            setAvatarDataUrl(fresh.avatarUrl);
            if (!fresh.avatarUrl.startsWith('data:')) setLocalAvatarUri(fresh.avatarUrl);
          }
        })
        .catch((err) => console.warn('[profile] focus re-fetch failed (non-fatal):', err));
    }, [session?.accessToken])
  );

  // ── Change profile picture ─────────────────────────────────────────────────
  //
  // FIX-023: Avatar upload flow
  //   1. Pick image from library (no base64 — just a file URI)
  //   2. Resize + compress to 512×512 JPEG via expo-image-manipulator
  //   3. Show local URI immediately for instant visual feedback
  //   4. POST multipart/form-data to /api/user/avatar via uploadAvatar()
  //   5. On success: persist confirmed public GCS URL in session
  //   6. On failure: revert to previous avatar, show alert

  const handleChangeAvatar = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Permission required', 'Please allow access to your photo library.');
      return;
    }

    const pickerResult = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8, // High pick quality; manipulator compresses to 0.7
    });

    if (pickerResult.canceled || !pickerResult.assets[0]) return;

    const asset = pickerResult.assets[0];

    // Resize and compress to 512×512 JPEG
    const manipulated = await ImageManipulator.manipulateAsync(
      asset.uri,
      [{ resize: { width: 512, height: 512 } }],
      { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG }
    );

    // Snapshot the previous avatar for rollback
    const prevAvatarUrl = user?.avatarUrl ?? null;

    // Optimistic update: show the local file immediately
    setLocalAvatarUri(manipulated.uri);
    setAvatarDataUrl(manipulated.uri);
    setSavingAvatar(true);

    try {
      const { avatarUrl: confirmedAvatarUrl } = await uploadAvatar(manipulated.uri);

      // Persist the confirmed public GCS URL
      setLocalAvatarUri(confirmedAvatarUrl);
      setAvatarDataUrl(confirmedAvatarUrl);
      if (session) {
        await saveSession({
          ...session,
          user: { ...session.user, avatarUrl: confirmedAvatarUrl },
        });
      }
    } catch (err: any) {
      Alert.alert('Upload failed', 'Could not update your profile picture. Please try again.');
      // Revert to previous avatar
      const prevUri = prevAvatarUrl?.startsWith('data:') ? null : prevAvatarUrl;
      setLocalAvatarUri(prevUri);
      setAvatarDataUrl(prevAvatarUrl);
    } finally {
      setSavingAvatar(false);
    }
  }, [session, saveSession, user?.avatarUrl]);

  // ── Edit profile submit ────────────────────────────────────────────────────

  const handleSaveProfile = useCallback(
    async (fields: { fullName: string; lga: string; state: string }) => {
      const token = session?.accessToken ?? '';
      const result = await updateProfile(fields, token);
      if (session) {
        await saveSession({
          ...session,
          user: {
            ...session.user,
            fullName: result.user.fullName ?? fields.fullName,
            lga:      result.user.lga      ?? fields.lga,
            state:    result.user.state    ?? fields.state,
            isAdmin:  result.user.isAdmin  ?? session.user.isAdmin,
          },
        });
      }
    },
    [session, saveSession]
  );

  // ── Sign out ───────────────────────────────────────────────────────────────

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

  const avatarDisplay = localAvatarUri ?? (avatarDataUrl ?? null);

  return (
    <>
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
          {/* Avatar with camera overlay */}
          <Pressable
            onPress={handleChangeAvatar}
            style={styles.avatarWrap}
            accessibilityRole="button"
            accessibilityLabel={savingAvatar ? 'Uploading profile photo' : 'Change profile photo'}
            accessibilityHint="Opens photo library to select a new profile picture"
            accessibilityState={{ disabled: savingAvatar }}
          >
            {avatarDisplay ? (
              <Image source={{ uri: avatarDisplay }} style={styles.avatarImage} />
            ) : (
              <View style={[styles.avatar, { backgroundColor: roleColor }]}>
                <Text style={styles.avatarText}>{initial}</Text>
              </View>
            )}
            <View style={[styles.cameraOverlay, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              {savingAvatar ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Feather name="camera" size={13} color={colors.textMuted} />
              )}
            </View>
          </Pressable>

          <View style={styles.nameBlock}>
            <Text style={[styles.displayName, { color: colors.text }]}>
              {displayName}
            </Text>
            <Text style={[styles.phone, { color: colors.textMuted }]}>
              {user?.phone}
            </Text>
            {user?.role && (
              <View style={[styles.roleBadge, { backgroundColor: roleColor + '22', borderColor: roleColor + '55' }]}>
                <Text style={[styles.roleText, { color: roleColor }]}>
                  {ROLE_LABELS[user.role]}
                </Text>
              </View>
            )}
            {user?.lga ? (
              <Text style={[styles.lgaText, { color: colors.textMuted }]}>
                {user.lga}{user.state ? `, ${user.state}` : ''}
              </Text>
            ) : null}
          </View>
        </View>

        {/* Dialect tags */}
        {user?.dialectTags && user.dialectTags.length > 0 && (
          <View style={styles.tagsSection}>
            <Text style={[styles.tagsLabel, { color: colors.textMuted }]}>SIGNING STYLES</Text>
            <View style={styles.tagsRow}>
              {user.dialectTags.map((tag) => (
                <View
                  key={tag}
                  style={[styles.tag, { backgroundColor: colors.primary + '22', borderColor: colors.primary + '55' }]}
                >
                  <Text style={[styles.tagText, { color: colors.primary }]}>{tag}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Emergency contact */}
        {user?.emergencyContact && (
          <View style={[styles.infoCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Feather name="phone" size={15} color={colors.textMuted} />
            <View style={styles.infoCardText}>
              <Text style={[styles.infoCardLabel, { color: colors.textMuted }]}>Emergency Contact</Text>
              <Text style={[styles.infoCardValue, { color: colors.text }]}>{user.emergencyContact}</Text>
            </View>
          </View>
        )}

        {/* Settings rows */}
        <View style={[styles.settingsSection, { borderColor: colors.border }]}>
          <SettingsRow
            icon="edit-2"
            label="Edit Profile"
            colors={colors}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              setEditModalVisible(true);
            }}
          />
          <SettingsRow icon="bell"        label="Notifications"   colors={colors} />
          <SettingsRow icon="shield"      label="Privacy"         colors={colors} />
          <SettingsRow icon="zap"         label="Stream Quality"  colors={colors} />
          <SettingsRow icon="help-circle" label="Help & Support"  colors={colors} />
          <SettingsRow
            icon="clock"
            label="Call History"
            colors={colors}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push('/(tabs)/history');
            }}
          />
          <SettingsRow
            icon="file-text"
            label="Saved Transcripts"
            colors={colors}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push('/transcripts');
            }}
          />
          <SettingsRow
            icon="calendar"
            label="My Bookings"
            colors={colors}
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push('/my-bookings');
            }}
          />
        </View>

        {/* Admin Panel — visible only to real admin users */}
        {user?.isAdmin && (
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              router.push('/admin/dashboard');
            }}
            style={({ pressed }) => [
              styles.adminBtn,
              {
                backgroundColor: '#F97316' + '18',
                borderColor: '#F97316',
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <Feather name="layout" size={16} color="#F97316" />
            <Text style={[styles.adminBtnText, { color: '#F97316' }]}>
              Admin · Dashboard
            </Text>
            {user?.isAdmin && (
              <View style={[styles.adminPill, { backgroundColor: '#F97316' }]}>
                <Text style={styles.adminPillText}>ADMIN</Text>
              </View>
            )}
            <Feather name="chevron-right" size={14} color="#F97316" />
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
          <Text style={[styles.signOutText, { color: colors.destructive }]}>Sign out</Text>
        </Pressable>
      </ScrollView>

      {/* Edit Profile Modal */}
      <EditProfileModal
        visible={editModalVisible}
        initial={{
          fullName: user?.fullName ?? '',
          lga:      user?.lga ?? '',
          state:    user?.state ?? 'Akwa Ibom',
        }}
        onClose={() => setEditModalVisible(false)}
        onSave={handleSaveProfile}
        colors={colors}
      />
    </>
  );
}

// ─── SettingsRow ──────────────────────────────────────────────────────────────

function SettingsRow({
  icon,
  label,
  onPress,
  colors,
}: {
  icon: React.ComponentProps<typeof Feather>['name'];
  label: string;
  onPress?: () => void;
  colors: ReturnType<typeof import('@/hooks/useColors').useColors>;
}) {
  return (
    <Pressable
      onPress={onPress}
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

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 16, paddingBottom: 16 },
  headerTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  // Avatar
  profileSection: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 16,
    paddingHorizontal: 16,
    marginBottom: 20,
  },
  avatarWrap: { position: 'relative', flexShrink: 0 },
  avatar: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarImage: { width: 72, height: 72, borderRadius: 36 },
  avatarText: { color: '#FFFFFF', fontSize: 30, fontWeight: '800' },
  cameraOverlay: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Name block
  nameBlock: { flex: 1, gap: 4, paddingTop: 4 },
  displayName: { fontSize: 20, fontWeight: '800' },
  phone: { fontSize: 13, fontWeight: '500' },
  lgaText: { fontSize: 12, marginTop: 2 },
  roleBadge: {
    alignSelf: 'flex-start',
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 3,
    marginTop: 4,
  },
  roleText: { fontSize: 11, fontWeight: '700' },
  // Tags
  tagsSection: { paddingHorizontal: 16, marginBottom: 16 },
  tagsLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 },
  tagsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: { borderRadius: 20, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 5 },
  tagText: { fontSize: 12, fontWeight: '600' },
  // Info card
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
  // Settings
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
  // Admin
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
  adminPill: {
    borderRadius: 8,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  adminPillText: { color: '#FFFFFF', fontSize: 9, fontWeight: '800', letterSpacing: 0.5 },
  // Sign out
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
  // Edit Profile Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingBottom: 40,
    paddingTop: 12,
  },
  modalHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 18,
  },
  modalTitle: { fontSize: 18, fontWeight: '800', marginBottom: 20 },
  fieldLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    fontWeight: '500',
    marginBottom: 16,
  },
  saveBtn: {
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 4,
  },
  saveBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  cancelBtn: { alignItems: 'center', paddingVertical: 14 },
  cancelBtnText: { fontSize: 14, fontWeight: '600' },
});
