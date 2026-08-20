import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Feather from '@expo/vector-icons/Feather';
import * as Haptics from 'expo-haptics';

interface StarRatingProps {
  value: number;          // current rating (0 = unset)
  onChange?: (v: number) => void;
  size?: number;
  readonly?: boolean;
}

export function StarRating({ value, onChange, size = 20, readonly = false }: StarRatingProps) {
  const handlePress = (star: number) => {
    if (readonly || !onChange) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onChange(star === value ? 0 : star);
  };

  return (
    <View style={styles.row}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Pressable
          key={star}
          onPress={() => handlePress(star)}
          style={({ pressed }) => ({ opacity: pressed && !readonly ? 0.7 : 1 })}
          hitSlop={6}
        >
          <Feather
            name={star <= value ? 'star' : 'star'}
            size={size}
            color={star <= value ? '#F59E0B' : '#2D3F55'}
          />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 4 },
});
