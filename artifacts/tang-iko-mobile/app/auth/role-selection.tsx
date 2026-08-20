import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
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
import { useLocalSearchParams, useRouter } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { useAuth } from '@/context/AuthContext';
import { SessionUser } from '@/services/authStorage';
import { saveProfile, type SaveProfileResult } from '@/services/authApi';

type Role = SessionUser['role'];
type Gender = 'male' | 'female';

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

const AK_IBOM_LGAS = [
  'Abak', 'Eastern Obolo', 'Eket', 'Esit Eket', 'Essien Udim',
  'Etim Ekpo', 'Etinan', 'Ibeno', 'Ibesikpo Asutan', 'Ibiono Ibom',
  'Ika', 'Ikono', 'Ikot Abasi', 'Ikot Ekpene', 'Ini', 'Itu', 'Mbo',
  'Mkpat-Enin', 'Nsit-Atai', 'Nsit-Ibom', 'Nsit-Ubium', 'Obot Akara',
  'Okobo', 'Onna', 'Oron', 'Oruk Anam', 'Udung-Uko', 'Ukanafun',
  'Uruan', 'Urue-Offong/Oruko', 'Uyo',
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
  const [gender, setGender] = useState<Gender | null>(null);
  const [emergencyContact, setEmergencyContact] = useState('');
  const [lga, setLga] = useState<string | null>(null);
  const [lgaOpen, setLgaOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  // All four required fields must be filled to enable Continue
  const canContinue =
    !!role &&
    fullName.trim().length > 0 &&
    gender !== null &&
    emergencyContact.trim().length > 0 &&
    lga !== null;

  const handleContinue = async () => {
    if (!role) {
      Alert.alert('Select a role', 'Please choose how you will use Tang Ikô.');
      return;
    }
    if (!fullName.trim()) {
      Alert.alert('Name required', 'Please enter your full name.');
      return;
    }
    if (!gender) {
      Alert.alert('Gender required', 'Please select your gender.');
      return;
    }
    if (!emergencyContact.trim()) {
      Alert.alert('Emergency contact required', 'Please enter an emergency contact number.');
      return;
    }
    if (!lga) {
      Alert.alert('LGA required', 'Please select your Local Government Area.');
      return;
    }

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setSaving(true);

    // Save profile to backend — MUST succeed before the session is persisted locally.
    // On failure: show a clear error, stay on this screen, do NOT navigate.
    let result: SaveProfileResult;
    try {
      result = await saveProfile(
        {
          fullName: fullName.trim(),
          role,
          lga: lga!,
          gender: gender ?? undefined,
          emergencyContact: emergencyContact.trim() || undefined,
        },
        accessToken ?? ''
      );
    } catch (err) {
      console.error('[role-selection] Profile save failed:', err);
      setSaving(false);
      const errWithStatus = err as { status?: number };
      const status = errWithStatus.status;
      let message: string;
      if (status === undefined || status === 0) {
        // No HTTP response — network/connectivity error
        message = 'Unable to reach Tang Ikô. Check your internet connection and try again.';
      } else if (status === 401) {
        // Session token missing or expired
        message = 'Your session has expired. Please sign in again.';
      } else if (status >= 400 && status < 500) {
        // Validation or client error (400, 409, etc.)
        message = 'Some profile information could not be saved. Please check your details and try again.';
      } else {
        // Server-side failure (500+)
        message = "We couldn't save your profile right now. Please try again.";
      }
      Alert.alert('Profile not saved', message);
      return; // Stay on Role Selection — user can retry
    }

    // Build the local session from the backend's authoritative response,
    // not from form state, so what is stored locally always matches the database.
    const savedUser = result.user;
    const user: SessionUser = {
      id:               savedUser.id,
      phone:            savedUser.phone,
      role:             savedUser.role as SessionUser['role'],
      approvalStatus:   (savedUser.approvalStatus as SessionUser['approvalStatus']) ?? null,
      fullName:         savedUser.fullName ?? undefined,
      gender:           (savedUser.gender as 'male' | 'female' | undefined) ?? undefined,
      emergencyContact: savedUser.emergencyContact ?? undefined,
      lga:              savedUser.lga ?? undefined,
    };

    await saveSession({
      accessToken:  accessToken ?? '',
      refreshToken: refreshToken ?? '',
      user,
    });

    setSaving(false);
    // AuthGate handles routing to (tabs) or pending-approval based on role/approvalStatus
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
                <Feather
                  name={r.icon}
                  size={22}
                  color={selected ? '#FFFFFF' : r.accent}
                />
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

          {/* Full Name */}
          <Field label="FULL NAME" required>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: colors.surface,
                  color: colors.text,
                  borderColor: colors.border,
                },
              ]}
              placeholder="e.g. Edidiong Udoma"
              placeholderTextColor={colors.textMuted}
              value={fullName}
              onChangeText={setFullName}
              maxLength={60}
            />
          </Field>

          {/* Gender toggle */}
          <Field label="GENDER" required>
            <View style={styles.genderRow}>
              {(['male', 'female'] as Gender[]).map((g) => {
                const active = gender === g;
                return (
                  <Pressable
                    key={g}
                    onPress={() => {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      setGender(g);
                    }}
                    style={({ pressed }) => [
                      styles.genderBtn,
                      {
                        backgroundColor: active
                          ? colors.primary
                          : colors.surface,
                        borderColor: active ? colors.primary : colors.border,
                        opacity: pressed ? 0.8 : 1,
                        transform: [{ scale: pressed ? 0.97 : 1 }],
                      },
                    ]}
                  >
                    <Feather
                      name={g === 'male' ? 'user' : 'user'}
                      size={15}
                      color={active ? '#FFFFFF' : colors.textMuted}
                    />
                    <Text
                      style={[
                        styles.genderBtnText,
                        { color: active ? '#FFFFFF' : colors.text },
                      ]}
                    >
                      {g === 'male' ? 'Male' : 'Female'}
                    </Text>
                    {active && (
                      <Feather name="check" size={13} color="#FFFFFF" />
                    )}
                  </Pressable>
                );
              })}
            </View>
          </Field>

          {/* Emergency Contact */}
          <Field label="EMERGENCY CONTACT" required>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: colors.surface,
                  color: colors.text,
                  borderColor: colors.border,
                },
              ]}
              placeholder="+234 800 000 0000"
              placeholderTextColor={colors.textMuted}
              value={emergencyContact}
              onChangeText={setEmergencyContact}
              keyboardType="phone-pad"
              maxLength={20}
            />
          </Field>

          {/* State — fixed */}
          <Field label="STATE">
            <View
              style={[
                styles.input,
                styles.disabledInput,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  flexDirection: 'row',
                  alignItems: 'center',
                },
              ]}
            >
              <Feather
                name="map-pin"
                size={14}
                color={colors.textMuted}
                style={{ marginRight: 8 }}
              />
              <Text style={[styles.disabledText, { color: colors.textMuted }]}>
                Akwa Ibom State
              </Text>
              <Feather
                name="lock"
                size={12}
                color={colors.border}
                style={{ marginLeft: 'auto' }}
              />
            </View>
          </Field>

          {/* LGA dropdown */}
          <Field label="LOCAL GOVERNMENT AREA" required>
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setLgaOpen(true);
              }}
              style={({ pressed }) => [
                styles.input,
                styles.dropdownTrigger,
                {
                  backgroundColor: colors.surface,
                  borderColor: lga ? colors.primary : colors.border,
                  borderWidth: lga ? 1.5 : 1,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.dropdownValue,
                  { color: lga ? colors.text : colors.textMuted },
                ]}
              >
                {lga ?? 'Select LGA…'}
              </Text>
              <Feather
                name="chevron-down"
                size={16}
                color={lga ? colors.primary : colors.textMuted}
              />
            </Pressable>
          </Field>

          {/* Interpreter approval notice */}
          {role === 'interpreter' && (
            <View
              style={[
                styles.approvalNotice,
                {
                  backgroundColor: colors.accent + '22',
                  borderColor: colors.accent,
                },
              ]}
            >
              <Feather name="clock" size={16} color={colors.accent} />
              <Text style={[styles.approvalText, { color: colors.accent }]}>
                Interpreter accounts require admin approval before accessing
                call queues.
              </Text>
            </View>
          )}

          {/* Continue / Submit */}
          <Pressable
            onPress={handleContinue}
            disabled={saving || !canContinue}
            style={({ pressed }) => [
              styles.continueBtn,
              {
                backgroundColor: canContinue ? colors.primary : colors.muted,
                opacity: pressed && canContinue ? 0.85 : 1,
                transform: [{ scale: pressed && canContinue ? 0.97 : 1 }],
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

      {/* LGA picker modal */}
      <LgaPickerModal
        visible={lgaOpen}
        selected={lga}
        onSelect={(value) => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setLga(value);
          setLgaOpen(false);
        }}
        onClose={() => setLgaOpen(false)}
      />
    </ScrollView>
  );
}

// ─── LGA Picker Modal ────────────────────────────────────────────────────────

function LgaPickerModal({
  visible,
  selected,
  onSelect,
  onClose,
}: {
  visible: boolean;
  selected: string | null;
  onSelect: (v: string) => void;
  onClose: () => void;
}) {
  const colors = useColors();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable style={styles.modalScrim} onPress={onClose}>
        <View
          style={[
            styles.modalSheet,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          {/* Handle + title */}
          <View style={styles.sheetHandle}>
            <View
              style={[styles.handleBar, { backgroundColor: colors.border }]}
            />
          </View>
          <View style={styles.sheetTitleRow}>
            <Text style={[styles.sheetTitle, { color: colors.text }]}>
              Select LGA
            </Text>
            <Pressable
              onPress={onClose}
              style={[
                styles.sheetClose,
                { backgroundColor: colors.background },
              ]}
            >
              <Feather name="x" size={16} color={colors.textMuted} />
            </Pressable>
          </View>

          <FlatList
            data={AK_IBOM_LGAS}
            keyExtractor={(item) => item}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.lgaList}
            ItemSeparatorComponent={() => (
              <View
                style={[styles.lgaSep, { backgroundColor: colors.border }]}
              />
            )}
            renderItem={({ item }) => {
              const active = selected === item;
              return (
                <Pressable
                  onPress={() => onSelect(item)}
                  style={({ pressed }) => [
                    styles.lgaRow,
                    {
                      backgroundColor: active
                        ? '#008A44' + '18'
                        : pressed
                        ? colors.background
                        : 'transparent',
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.lgaLabel,
                      {
                        color: active ? '#008A44' : colors.text,
                        fontWeight: active ? '700' : '400',
                      },
                    ]}
                  >
                    {item}
                  </Text>
                  {active && (
                    <Feather name="check" size={16} color="#008A44" />
                  )}
                </Pressable>
              );
            }}
          />
        </View>
      </Pressable>
    </Modal>
  );
}

// ─── Field wrapper ────────────────────────────────────────────────────────────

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

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { paddingHorizontal: 24, paddingBottom: 20 },
  title: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5, marginBottom: 6 },
  subtitle: { fontSize: 14, lineHeight: 21 },

  // Role cards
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

  // Profile form
  form: { paddingHorizontal: 20, paddingTop: 28, gap: 0 },
  formSection: { fontSize: 18, fontWeight: '800', marginBottom: 16 },
  fieldWrap: { marginBottom: 18 },
  fieldLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 7 },

  // Shared input
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
  },

  // Gender toggle
  genderRow: { flexDirection: 'row', gap: 10 },
  genderBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 12,
    borderWidth: 1.5,
    paddingVertical: 13,
  },
  genderBtnText: { fontSize: 15, fontWeight: '700' },

  // Disabled state input
  disabledInput: { opacity: 0.6 },
  disabledText: { fontSize: 15, flex: 1 },

  // LGA dropdown trigger
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dropdownValue: { fontSize: 15, flex: 1 },

  // Approval notice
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

  // Continue button
  continueBtn: {
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  continueBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },

  // LGA modal
  modalScrim: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    maxHeight: '72%',
  },
  sheetHandle: { alignItems: 'center', paddingTop: 10, paddingBottom: 4 },
  handleBar: { width: 38, height: 4, borderRadius: 2 },
  sheetTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  sheetTitle: { fontSize: 17, fontWeight: '800' },
  sheetClose: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lgaList: { paddingBottom: 32 },
  lgaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderRadius: 8,
  },
  lgaLabel: { fontSize: 15 },
  lgaSep: { height: 1, marginHorizontal: 20 },
});
