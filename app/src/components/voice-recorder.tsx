import { AudioQuality, IOSOutputFormat, setAudioModeAsync, useAudioRecorder, useAudioRecorderState, type RecordingOptions } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/ui/icon';
import { Spinner } from '@/components/ui/spinner';
import { Text } from '@/components/ui/text';
import { claimAudio, releaseAudio } from '@/lib/audio-focus';
import { discardRecording } from '@/lib/media';
import { clock } from '@/lib/podcast-player';
import { showToast } from '@/lib/toast';
import { usePalette } from '@/theme/use-palette';

/** Up to 5 minutes; anything under a second isn't sent (PLAN.md "Voice messages"). */
export const MAX_VOICE_MS = 5 * 60 * 1000;
export const MIN_VOICE_MS = 1000;

/** AAC in MP4, mono, about 48 kbit/s (5 minutes ≈ 1.8 MB): what every Circlo app records and plays. */
const VOICE_OPTIONS: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 44100,
  numberOfChannels: 1,
  bitRate: 48000,
  isMeteringEnabled: true,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM },
  web: { mimeType: 'audio/mp4', bitsPerSecond: 48000 },
};

const BARS = 28;
/** The meter's bar heights, quietest to loudest. */
const HEIGHTS = ['h-1', 'h-1.5', 'h-2', 'h-3', 'h-4', 'h-5', 'h-6'];
const FOCUS = 'recording';

/** A level in dBFS (about -60 quiet to 0 loud) as one of the meter's heights. Pure. */
export function meterHeight(db: number | undefined): string {
  const level = db == null ? 0 : Math.max(0, Math.min(1, (db + 60) / 60));
  return HEIGHTS[Math.round(level * (HEIGHTS.length - 1))];
}

/**
 * The chat composer while recording a voice message (tap the microphone to start): a red dot and the time, a live
 * level meter, a bin to throw it away, and send to stop and send. It starts recording when it appears, and stops by
 * itself at 5 minutes, waiting for send or the bin. Starting it pauses the podcast and any voice message playing.
 */
export function VoiceRecorderBar({ onSend, onCancel }: { onSend: (recording: { uri: string; durationMs: number }) => void; onCancel: () => void }) {
  const palette = usePalette();
  const recorder = useAudioRecorder(VOICE_OPTIONS);
  const status = useAudioRecorderState(recorder, 100);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState(false);
  const done = useRef(false);
  const elapsed = useRef(0);

  // The meter: the latest levels, newest on the right (updated as the recorder reports, during render).
  const [levels, setLevels] = useState<string[]>(() => Array<string>(BARS).fill(HEIGHTS[0]));
  const [tick, setTick] = useState(0);
  if (status.isRecording && status.durationMillis !== tick) {
    setTick(status.durationMillis);
    setLevels([...levels.slice(1), meterHeight(status.metering)]);
  }

  useEffect(() => {
    let cancelled = false;
    claimAudio(FOCUS, () => {});
    (async () => {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      if (!cancelled) recorder.record();
    })().catch(() => {
      if (cancelled) return;
      showToast('Couldn’t start recording. Try again.');
      onCancel();
    });
    return () => {
      cancelled = true;
      // Leaving without sending throws the recording away.
      if (!done.current) {
        try {
          if (recorder.isRecording) void recorder.stop().catch(() => undefined);
        } catch {
          // Already released.
        }
      }
      // Playing goes back to the loudspeaker.
      void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      releaseAudio(FOCUS);
    };
    // Once, when the bar appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // At 5 minutes it stops by itself and waits for send or the bin.
  useEffect(() => {
    if (status.durationMillis > 0) elapsed.current = status.durationMillis;
    if (!full && status.isRecording && status.durationMillis >= MAX_VOICE_MS) {
      recorder.stop().then(
        () => setFull(true),
        () => setFull(true),
      );
    }
  }, [status.durationMillis, status.isRecording, full, recorder]);

  const stop = async (): Promise<string | null> => {
    done.current = true;
    if (recorder.isRecording) await recorder.stop();
    return recorder.uri ?? status.url ?? null;
  };

  const bin = async () => {
    setBusy(true);
    const uri = await stop().catch(() => null);
    discardRecording(uri);
    onCancel();
  };

  const send = async () => {
    setBusy(true);
    const durationMs = Math.min(elapsed.current, MAX_VOICE_MS);
    const uri = await stop().catch(() => null);
    if (!uri || durationMs < MIN_VOICE_MS) {
      discardRecording(uri);
      showToast('Too short to send. Tap the microphone and talk for at least a second.');
      onCancel();
      return;
    }
    onSend({ uri, durationMs });
  };

  return (
    <View testID="voice-recorder" className="flex-row items-center gap-3 border-t border-border px-3 py-2 dark:border-border-dark">
      <Pressable accessibilityRole="button" accessibilityLabel="Delete recording" disabled={busy} onPress={bin} className="h-10 w-10 items-center justify-center active:opacity-60">
        <Icon name="trash-outline" size={22} color={palette.danger} />
      </Pressable>
      <View className="h-2.5 w-2.5 rounded-full bg-danger dark:bg-danger-dark" />
      <Text accessibilityLabel={`Recording, ${clock(status.durationMillis / 1000)}`} className="w-12 text-base tabular-nums text-ink dark:text-ink-dark">
        {clock(status.durationMillis / 1000)}
      </Text>
      <View accessible={false} className="h-6 flex-1 flex-row items-center justify-end gap-[3px] overflow-hidden">
        {full ? (
          <Text className="text-sm text-muted dark:text-muted-dark">5 minutes is the limit</Text>
        ) : (
          levels.map((h, i) => <View key={i} className={`w-[3px] rounded-full bg-primary dark:bg-primary-dark ${h}`} />)
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Send voice message"
        disabled={busy}
        onPress={send}
        className={`h-10 w-10 items-center justify-center rounded-full bg-primary dark:bg-primary-dark ${busy ? 'opacity-50' : ''}`}>
        {busy ? <Spinner tone="onPrimary" /> : <Icon name="arrow-up" size={20} color={palette.onPrimary} />}
      </Pressable>
    </View>
  );
}
