import React from 'react';
import { type StyleProp, type ViewStyle } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

export function AppGestureRoot({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <GestureHandlerRootView style={style}>{children}</GestureHandlerRootView>;
}