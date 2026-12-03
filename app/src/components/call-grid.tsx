import { View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { CallSound, CallVideo } from '@/components/call-video';
import { Text } from '@/components/ui/text';
import type { CallMember } from '@/lib/calls';

/**
 * How big each of `n` people's tiles is on a group call's screen (owner 2026-12-02: up to six on a call, so up to five
 * others): one fills the screen, two share it top and bottom, three or four make a 2×2 grid, five a 2×3. Pure.
 */
export function tileClass(n: number): string {
  if (n <= 1) return 'h-full w-full';
  if (n === 2) return 'h-1/2 w-full';
  if (n <= 4) return 'h-1/2 w-1/2';
  return 'h-1/3 w-1/2';
}

/** Whether their camera's picture is showing. */
export function showsPicture(m: CallMember): boolean {
  return !!(m.camera && m.stream && m.stream.getVideoTracks().length > 0);
}

/** The others on a group call: each one's picture, or their photo and name; "Connecting…" until their sound flows. */
export function CallGrid({ people }: { people: CallMember[] }) {
  const tile = tileClass(people.length);
  return (
    <View testID="call-grid" className="pointer-events-none absolute inset-0 flex-row flex-wrap">
      {people.map((m) => (
        <View key={m.userId} testID="call-tile" className={`${tile} items-center justify-center border border-black bg-white/10`}>
          <CallSound stream={m.stream} />
          {showsPicture(m) && m.stream ? (
            <>
              <CallVideo stream={m.stream} className="absolute inset-0" />
              <View className="absolute bottom-2 left-2 rounded-full bg-black/50 px-2 py-0.5">
                <Text numberOfLines={1} className="text-sm font-semibold text-white">
                  {m.name}
                </Text>
              </View>
            </>
          ) : (
            <View className="items-center gap-2 px-2">
              <Avatar size={people.length > 2 ? 'lg' : 'xl'} id={m.userId} name={m.name} uri={m.avatarUrl} />
              <Text numberOfLines={1} className="text-base font-semibold text-white">
                {m.name}
              </Text>
              {!m.connected ? <Text className="text-sm text-white/70">Connecting…</Text> : null}
            </View>
          )}
        </View>
      ))}
    </View>
  );
}
