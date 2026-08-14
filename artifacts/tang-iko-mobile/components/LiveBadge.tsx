import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useColors } from '@/hooks/useColors';

interface LiveBadgeProps {
  viewerCount?: number;
  size?: 'sm' | 'md';
}

export function LiveBadge({ viewerCount, size = 'md' }: LiveBadgeProps) {
  const colors = useColors();
  const isSmall = size === 'sm';

  return (
    <View style={styles.row}>
      <View
        style={[
          styles.badge,
          isSmall && styles.badgeSm,
          { backgroundColor: '#E63946' },
        ]}
      >
        <Text style={[styles.liveText, isSmall && styles.liveTextSm]}>LIVE</Text>
      </View>
      {viewerCount !== undefined && (
        <View style={[styles.viewerPill, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
          <View style={[styles.dot, { backgroundColor: '#E63946' }]} />
          <Text style={[styles.viewerText, { color: colors.text }, isSmall && styles.viewerTextSm]}>
            {formatViewers(viewerCount)}
          </Text>
        </View>
      )}
    </View>
  );
}

function formatViewers(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return n.toString();
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  badge: {
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeSm: {
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
  },
  liveText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  liveTextSm: {
    fontSize: 9,
  },
  viewerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: 3,
  },
  viewerText: {
    fontSize: 11,
    fontWeight: '600',
  },
  viewerTextSm: {
    fontSize: 9,
  },
});
