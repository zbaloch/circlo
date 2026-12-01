import { useEffect, useRef } from 'react';

import type { Stream } from '@/lib/rtc-types';

/** A call's picture in the web app: a <video> element. Silent: the sound plays through CallSound. */
export function CallVideo({ stream, mirror = false, className }: { stream: Stream; mirror?: boolean; onTop?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream as unknown as MediaStream;
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted className={`object-cover ${mirror ? '-scale-x-100' : ''} ${className ?? ''}`} />;
}

/** Their sound in the web app (browsers don't play a call by themselves). */
export function CallSound({ stream }: { stream: Stream | null }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = (stream as unknown as MediaStream | null) ?? null;
  }, [stream]);
  return <audio ref={ref} autoPlay className="hidden" />;
}
