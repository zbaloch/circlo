import { cssInterop } from 'nativewind';
import { RTCView } from 'react-native-webrtc';

import type { Stream } from '@/lib/rtc-types';

cssInterop(RTCView, { className: 'style' });

/**
 * A call's picture on phones (react-native-webrtc's view). `onTop`: my small picture over theirs (Android draws video
 * surfaces in layers). The sound of a call plays by itself on phones.
 */
export function CallVideo({ stream, mirror = false, onTop = false, className }: { stream: Stream; mirror?: boolean; onTop?: boolean; className?: string }) {
  const url = (stream as unknown as { toURL(): string }).toURL();
  return <RTCView streamURL={url} mirror={mirror} objectFit="cover" zOrder={onTop ? 1 : 0} className={className} />;
}

/** Phones play a call's sound by themselves. */
export function CallSound(_props: { stream: Stream | null }) {
  return null;
}
