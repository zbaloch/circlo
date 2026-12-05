import { useEffect, useState } from 'react';
import { Animated, View } from 'react-native';

/** A thin bar that grows to `fraction` (0..1), animated (its width is the animation's style). */
export function ProgressBar({ fraction }: { fraction: number }) {
  const [width] = useState(() => new Animated.Value(0));
  useEffect(() => {
    Animated.timing(width, { toValue: Math.max(0, Math.min(1, fraction)), duration: 250, useNativeDriver: false }).start();
  }, [fraction, width]);
  return (
    <View className="h-1 overflow-hidden rounded-full bg-border dark:bg-border-dark">
      <Animated.View style={{ width: width.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }}>
        <View className="h-1 w-full bg-primary dark:bg-primary-dark" />
      </Animated.View>
    </View>
  );
}
