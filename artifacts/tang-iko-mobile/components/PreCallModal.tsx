import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import { useColors } from '@/hooks/useColors';
import { CALL_CATEGORIES, CallCategory, PreCallContext } from '@/types/callTypes';

const { height: SCREEN_H } = Dimensions.get('window');
const SHEET_HEIGHT = SCREEN_H * 0.75;

interface PreCallModalProps {
  visible: boolean;
  onClose: () => void;
  onFindInterpreter: (ctx: PreCallContext) => void;
}

export function PreCallModal({ visible, onClose, onFindInterpreter }: PreCallModalProps) {
  const colors = useColors();
  const slideAnim = useRef(new Animated.Value(SHEET_HEIGHT)).current;

  const [category, setCategory] = useState<CallCategory | null>(null);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (visible) {
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 70,
        friction: 12,
      }).start();
    } else {
      Animated.timing(slideAnim, {
        toValue: SHEET_HEIGHT,
        duration: 220,
        easing: Easing.in(Easing.ease),
        useNativeDriver: true,
      }).start();
    }
  }, [visible]);

  const handleFind = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onFindInterpreter({ category, notes: notes.trim() });
    onClose();
  };

  const handleSelectCategory = (id: CallCategory) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    // Select the category visually, then immediately navigate to the
    // interpreter list — no second button press required.
    setCategory(id);
    onFindInterpreter({ category: id, notes: notes.trim() });
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      {/* Scrim */}
      <Pressable style={styles.scrim} onPress={onClose}>
        <Animated.View
          style={[
            styles.sheet,
            { backgroundColor: colors.surface, borderColor: colors.border },
            { transform: [{ translateY: slideAnim }] },
          ]}
        >
          {/* Swipe handle */}
          <View style={styles.handleWrap}>
            <View style={[styles.handle, { backgroundColor: colors.border }]} />
          </View>

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          >
            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              onStartShouldSetResponder={() => true}
            >
              <Pressable onPress={() => {}} style={styles.inner}>
                {/* Title */}
                <Text style={[styles.title, { color: colors.text }]}>
                  Pre-Call Context
                </Text>
                <Text style={[styles.subtitle, { color: colors.textMuted }]}>
                  Help your interpreter prepare by selecting a category and
                  adding optional notes.
                </Text>

                {/* Category */}
                <Text style={[styles.label, { color: colors.textMuted }]}>
                  CATEGORY
                </Text>
                <View style={styles.categoryGrid}>
                  {CALL_CATEGORIES.map((cat) => {
                    const selected = category === cat.id;
                    return (
                      <Pressable
                        key={cat.id}
                        onPress={() => handleSelectCategory(cat.id)}
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={`${cat.label} category`}
                        accessibilityHint={
                          selected
                            ? 'Currently selected. Tap to deselect.'
                            : 'Tap to select this category for your call.'
                        }
                        accessibilityState={{ selected }}
                        style={({ pressed }) => [
                          styles.catChip,
                          {
                            backgroundColor: selected
                              ? cat.color + 'EE'
                              : colors.background,
                            borderColor: selected ? cat.color : colors.border,
                            opacity: pressed ? 0.8 : 1,
                            transform: [{ scale: pressed ? 0.96 : 1 }],
                            minHeight: 44,
                          },
                        ]}
                      >
                        <Text style={styles.catEmoji}>{cat.icon}</Text>
                        <Text
                          style={[
                            styles.catLabel,
                            { color: selected ? '#FFFFFF' : colors.text },
                          ]}
                        >
                          {cat.label}
                        </Text>
                        {selected && (
                          <Feather name="check" size={12} color="#FFFFFF" />
                        )}
                      </Pressable>
                    );
                  })}
                </View>

                {/* Notes */}
                <Text
                  style={[styles.label, { color: colors.textMuted, marginTop: 20 }]}
                >
                  NOTES FOR INTERPRETER (OPTIONAL)
                </Text>
                <TextInput
                  style={[
                    styles.notesInput,
                    {
                      backgroundColor: colors.background,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                  placeholder={
                    'e.g. Cardiology appointment with Dr. Smith — patient has\n' +
                    'questions about their echocardiogram results.'
                  }
                  placeholderTextColor={colors.textMuted}
                  multiline
                  numberOfLines={4}
                  value={notes}
                  onChangeText={setNotes}
                  maxLength={300}
                  textAlignVertical="top"
                />
                <Text
                  style={[styles.charCount, { color: colors.textMuted }]}
                >
                  {notes.length}/300
                </Text>

                {/* CTA */}
                <Pressable
                  onPress={handleFind}
                  style={({ pressed }) => [
                    styles.findBtn,
                    {
                      backgroundColor: colors.primary,
                      opacity: pressed ? 0.85 : 1,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <Feather name="search" size={18} color="#FFFFFF" />
                  <Text style={styles.findBtnText}>Find Interpreter</Text>
                </Pressable>
              </Pressable>
            </ScrollView>
          </KeyboardAvoidingView>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    height: SHEET_HEIGHT,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
  handleWrap: { alignItems: 'center', paddingTop: 10, paddingBottom: 6 },
  handle: { width: 38, height: 4, borderRadius: 2 },
  inner: { paddingHorizontal: 22, paddingBottom: 32 },
  title: { fontSize: 20, fontWeight: '800', marginBottom: 6, letterSpacing: -0.3 },
  subtitle: { fontSize: 13, lineHeight: 19, marginBottom: 22 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 10 },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  catChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1.5,
    borderRadius: 22,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  catEmoji: { fontSize: 14 },
  catLabel: { fontSize: 13, fontWeight: '600' },
  notesInput: {
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
    fontSize: 14,
    lineHeight: 21,
    minHeight: 96,
  },
  charCount: { fontSize: 11, textAlign: 'right', marginTop: 4, marginBottom: 4 },
  findBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 16,
    marginTop: 20,
  },
  findBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
});
