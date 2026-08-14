import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';
import { LiveBadge } from '@/components/LiveBadge';
import { Room } from '@/types';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';

interface RoomCardProps {
  room: Room;
}

const AVATAR_COLORS = [
  '#008A44', '#F36F21', '#6366F1', '#EC4899',
  '#14B8A6', '#F59E0B', '#3B82F6', '#8B5CF6',
];

function getAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = seed.charCodeAt(i) + hash * 31;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

export function RoomCard({ room }: RoomCardProps) {
  const colors = useColors();
  const router = useRouter();
  const avatarColor = getAvatarColor(room.hostId);

  const handlePress = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push(`/room/${room.id}` as const);
  };

  const elapsed = getElapsed(room.startedAt);

  return (
    <Pressable
      onPress={handlePress}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          opacity: pressed ? 0.88 : 1,
          transform: [{ scale: pressed ? 0.97 : 1 }],
        },
      ]}
    >
      {/* Thumbnail */}
      <View
        style={[
          styles.thumbnail,
          { backgroundColor: room.thumbnailColor + '33' },
        ]}
      >
        <View
          style={[styles.thumbnailInner, { backgroundColor: room.thumbnailColor + '66' }]}
        />
        {/* Live overlay */}
        <View style={styles.liveOverlay}>
          <LiveBadge viewerCount={room.viewerCount} size="sm" />
        </View>
        <View style={styles.timeOverlay}>
          <Text style={[styles.elapsed, { color: colors.textMuted }]}>{elapsed}</Text>
        </View>
      </View>

      {/* Info */}
      <View style={styles.info}>
        <View style={[styles.avatar, { backgroundColor: avatarColor }]}>
          <Text style={styles.avatarText}>
            {room.hostName.charAt(0).toUpperCase()}
          </Text>
        </View>
        <View style={styles.meta}>
          <Text
            style={[styles.title, { color: colors.text }]}
            numberOfLines={2}
          >
            {room.title}
          </Text>
          <Text style={[styles.host, { color: colors.textMuted }]}>
            {room.hostName}
          </Text>
          {room.tags.length > 0 && (
            <Text
              style={[styles.tags, { color: colors.primary }]}
              numberOfLines={1}
            >
              {room.tags.map((t) => `#${t}`).join(' ')}
            </Text>
          )}
        </View>
      </View>
    </Pressable>
  );
}

function getElapsed(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
    flex: 1,
  },
  thumbnail: {
    height: 110,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbnailInner: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  liveOverlay: {
    position: 'absolute',
    top: 8,
    left: 8,
  },
  timeOverlay: {
    position: 'absolute',
    bottom: 6,
    right: 8,
  },
  elapsed: {
    fontSize: 10,
    fontWeight: '500',
  },
  info: {
    flexDirection: 'row',
    padding: 10,
    gap: 8,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  meta: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 17,
  },
  host: {
    fontSize: 11,
    fontWeight: '500',
  },
  tags: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
  },
});
