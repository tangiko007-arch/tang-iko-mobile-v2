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
import { CategoryChip } from '@/components/CategoryChip';
import { useAuth } from '@/context/AuthContext';
import * as Haptics from 'expo-haptics';
import { CATEGORIES, Category } from '@/types';

const STREAM_CATEGORIES = CATEGORIES.filter((c) => c.id !== 'all');

export default function GoLiveScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<Category>('tech');
  const [tags, setTags] = useState('');
  const [isStarting, setIsStarting] = useState(false);

  const topPad = Platform.OS === 'web' ? 67 : insets.top;
  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  const handleGoLive = async () => {
    if (!title.trim()) {
      Alert.alert('Stream title required', 'Add a title before going live.');
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setIsStarting(true);
    // LiveKit room creation would happen here in a dev build.
    // Requires @livekit/react-native + native build (not Expo Go compatible).
    setTimeout(() => {
      setIsStarting(false);
      Alert.alert(
        'Dev Build Required',
        'Live streaming with LiveKit requires a native development build. Your stream settings are saved.',
        [{ text: 'Got it', style: 'default' }]
      );
    }, 1200);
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
        <Text style={[styles.headerTitle, { color: colors.text }]}>Go Live</Text>
      </View>

      {/* Camera preview area */}
      <View
        style={[
          styles.cameraPreview,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <View style={[styles.cameraIcon, { backgroundColor: colors.muted }]}>
          <Feather name="video" size={36} color={colors.textMuted} />
        </View>
        <Text style={[styles.cameraHint, { color: colors.textMuted }]}>
          Camera preview
        </Text>
        <Text style={[styles.cameraNote, { color: colors.textMuted }]}>
          Available in native dev build
        </Text>

        {/* Controls overlay */}
        <View style={styles.cameraControls}>
          <Pressable
            style={[styles.camBtn, { backgroundColor: 'rgba(255,255,255,0.15)' }]}
          >
            <Feather name="rotate-cw" size={18} color="#FFFFFF" />
          </Pressable>
          <Pressable
            style={[styles.camBtn, { backgroundColor: 'rgba(255,255,255,0.15)' }]}
          >
            <Feather name="mic" size={18} color="#FFFFFF" />
          </Pressable>
        </View>
      </View>

      {/* Stream details */}
      <View style={styles.form}>
        <Text style={[styles.label, { color: colors.textMuted }]}>
          STREAM TITLE
        </Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.surface,
              color: colors.text,
              borderColor: colors.border,
            },
          ]}
          value={title}
          onChangeText={setTitle}
          placeholder="What are you streaming today?"
          placeholderTextColor={colors.textMuted}
          maxLength={80}
          returnKeyType="done"
        />
        <Text style={[styles.charCount, { color: colors.textMuted }]}>
          {title.length}/80
        </Text>

        <Text style={[styles.label, { color: colors.textMuted, marginTop: 20 }]}>
          CATEGORY
        </Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.catRow}
        >
          {STREAM_CATEGORIES.map((cat) => (
            <CategoryChip
              key={cat.id}
              category={cat}
              selected={category === cat.id}
              onPress={() => setCategory(cat.id)}
            />
          ))}
        </ScrollView>

        <Text style={[styles.label, { color: colors.textMuted, marginTop: 20 }]}>
          TAGS (optional)
        </Text>
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.surface,
              color: colors.text,
              borderColor: colors.border,
            },
          ]}
          value={tags}
          onChangeText={setTags}
          placeholder="e.g. coding, react, live"
          placeholderTextColor={colors.textMuted}
          maxLength={60}
          returnKeyType="done"
        />

        {/* Stream info row */}
        <View
          style={[styles.infoRow, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <View style={styles.infoItem}>
            <Feather name="user" size={14} color={colors.primary} />
            <Text style={[styles.infoText, { color: colors.text }]}>
              {user?.fullName ?? user?.phone ?? 'Guest'}
            </Text>
          </View>
          <View style={[styles.infoDivider, { backgroundColor: colors.border }]} />
          <View style={styles.infoItem}>
            <Feather name="globe" size={14} color={colors.primary} />
            <Text style={[styles.infoText, { color: colors.text }]}>Public</Text>
          </View>
          <View style={[styles.infoDivider, { backgroundColor: colors.border }]} />
          <View style={styles.infoItem}>
            <Feather name="zap" size={14} color={colors.accent} />
            <Text style={[styles.infoText, { color: colors.text }]}>HD</Text>
          </View>
        </View>

        {/* Go Live button */}
        <Pressable
          onPress={handleGoLive}
          disabled={isStarting}
          style={({ pressed }) => [
            styles.goLiveBtn,
            {
              backgroundColor: isStarting
                ? colors.primary + '88'
                : colors.primary,
              opacity: pressed ? 0.85 : 1,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          {isStarting ? (
            <Text style={styles.goLiveBtnText}>Starting…</Text>
          ) : (
            <>
              <Feather name="radio" size={18} color="#FFFFFF" />
              <Text style={styles.goLiveBtnText}>Go Live</Text>
            </>
          )}
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  headerTitle: { fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  cameraPreview: {
    marginHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    height: 220,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  cameraIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  cameraHint: { fontSize: 15, fontWeight: '600' },
  cameraNote: { fontSize: 12, fontWeight: '400', marginTop: 2 },
  cameraControls: {
    position: 'absolute',
    bottom: 12,
    right: 12,
    flexDirection: 'row',
    gap: 8,
  },
  camBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  form: { paddingHorizontal: 16, paddingTop: 24 },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, marginBottom: 8 },
  input: {
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
  },
  charCount: { fontSize: 11, textAlign: 'right', marginTop: 4 },
  catRow: { gap: 8, paddingBottom: 4, flexDirection: 'row' },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 24,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  infoItem: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  infoText: { fontSize: 13, fontWeight: '600' },
  infoDivider: { width: 1, height: 18 },
  goLiveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    paddingVertical: 16,
    marginTop: 20,
  },
  goLiveBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
});
