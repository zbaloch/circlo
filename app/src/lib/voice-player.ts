import { createAudioPlayer, setAudioModeAsync, type AudioPlayer, type AudioStatus } from 'expo-audio';
import { useSyncExternalStore } from 'react';

import { claimAudio, releaseAudio } from './audio-focus';

/**
 * Voice messages in chats (PLAN.md "Voice messages"): one player for them all, so starting one stops another, and
 * starting one pauses the podcast (and the podcast pauses it: lib/audio-focus). Played from the message's signed link,
 * out loud (the earpiece comes later), only while the chat is open.
 */
export type VoiceState = {
  /** The message loaded in the player, if any. */
  messageId: string | null;
  playing: boolean;
  /** Seconds. */
  position: number;
  /** Seconds (the message's length until the file says). */
  duration: number;
  rate: number;
};

export const VOICE_RATES = [1, 1.5, 2] as const;
const FOCUS = 'voice';

let player: AudioPlayer | null = null;
let state: VoiceState = { messageId: null, playing: false, position: 0, duration: 0, rate: 1 };
let pendingSeek: number | null = null;
const listeners = new Set<() => void>();

function emit(patch: Partial<VoiceState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getVoiceState(): VoiceState {
  return state;
}

/** The voice player's state, kept current while it plays. */
export function useVoicePlayer(): VoiceState {
  return useSyncExternalStore(subscribe, getVoiceState, getVoiceState);
}

function onStatus(status: AudioStatus) {
  if (!state.messageId) return;
  if (status.isLoaded && pendingSeek != null) {
    const at = pendingSeek;
    pendingSeek = null;
    void player?.seekTo(at);
  }
  if (status.didJustFinish) {
    // Back to the start, ready to play again.
    player?.pause();
    void player?.seekTo(0);
    emit({ playing: false, position: 0 });
    releaseAudio(FOCUS);
    return;
  }
  emit({
    playing: status.playing,
    position: pendingSeek ?? status.currentTime,
    duration: status.duration > 0 ? status.duration : state.duration,
  });
}

function ensurePlayer(): AudioPlayer {
  if (!player) {
    player = createAudioPlayer(null, { updateInterval: 100 });
    player.addListener('playbackStatusUpdate', onStatus);
  }
  return player;
}

/** Plays a voice message from `from` seconds (or where it was, if it's the one loaded). */
export async function playVoice(messageId: string, url: string, durationMs: number, from?: number): Promise<void> {
  claimAudio(FOCUS, pauseVoice);
  const p = ensurePlayer();
  if (state.messageId === messageId) {
    if (from != null) seekVoice(from);
    p.play();
    emit({ playing: true });
    return;
  }
  // Out loud, also with the phone on silent; nothing recording.
  await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false, shouldPlayInBackground: false, interruptionMode: 'doNotMix' }).catch(
    () => undefined,
  );
  pendingSeek = from && from > 0 ? from : null;
  emit({ messageId, playing: true, position: from ?? 0, duration: durationMs / 1000 });
  p.replace({ uri: url });
  p.setPlaybackRate(state.rate);
  p.play();
}

export function pauseVoice(): void {
  player?.pause();
  if (state.playing) emit({ playing: false });
}

/** Plays or pauses a voice message. */
export function toggleVoice(messageId: string, url: string, durationMs: number): void {
  if (state.messageId === messageId && state.playing) pauseVoice();
  else void playVoice(messageId, url, durationMs);
}

/** Moves within the loaded message. */
export function seekVoice(seconds: number): void {
  if (!player || !state.messageId) return;
  const at = Math.max(0, Math.min(seconds, state.duration > 0 ? state.duration : seconds));
  emit({ position: at });
  void player.seekTo(at);
}

/** 1× → 1.5× → 2× → 1×. Pure. */
export function nextVoiceRate(rate: number): number {
  const i = VOICE_RATES.findIndex((r) => r === rate);
  return VOICE_RATES[(i + 1) % VOICE_RATES.length];
}

/** The speed for every voice message from now on (this device, this session). */
export function setVoiceRate(rate: number): void {
  player?.setPlaybackRate(rate);
  emit({ rate });
}

/** Stops and unloads (leaving a chat, sign-out). */
export function stopVoice(): void {
  if (player) {
    player.pause();
    player.remove();
    player = null;
  }
  pendingSeek = null;
  releaseAudio(FOCUS);
  emit({ messageId: null, playing: false, position: 0, duration: 0 });
}
