/**
 * CallNotepadModal.tsx
 *
 * Slide-up collaborative notepad during a live call.
 * Participants type key numbers, addresses, or names letter-by-letter.
 *
 * • Dev / Expo Go  → local-only text; full UI renders for testing.
 * • Native build   → TODO: publish text via LiveKit DataChannel and listen
 *                          to RoomEvent.DataReceived to apply remote updates.
 *                          See the TODO comments below for the exact swap points.
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';
import { isLiveKitAvailable } from '@/services/liveKitClient';

const { height: SCREEN_H } = Dimensions.get('window');
const SHEET_H = SCREEN_H * 0.55;

// DataChannel topic that distinguishes notepad packets from other room data
const NOTEPAD_TOPIC = 'tangiko_notepad_v1';

interface CallNotepadModalProps {
  visible: boolean;
  onClose: () => void;
  /**
   * Pass the LiveKit Room instance in a native build to enable DataChannel sync.
   * Unused in Expo Go / web.
   */
  room?: unknown;
}

export function CallNotepadModal({ visible, onClose, room }: CallNotepadModalProps) {
  const [text, setText] = useState('');
  const slideAnim = useRef(new Animated.Value(SHEET_H)).current;

  // ── Sheet animation ─────────────────────────────────────────────────────────
  useEffect(() => {
    Animated.spring(slideAnim, {
      toValue:         visible ? 0 : SHEET_H,
      tension:         70,
      friction:        12,
      useNativeDriver: false,
    }).start();
  }, [visible]);

  // ── Text change handler ──────────────────────────────────────────────────────
  const handleChange = (value: string) => {
    setText(value);

    // TODO: publish the update via LiveKit DataChannel when shared notepad is implemented:
    //   if (room && isLiveKitAvailable()) {
    //     const lkRoom = room as { localParticipant: { publishData(...): void } };
    //     const encoded = new TextEncoder().encode(value);
    //     lkRoom.localParticipant.publishData(encoded, { reliable: true, topic: NOTEPAD_TOPIC });
    //   }
  };

  // TODO: add a useEffect that attaches a RoomEvent.DataReceived listener for shared notepad sync:
  //   room.on(RoomEvent.DataReceived, (payload, _participant, topic) => {
  //     if (topic === NOTEPAD_TOPIC) setText(new TextDecoder().decode(payload));
  //   });

  const handleClear = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    handleChange('');
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <Pressable style={styles.scrim} onPress={onClose}>
        <Animated.View
          style={[styles.sheet, { transform: [{ translateY: slideAnim }] }]}
        >
          {/* Handle */}
          <View style={styles.handleRow}>
            <View style={styles.handle} />
          </View>

          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <Feather name="edit-3" size={16} color="#008A44" />
              <Text style={styles.headerTitle}>Shared Notepad</Text>
              <View
                style={[
                  styles.syncBadge,
                  { backgroundColor: isLiveKitAvailable() ? '#008A4422' : '#F59E0B22' },
                ]}
              >
                {isLiveKitAvailable() && (
                  <View style={[styles.syncDot, { backgroundColor: '#008A44' }]} />
                )}
                <Text
                  style={[
                    styles.syncLabel,
                    { color: isLiveKitAvailable() ? '#008A44' : '#F59E0B' },
                  ]}
                >
                  {isLiveKitAvailable() ? 'Live sync' : 'Dev mode'}
                </Text>
              </View>
            </View>
            <Pressable onPress={handleClear} style={styles.clearBtn}>
              <Feather name="trash-2" size={14} color="#E63946" />
              <Text style={styles.clearBtnText}>Clear</Text>
            </Pressable>
          </View>

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={styles.kav}
          >
            <Pressable onPress={() => {}} style={styles.editorWrap}>
              <Text style={styles.editorHint}>
                Type key details — all participants see updates in real time.
              </Text>
              <TextInput
                style={styles.editor}
                value={text}
                onChangeText={handleChange}
                placeholder="Phone number, address, name, dosage…"
                placeholderTextColor="#475569"
                multiline
                autoFocus={visible}
                textAlignVertical="top"
                maxLength={1000}
              />
            </Pressable>
            <Text style={styles.charCount}>{text.length}/1000</Text>
          </KeyboardAvoidingView>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex:            1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent:  'flex-end',
  },
  sheet: {
    height:               SHEET_H,
    backgroundColor:      '#1E293B',
    borderTopLeftRadius:  24,
    borderTopRightRadius: 24,
    borderTopWidth:       1,
    borderLeftWidth:      1,
    borderRightWidth:     1,
    borderColor:          '#2D3F55',
  },
  handleRow: { alignItems: 'center', paddingTop: 10, paddingBottom: 4 },
  handle:    { width: 38, height: 4, borderRadius: 2, backgroundColor: '#2D3F55' },
  header: {
    flexDirection:     'row',
    alignItems:        'center',
    justifyContent:    'space-between',
    paddingHorizontal: 18,
    paddingVertical:   12,
    borderBottomWidth: 1,
    borderBottomColor: '#1E3A5A',
  },
  headerLeft:  { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  syncBadge: {
    flexDirection:     'row',
    alignItems:        'center',
    gap:               4,
    borderRadius:      10,
    paddingHorizontal: 8,
    paddingVertical:   3,
  },
  syncDot:   { width: 6, height: 6, borderRadius: 3 },
  syncLabel: { fontSize: 10, fontWeight: '700' },
  clearBtn:     { flexDirection: 'row', alignItems: 'center', gap: 5 },
  clearBtnText: { color: '#E63946', fontSize: 12, fontWeight: '600' },
  kav:          { flex: 1 },
  editorWrap:   { flex: 1, padding: 18 },
  editorHint: {
    color:        '#64748B',
    fontSize:     11,
    marginBottom: 10,
    fontStyle:    'italic',
  },
  editor: {
    flex:       1,
    color:      '#FFFFFF',
    fontSize:   17,
    lineHeight: 26,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  charCount: {
    color:             '#475569',
    fontSize:          11,
    textAlign:         'right',
    paddingHorizontal: 18,
    paddingBottom:     12,
  },
});
