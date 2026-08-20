import React from 'react';
import { type StyleProp, type ViewStyle, View } from 'react-native';

// react-native-gesture-handler is not needed for the browser app shell.
export function AppGestureRoot({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={style}>{children}</View>;
}