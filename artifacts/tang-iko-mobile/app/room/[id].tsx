/**
 * Go Live streaming room viewer — NOT a Tang Ikô interpreter call screen.
 *
 * This route (/room/[id]) is the audience viewer for the Go Live streaming
 * product feature. It uses local preview data (MOCK_ROOMS, SEED_MESSAGES)
 * while the streaming backend is in development.
 *
 * The real interpreter call screen lives at /call/room (app/call/room.tsx).
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Feather from '@expo/vector-icons/Feather';
import { useColors } from '@/hooks/useColors';
import { LiveBadge } from '@/components/LiveBadge';
import { ChatMessage, Room } from '@/types';
import { MOCK_ROOMS } from '@/data/mockRooms';
import * as Haptics from 'expo-haptics';

const CHAT_COLORS = ['#008A44', '#F36F21', '#6366F1', '#EC4899', '#14B8A6', '#F59E0B'];

function randomColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = seed.charCodeAt(i) + h * 31;
  return CHAT_COLORS[Math.abs(h) % CHAT_COLORS.length];
}

const SEED_MESSAGES: ChatMessage[] = [
  { id: '1', userId: 'u1', username: 'devwithkola', text: "This is 🔥 let's gooo", timestamp: new Date(Date.now() - 60000).toISOString(), color: randomColor('devwithkola') },
  { id: '2', userId: 'u2', username: 'naijagoalz', text: 'First time here, glad I joined!', timestamp: new Date(Date.now() - 50000).toISOString(), color: randomColor('naijagoalz') },
  { id: '3', userId: 'u3', username: 'djsoulfire', text: 'Quality is insane today 👏', timestamp: new Date(Date.now() - 40000).toISOString(), color: randomColor('djsoulfire') },
  { id: '4', userId: 'u4', username: 'artbyadaeze', text: 'Can you say hello to Lagos?', timestamp: new Date(Date.now() - 30000).toISOString(), color: randomColor('artbyadaeze') },
  { id: '5', userId: 'u5', username: 'lagoswalks', text: 'W streamer no cap', timestamp: new Date(Date.now() - 20000).toISOString(), color: randomColor('lagoswalks') },
];

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<ChatMessage[]>(SEED_MESSAGES);
  const [inputText, setInputText] = useState('');
  const [viewerCount, setViewerCount] = useState(0);
  const inputRef = useRef<TextInput>(null);

  const room: Room | undefined = MOCK_ROOMS.find((r) => r.id === id);

  // Simulate viewer count drift
  useEffect(() => {
    if (!room) return;
    setViewerCount(room.viewerCount);
    const interval = setInterval(() => {
      setViewerCount((v) => Math.max(1, v + Math.round((Math.random() - 0.45) * 15)));
    }, 3000);
    return () => clearInterval(interval);
  }, [room]);

  // Simulate incoming chat
  useEffect(() => {
    const names = ['supafan99', 'watchin_live', 'bigvibes', 'streamnerd', 'afroboss'];
    const texts = ['W', 'PogChamp!', 'Luv from Lagos 🇳🇬', 'This is top tier', 'LETS GOOO', '💚', 'First time watching — instant follow', 'sheesh'];
    const interval = setInterval(() => {
      const name = names[Math.floor(Math.random() * names.length)];
      const msg: ChatMessage = {
        id: Date.now().toString() + Math.random().toString(36).substr(2, 5),
        userId: name,
        username: name,
        text: texts[Math.floor(Math.random() * texts.length)],
        timestamp: new Date().toISOString(),
        color: randomColor(name),
      };
      setMessages((prev) => [msg, ...prev.slice(0, 99)]);
    }, 2500);
    return () => clearInterval(interval);
  }, []);

  const sendMessage = () => {
    const text = inputText.trim();
    if (!text) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const msg: ChatMessage = {
      id: Date.now().toString(),
      userId: 'me',
      username: 'you',
      text,
      timestamp: new Date().toISOString(),
      color: colors.primary,
    };
    setMessages((prev) => [msg, ...prev.slice(0, 99)]);
    setInputText('');
  };

  if (!room) {
    return (
      <View style={[styles.notFound, { backgroundColor: colors.background }]}>
        <Text style={[styles.notFoundText, { color: colors.textMuted }]}>Room not found</Text>
        <Pressable onPress={() => router.back()} style={[styles.backBtn, { backgroundColor: colors.surface }]}>
          <Text style={{ color: colors.text }}>Go back</Text>
        </Pressable>
      </View>
    );
  }

  const bottomPad = Platform.OS === 'web' ? 34 : insets.bottom;

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={0}
    >
      {/* Video area */}
      <View style={[styles.videoArea, { backgroundColor: room.thumbnailColor + '22', borderBottomColor: colors.border }]}>
        {/* Placeholder video */}
        <View style={[styles.videoPlaceholder, { backgroundColor: room.thumbnailColor + '44' }]}>
          <Feather name="video" size={40} color={room.thumbnailColor} />
          <Text style={[styles.videoNote, { color: colors.textMuted }]}>
            Live preview — dev build required
          </Text>
        </View>

        {/* Top bar */}
        <View style={[styles.videoTopBar, { paddingTop: insets.top + 8 }]}>
          <Pressable
            onPress={() => router.back()}
            style={[styles.iconCircle, { backgroundColor: 'rgba(0,0,0,0.5)' }]}
          >
            <Feather name="arrow-left" size={18} color="#FFFFFF" />
          </Pressable>
          <View style={styles.badgeRow}>
            <LiveBadge viewerCount={viewerCount} />
          </View>
          <Pressable style={[styles.iconCircle, { backgroundColor: 'rgba(0,0,0,0.5)' }]}>
            <Feather name="share-2" size={16} color="#FFFFFF" />
          </Pressable>
        </View>

        {/* Host info */}
        <View style={styles.hostBar}>
          <View style={[styles.hostAvatar, { backgroundColor: room.thumbnailColor }]}>
            <Text style={styles.hostAvatarText}>{room.hostName.charAt(0).toUpperCase()}</Text>
          </View>
          <View style={styles.hostInfo}>
            <Text style={styles.hostName} numberOfLines={1}>{room.hostName}</Text>
            <Text style={styles.roomTitle} numberOfLines={1}>{room.title}</Text>
          </View>
          <Pressable
            style={({ pressed }) => [
              styles.followBtn,
              { backgroundColor: colors.primary, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Text style={styles.followBtnText}>Follow</Text>
          </Pressable>
        </View>
      </View>

      {/* Chat */}
      <FlatList
        data={messages}
        keyExtractor={(item) => item.id}
        inverted
        showsVerticalScrollIndicator={false}
        scrollEnabled={!!messages.length}
        contentContainerStyle={styles.chatContent}
        renderItem={({ item }) => (
          <View style={styles.chatRow}>
            <Text style={[styles.chatUser, { color: item.color }]}>{item.username}</Text>
            <Text style={[styles.chatText, { color: colors.text }]}>{item.text}</Text>
          </View>
        )}
      />

      {/* Input */}
      <View
        style={[
          styles.inputBar,
          {
            backgroundColor: colors.surface,
            borderTopColor: colors.border,
            paddingBottom: bottomPad + 8,
          },
        ]}
      >
        <TextInput
          ref={inputRef}
          style={[styles.chatInput, { backgroundColor: colors.muted, color: colors.text }]}
          placeholder="Say something…"
          placeholderTextColor={colors.textMuted}
          value={inputText}
          onChangeText={setInputText}
          returnKeyType="send"
          onSubmitEditing={sendMessage}
          blurOnSubmit={false}
        />
        <Pressable
          onPress={sendMessage}
          disabled={!inputText.trim()}
          style={({ pressed }) => [
            styles.sendBtn,
            {
              backgroundColor: inputText.trim() ? colors.primary : colors.muted,
              opacity: pressed ? 0.75 : 1,
            },
          ]}
        >
          <Feather name="send" size={16} color={inputText.trim() ? '#FFFFFF' : colors.textMuted} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  videoArea: {
    height: 280,
    position: 'relative',
    borderBottomWidth: 1,
  },
  videoPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  videoNote: { fontSize: 11 },
  videoTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  badgeRow: { flex: 1, alignItems: 'center' },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  hostAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hostAvatarText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
  hostInfo: { flex: 1 },
  hostName: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  roomTitle: { color: 'rgba(255,255,255,0.7)', fontSize: 11 },
  followBtn: {
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  followBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  chatContent: { paddingHorizontal: 12, paddingVertical: 8, gap: 4 },
  chatRow: { flexDirection: 'row', gap: 6, alignItems: 'flex-start', paddingVertical: 2 },
  chatUser: { fontSize: 12, fontWeight: '700', flexShrink: 0 },
  chatText: { fontSize: 12, flex: 1, lineHeight: 17 },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  chatInput: {
    flex: 1,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontSize: 14,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notFound: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  notFoundText: { fontSize: 16 },
  backBtn: { borderRadius: 10, paddingHorizontal: 20, paddingVertical: 10 },
});
