import { useEffect, useMemo } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CallVideo } from '@/components/call-video';
import { pipCorners, pipSnap } from '@/lib/pip';
import type { Stream } from '@/lib/rtc-types';

const SIZE = { width: 112, height: 160 };
/** The top bar (back, their name) and the call's buttons, which the picture stays clear of. */
const TOP_BAR = 56;
const BUTTONS = 190;
const SPRING = { damping: 20, stiffness: 220, mass: 0.6 };

/**
 * My own camera, small, over the call (owner 2026-12-02: "users cant move the tiny window of their own out of the
 * way"). Drag it anywhere; let go and it settles in the nearest corner (a flick throws it across). It starts top right
 * and stays clear of the buttons while they show, sliding lower when they hide.
 */
export function SelfView({ stream, mirror, buttons }: { stream: Stream; mirror: boolean; buttons: boolean }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const corners = useMemo(
    () => pipCorners({ width, height }, SIZE, { top: insets.top + TOP_BAR, bottom: insets.bottom + (buttons ? BUTTONS : 16) }),
    [width, height, insets.top, insets.bottom, buttons],
  );
  const corner = useSharedValue(1);
  const x = useSharedValue(corners[1].x);
  const y = useSharedValue(corners[1].y);
  const from = useSharedValue({ x: 0, y: 0 });

  // The screen turned or the buttons came and went: the same corner, in its new place.
  useEffect(() => {
    const c = corners[corner.get()];
    x.set(withSpring(c.x, SPRING));
    y.set(withSpring(c.y, SPRING));
  }, [corners, corner, x, y]);

  const drag = Gesture.Pan()
    .onBegin(() => {
      from.set({ x: x.get(), y: y.get() });
    })
    .onUpdate((e) => {
      x.set(from.get().x + e.translationX);
      y.set(from.get().y + e.translationY);
    })
    .onEnd((e) => {
      const i = pipSnap({ x: x.get(), y: y.get() }, { x: e.velocityX, y: e.velocityY }, corners);
      corner.set(i);
      x.set(withSpring(corners[i].x, { ...SPRING, velocity: e.velocityX }));
      y.set(withSpring(corners[i].y, { ...SPRING, velocity: e.velocityY }));
    });

  const place = useAnimatedStyle(() => ({
    position: 'absolute',
    left: 0,
    top: 0,
    width: SIZE.width,
    height: SIZE.height,
    transform: [{ translateX: x.get() }, { translateY: y.get() }],
  }));

  return (
    <GestureDetector gesture={drag}>
      <Animated.View style={place} accessible accessibilityLabel="Your camera. Drag it to move it out of the way.">
        <View className="h-full w-full overflow-hidden rounded-2xl border border-white/30 bg-black">
          <CallVideo stream={stream} mirror={mirror} onTop className="h-full w-full" />
        </View>
      </Animated.View>
    </GestureDetector>
  );
}
