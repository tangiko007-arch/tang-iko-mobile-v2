import React, { useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { CategoryChip } from '@/components/CategoryChip';
import { RoomCard } from '@/components/RoomCard';
import { CATEGORIES, Category, Room } from '@/types';
import { MOCK_ROOMS } from '@/data/mockRooms';

export default function DiscoverScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [selectedCategory, setSelectedCategory] = useState<Category>('all');

  const filtered: Room[] =
    selectedCategory === 'all'
      ? MOCK_ROOMS
      : MOCK_ROOMS.filter((r) => r.category === selectedCategory);

  const topPad =
    Platform.OS === 'web' ? 67 : insets.top;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <View style={[styles.header, { paddingTop: topPad + 12 }]}>
        <View style={styles.logoRow}>
          <View style={[styles.logoMark, { backgroundColor: colors.primary }]}>
            <Text style={styles.logoChar}>T</Text>
          </View>
          <Text style={[styles.logoText, { color: colors.text }]}>
            tang<Text style={{ color: colors.accent }}>ikô</Text>
          </Text>
        </View>
        <Pressable
          style={({ pressed }) => [
            styles.iconBtn,
            { backgroundColor: colors.surface, opacity: pressed ? 0.7 : 1 },
          ]}
        >
          <Feather name="search" size={18} color={colors.text} />
        </Pressable>
      </View>

      {/* Section title */}
      <View style={styles.sectionHeader}>
        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          Live Now
        </Text>
        <View style={[styles.liveCount, { backgroundColor: colors.primary + '22' }]}>
          <View style={[styles.liveDot, { backgroundColor: colors.primary }]} />
          <Text style={[styles.liveCountText, { color: colors.primary }]}>
            {filtered.length} streams
          </Text>
        </View>
      </View>

      {/* Category filter */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.categories}
      >
        {CATEGORIES.map((cat) => (
          <CategoryChip
            key={cat.id}
            category={cat}
            selected={selectedCategory === cat.id}
            onPress={() => setSelectedCategory(cat.id)}
          />
        ))}
      </ScrollView>

      {/* Room grid */}
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        numColumns={2}
        scrollEnabled={!!filtered.length}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.grid,
          { paddingBottom: insets.bottom + (Platform.OS === 'web' ? 34 : 90) },
        ]}
        columnWrapperStyle={styles.row}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        renderItem={({ item }) => <RoomCard room={item} />}
        ListEmptyComponent={() => (
          <View style={styles.empty}>
            <Feather name="radio" size={36} color={colors.textMuted} />
            <Text style={[styles.emptyText, { color: colors.textMuted }]}>
              No live streams in this category
            </Text>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 14,
  },
  logoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  logoMark: {
    width: 30,
    height: 30,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoChar: { color: '#FFFFFF', fontSize: 15, fontWeight: '900' },
  logoText: { fontSize: 22, fontWeight: '800', letterSpacing: -0.5 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 20, fontWeight: '800' },
  liveCount: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  liveCountText: { fontSize: 11, fontWeight: '700' },
  categories: {
    paddingHorizontal: 16,
    gap: 8,
    paddingBottom: 14,
    flexDirection: 'row',
  },
  grid: { paddingHorizontal: 16 },
  row: { gap: 12 },
  empty: {
    alignItems: 'center',
    paddingTop: 60,
    gap: 12,
  },
  emptyText: { fontSize: 14, fontWeight: '500', textAlign: 'center' },
});
