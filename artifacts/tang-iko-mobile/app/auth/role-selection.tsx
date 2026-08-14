import React, { useState } from 'react';
import {
  ActivityIndicator,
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
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { SessionUser } from '@/services/authStorage';

type Role = SessionUser['role'];

interface RoleOption {
  id: Role;
  icon: React.ComponentProps<typeof Feather>['name'];
  title: string;
  subtitle: string;
  accent: string;
}

const ROLES: RoleOption[] = [
  {
    id: 'deaf_user',
    icon: 'heart',
    title: 'Patient / Deaf User',
    subtitle:
      'Get connected with interpreters, medical professionals, and family',
    accent: '#008A44',
  },
  {
    id: 'doctor_nurse',
    icon: 'activity',
    title: 'Doctor / Nurse',
    subtitle: 'Provide care with sign language support for deaf patients',
    accent: '#3B82F6',
  },
  {
    id: 'interpreter',
    icon: 'users',
    title: 'Sign Language Interpreter',
    subtitle:
      'Facilitate communication between patients, medical staff, and families. Requires admin approval.',
    accent: '#F36F21',
  },
  {
    id: 'family_member',
    icon: 'user-check',
    title: 'Family Member',
    subtitle:
      'Join calls to assist and stay connected with loved ones using sign language translation',
    accent: '#8B5CF6',
  },
  {
    id: 'hearing_user',
    icon: 'message-square',
    title: 'General / Hearing User',
    subtitle:
      'Connect with deaf friends, colleagues, or services with real-time captions',
    accent: '#14B8A6',
  },
];

const SIGNING_STYLES = [
  'ASL', 'BSL', 'NSL', 'ISL', 'PSE', 'SEE', 'Tactile', 'Baby Sign',
];

export default function RoleSelectionScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { saveSession } = useAuth();

  const { userId, accessToken, refreshToken, phone } =
    useLocalSearchParams<{
      userId: string;
      accessToken: string;
      refreshToken: string;
      phone: string;
    }>();

  const [role, setRole] = useState<Role | null>(null);
  const [fullName, setFullName] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [dialectTags, setDialectTags] = useState<string[]>([]);
  const [pronouns, setPronouns] = useState('');
  const [saving, setSaving] = useState(false);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const toggleTag = (tag: string) => {
    setDialectTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleContinue = async () => {
    if (!role) {
      Alert.alert('Select a role', 'Please choose how you will use Tang Ikô.');
      return;
    }
    if (!fullName.trim()) {
      Alert.alert('Name required', 'Please enter your full name.');
      return;
    }

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setSaving(true);

    const user: SessionUser = {
      id: userId ?? `local_${Date.now()}`,
      phone: phone ?? '',
      role,
      approvalStatus: role === 'interpreter' ? 'pending_approval' : 'approved',
      fullName: fullName.trim(),
      pronouns: pronouns.trim() || undefined,
      emergencyContact: emergencyContact.trim() || undefined,
      dialectTags: dialectTags.length > 0 ? dialectTags : undefined,
    };

    await saveSession({
      accessToken: accessToken ?? '',
      refreshToken: refreshToken ?? '',
      user,
    });

    setSaving(false);
    // AuthGate handles routing to (tabs) or pending-approval based on role
  };

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={{ paddingBottom: bottomPad + 20 }}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 16 }]}>
        <Text style={[styles.title, { color: colors.text }]}>
          Choose your role
        </Text>
        <Text style={[styles.subtitle, { color: colors.textMuted }]}>
          This helps us personalise your Tang Ikô experience.
        </Text>
      </View>

      {/* Role cards */}
      <View style={styles.roleList}>
        {ROLES.map((r) => {
          const selected = role === r.id;
          return (
            <Pressable
              key={r.id}
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setRole(r.id);
              }}
              style={({ pressed }) => [
                styles.roleCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: selected ? r.accent : colors.border,
                  borderWidth: selected ? 2 : 1,
                  opacity: pressed ? 0.85 : 1,
                  transform: [{ scale: pressed ? 0.98 : 1 }],
                },
              ]}
            >
              <View
                style={[
                  styles.roleIcon,
                  { backgroundColor: r.accent + (selected ? 'FF' : '33') },
                ]}
              >
                <Feather name={r.icon} size={22} color={selected ? '#FFFFFF' : r.accent} />
              </View>
              <View style={styles.roleText}>
                <Text style={[styles.roleTitle, { color: colors.text }]}>
                  {r.title}
                </Text>
                <Text style={[styles.roleSub, { color: colors.textMuted }]}>
                  {r.subtitle}
                </Text>
              </View>
              {selected && (
                <View style={[styles.check, { backgroundColor: r.accent }]}>
                  <Feather name="check" size={14} color="#FFFFFF" />
                </View>
              )}
            </Pressable>
          );
        })}
      </View>

      {/* Profile form — shown once a role is selected */}
      {!!role && (
        <View style={styles.form}>
          <Text style={[styles.formSection, { color: colors.text }]}>
            Profile Details
          </Text>

          <Field label="FULL NAME" required>
            <TextInput
              style={[styles.input, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border }]}
              placeholder="e.g. Adaeze Okafor"
              placeholderTextColor={colors.textMuted}
              value={fullName}
              onChangeText={setFullName}
              maxLength={60}
            />
          </Field>

          <Field label="EMERGENCY CONTACT">
            <TextInput
              style={[styles.input, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border }]}
              placeholder="+234 800 000 0000"
              placeholderTextColor={colors.textMuted}
              value={emergencyContact}
              onChangeText={setEmergencyContact}
              keyboardType="phone-pad"
              maxLength={20}
            />
          </Field>

          <Field label="PRONOUNS">
            <TextInput
              style={[styles.input, { backgroundColor: colors.surface, color: colors.text, borderColor: colors.border }]}
              placeholder="e.g. she/her, he/him, they/them"
              placeholderTextColor={colors.textMuted}
              value={pronouns}
              onChangeText={setPronouns}
              maxLength={40}
            />
          </Field>

          {/* Dialect / Signing style tags (interpreter, deaf users, family members) */}
          {(role === 'interpreter' || role === 'deaf_user' || role === 'family_member') && (
            <Field label="DIALECT / SIGNING STYLE">
              <View style={styles.tagWrap}>
                {SIGNING_STYLES.map((tag) => {
                  const active = dialectTags.includes(tag);
                  return (
                    <Pressable
                      key={tag}
                      onPress={() => toggleTag(tag)}
                      style={[
                        styles.tag,
                        {
                          backgroundColor: active
                            ? colors.primary
                            : colors.surface,
                          borderColor: active ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.tagText,
                          { color: active ? '#FFFFFF' : colors.textMuted },
                        ]}
                      >
                        {tag}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </Field>
          )}

          {role === 'interpreter' && (
            <View
              style={[
                styles.approvalNotice,
                { backgroundColor: colors.accent + '22', borderColor: colors.accent },
              ]}
            >
              <Feather name="clock" size={16} color={colors.accent} />
              <Text style={[styles.approvalText, { color: colors.accent }]}>
                Interpreter accounts require admin approval before accessing call queues.
              </Text>
            </View>
          )}

          <Pressable
            onPress={handleContinue}
            disabled={saving}
            style={({ pressed }) => [
              styles.continueBtn,
              {
                backgroundColor: colors.primary,
                opacity: pressed ? 0.85 : 1,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              },
            ]}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.continueBtnText}>
                {role === 'interpreter' ? 'Submit Application' : 'Continue'}
              </Text>
            )}
          </Pressable>
        </View>
      )}
    </ScrollView>
  );
}

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  const colors = useColors();
  return (
    <View style={styles.fieldWrap}>
      <Text style={[styles.fieldLabel, { color: colors.textMuted }]}>
        {label}
        {required && <Text style={{ color: '#E63946' }}> *</Text>}
      </Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 24, paddingBottom: 20 },
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, marginBottom: 6 },
  subtitle: { fontSize: 14, lineHeight: 21 },
  roleList: { paddingHorizontal: 20, gap: 12 },
  roleCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    borderRadius: 16,
    padding: 16,
  },
  roleIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  roleText: { flex: 1 },
  roleTitle: { fontSize: 15, fontWeight: '700', marginBottom: 3 },
  roleSub: { fontSize: 12, lineHeight: 17 },
  check: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  form: { paddingHorizontal: 20, paddingTop: 28, gap: 0 },
  formSection: { fontSize: 18, fontWeight: '800', marginBottom: 16 },
  fieldWrap: { marginBottom: 16 },
  fieldLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 7 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  tagWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  tagText: { fontSize: 12, fontWeight: '600' },
  approvalNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginTop: 4,
    marginBottom: 16,
  },
  approvalText: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: '500' },
  continueBtn: {
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  continueBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
});
