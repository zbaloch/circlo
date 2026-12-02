import { router } from 'expo-router';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { api } from '@/api/client';
import type { components } from '@/api/schema';

import { claimAudio, releaseAudio } from './audio-focus';
import { callAudio } from './call-audio';
import { onLiveChange } from './live';
import { allowedAlready, ensureCamera, ensureMicrophone } from './microphone';
import { getMedia, newPeer, newStream } from './rtc';
import type { CandidateInit, Facing, IceServer, Peer, SessionInit, Sender, Stream, Track } from './rtc-types';
import { type SystemCallEnd, systemCalls } from './system-calls';

/**
 * Calls (PLAN.md "Calls", owner 2026-12-01): one-to-one voice and video, peer-to-peer WebRTC. The Circlo server only
 * introduces the two phones (signals over the API, woken by the live long-poll) and hands out short-lived TURN
 * credentials for coturn, which relays only when the two can't reach each other directly. One call at a time.
 *
 * Every device of the person being called rings; the call goes on on the device that answers (the others stop ringing).
 * Only the device that started or answered a call takes part in it (`mine`).
 *
 * On phones with the native module, every call is also a call to the phone (lib/system-calls, owner 2026-12-02): it
 * rings on the phone's own screen (with Circlo closed too, from the server's call push), keeps going in the background,
 * and the phone's buttons answer, decline, mute and hang up. `onPhone` says the phone knows this call.
 */
type ServerCall = components['schemas']['Call'];
type CallAnswer = components['schemas']['CallResponse'];

export type CallPerson = { userId: string; name: string; avatarUrl?: string | null };
export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected' | 'ended';
/** Why a call ended, for the last line on the call screen. */
export type CallEnd = 'ended' | 'declined' | 'unanswered' | 'failed' | 'busy';

export type CallState = {
  phase: CallPhase;
  callId: string | null;
  chatId: string | null;
  person: CallPerson | null;
  /** Started as a video call. */
  video: boolean;
  muted: boolean;
  speaker: boolean;
  /** My camera is on (sending video). */
  cameraOn: boolean;
  facing: Facing;
  /** Their camera is on. */
  remoteCamera: boolean;
  /** When the two connected (ms), for the timer. */
  connectedAt: number | null;
  ended: CallEnd | null;
  /** My camera's picture (video only), and what they send. */
  localVideo: Stream | null;
  remote: Stream | null;
  /** The phone's own call screen has this call (it rings there, not over the app). */
  onPhone: boolean;
};

const IDLE: CallState = {
  phase: 'idle',
  callId: null,
  chatId: null,
  person: null,
  video: false,
  muted: false,
  speaker: false,
  cameraOn: false,
  facing: 'user',
  remoteCamera: false,
  connectedAt: null,
  ended: null,
  localVideo: null,
  remote: null,
  onPhone: false,
};

let state: CallState = IDLE;
const listeners = new Set<() => void>();

function emit(patch: Partial<CallState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getCall(): CallState {
  return state;
}

/** The call, kept current. */
export function useCall(): CallState {
  return useSyncExternalStore(subscribe, getCall, getCall);
}

/** Whether a call is going on (or being set up) on this device. */
export function inCall(s: CallState = state): boolean {
  return s.phase === 'outgoing' || s.phase === 'connecting' || s.phase === 'connected';
}

// ---------- the call on this device ----------

let peer: Peer | null = null;
let audioTrack: Track | null = null;
let videoTrack: Track | null = null;
let videoSender: Sender | null = null;
/** Started or answered here. */
let mine = false;
/** The last signal read from the other side. */
let seq = 0;
/** Their network candidates that came before their description. */
let early: CandidateInit[] = [];
let offer: SessionInit | null = null;
let poll: ReturnType<typeof setInterval> | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let dropTimer: ReturnType<typeof setTimeout> | null = null;
let ringTimer: ReturnType<typeof setTimeout> | null = null;
/** Incoming calls declined or missed here: they don't ring again. */
const dismissed = new Set<string>();
const FOCUS = 'call';

// An account gone inactive shows as "Someone".
const personOf = (c: ServerCall): CallPerson => ({ userId: c.person?.userId ?? '', name: c.person?.name ?? 'Someone', avatarUrl: c.person?.avatarUrl });

async function send(type: 'offer' | 'answer' | 'candidate' | 'camera' | 'bye', data: string): Promise<void> {
  const callId = state.callId;
  if (!callId) return;
  await api.POST('/v1/calls/{callId}/signals', { params: { path: { callId } }, body: { type, data } }).catch(() => undefined);
}

/** My microphone (and camera), and the connection with their two lines: sound, and pictures (empty until a camera is on). */
async function setUp(iceServers: IceServer[], camera: boolean, offering: boolean): Promise<void> {
  const media = await getMedia(true, camera ? state.facing : null);
  audioTrack = media.getAudioTracks()[0] ?? null;
  videoTrack = media.getVideoTracks()[0] ?? null;
  peer = newPeer(iceServers);
  peer.addEventListener('icecandidate', (e) => {
    if (e.candidate?.candidate) void send('candidate', JSON.stringify(e.candidate));
  });
  peer.addEventListener('track', (e) => {
    const remote = e.streams?.[0] ?? state.remote ?? newStream();
    if (e.track && !remote.getTracks().some((t) => t.id === e.track!.id)) remote.addTrack(e.track);
    emit({ remote });
  });
  peer.addEventListener('connectionstatechange', () => onConnection(peer?.connectionState ?? 'closed'));
  if (offering) {
    peer.addTransceiver(audioTrack ?? 'audio', { direction: 'sendrecv' });
    videoSender = peer.addTransceiver(videoTrack ?? 'video', { direction: 'sendrecv' }).sender;
  }
  emit({ cameraOn: !!videoTrack, localVideo: videoTrack ? streamOf(videoTrack) : null, speaker: !!videoTrack });
}

/** Loudspeaker or earpiece: the phone routes a call it knows; otherwise Circlo does. */
function route(speaker: boolean) {
  if (state.onPhone) systemCalls.speaker(speaker);
  else callAudio.speaker(speaker);
}

/** Why a call ended, in the phone's words. */
function phoneReason(reason: CallEnd): SystemCallEnd {
  return reason === 'unanswered' ? 'unanswered' : reason === 'failed' ? 'failed' : 'remoteEnded';
}

function streamOf(track: Track): Stream {
  const s = newStream();
  s.addTrack(track);
  return s;
}

/** Callee: their offer arrived; my lines join theirs and the answer goes back. */
async function answerOffer(o: SessionInit): Promise<void> {
  if (!peer) return;
  await peer.setRemoteDescription(o);
  for (const t of peer.getTransceivers()) {
    const kind = t.receiver.track?.kind;
    t.direction = 'sendrecv';
    if (kind === 'audio') {
      await t.sender.replaceTrack(audioTrack);
    } else if (kind === 'video') {
      videoSender = t.sender;
      await t.sender.replaceTrack(videoTrack);
    }
  }
  const answer = await peer.createAnswer();
  await peer.setLocalDescription(answer);
  await send('answer', JSON.stringify(answer));
  await flushEarly();
  void send('camera', state.cameraOn ? 'on' : 'off');
}

async function flushEarly() {
  const waiting = early;
  early = [];
  for (const c of waiting) await peer?.addIceCandidate(c).catch(() => undefined);
}

/** Reads what the other side sent since last time. */
async function pull(): Promise<void> {
  const callId = state.callId;
  if (!callId || !mine) return;
  const res = await api.GET('/v1/calls/{callId}/signals', { params: { path: { callId }, query: { after: seq } } }).catch(() => null);
  if (!res?.data || state.callId !== callId) return;
  for (const s of res.data.signals) {
    seq = Math.max(seq, s.seq);
    try {
      if (s.type === 'offer') {
        offer = JSON.parse(s.data) as SessionInit;
        if (state.phase === 'connecting') await answerOffer(offer);
      } else if (s.type === 'answer') {
        await peer?.setRemoteDescription(JSON.parse(s.data) as SessionInit);
        await flushEarly();
        void send('camera', state.cameraOn ? 'on' : 'off');
      } else if (s.type === 'candidate') {
        const c = JSON.parse(s.data) as CandidateInit;
        if (peer?.remoteDescription) await peer.addIceCandidate(c).catch(() => undefined);
        else early.push(c);
      } else if (s.type === 'camera') {
        emit({ remoteCamera: s.data === 'on' });
      } else if (s.type === 'bye') {
        finish(s.data === 'declined' ? 'declined' : s.data === 'busy' ? 'busy' : 'ended', false);
        return;
      }
    } catch {
      // A garbled signal is skipped; the call goes on or times out.
    }
  }
}

function onConnection(c: string) {
  if (!inCall()) return;
  if (c === 'connected') {
    if (dropTimer) clearTimeout(dropTimer);
    dropTimer = null;
    if (state.phase !== 'connected') {
      callAudio.connected();
      if (state.callId && state.onPhone) systemCalls.connected(state.callId);
      emit({ phase: 'connected', connectedAt: state.connectedAt ?? Date.now() });
      startHeartbeat();
    }
  } else if (c === 'failed') {
    finish('failed', true);
  } else if (c === 'disconnected' && !dropTimer) {
    // A moment without a network (a lift, a tunnel) is waited out; 15 s isn't.
    dropTimer = setTimeout(() => {
      dropTimer = null;
      if (peer?.connectionState !== 'connected') finish('failed', true);
    }, 15_000);
  }
}

function startHeartbeat() {
  if (heartbeat) clearInterval(heartbeat);
  const callId = state.callId;
  heartbeat = setInterval(() => {
    if (!callId) return;
    api.POST('/v1/calls/{callId}/alive', { params: { path: { callId } } }).then(
      (r) => {
        if (r.response.status === 404 && state.callId === callId) finish('ended', false);
      },
      () => undefined,
    );
  }, 10_000);
}

/** While a call of mine is being set up, look every second (the live long-poll usually wakes it sooner). */
function startPolling() {
  stopPolling();
  poll = setInterval(() => void refresh(), 1_000);
}

function stopPolling() {
  if (poll) clearInterval(poll);
  poll = null;
}

/**
 * The call is over here: everything let go; the last line stays a moment, then the screen goes. `byPhone`: ended on the
 * phone's own screen, which needn't be told.
 */
function finish(reason: CallEnd, tellThem: boolean, byPhone = false) {
  const callId = state.callId;
  if (callId && state.onPhone && !byPhone) {
    if (tellThem && mine) systemCalls.hangUp(callId);
    else systemCalls.ended(callId, phoneReason(reason));
  }
  if (tellThem && callId && mine) {
    void send('bye', reason === 'failed' ? 'failed' : 'ended');
    void api.POST('/v1/calls/{callId}/end', { params: { path: { callId } } }).catch(() => undefined);
  }
  stopPolling();
  if (heartbeat) clearInterval(heartbeat);
  if (dropTimer) clearTimeout(dropTimer);
  if (ringTimer) clearTimeout(ringTimer);
  heartbeat = dropTimer = ringTimer = null;
  peer?.close();
  peer = null;
  audioTrack?.stop();
  videoTrack?.stop();
  audioTrack = videoTrack = null;
  videoSender = null;
  offer = null;
  early = [];
  seq = 0;
  const wasMine = mine;
  const onPhone = state.onPhone;
  mine = false;
  callAudio.stopRinging();
  if (wasMine) callAudio.end(onPhone);
  releaseAudio(FOCUS);
  if (callId) dismissed.add(callId);
  if (!wasMine) {
    emit(IDLE);
    return;
  }
  emit({ phase: 'ended', ended: reason, localVideo: null, remote: null, cameraOn: false, onPhone: false });
  setTimeout(() => {
    if (state.phase === 'ended' && state.callId === callId) emit(IDLE);
  }, 2_500);
}

// ---------- what the screens call ----------

/** Why a call couldn't start, in a line for an alert (null: it started). */
export type StartProblem = string | null;

/** Calls someone (a 1:1 chat). Asks for the microphone (and camera) on Circlo's page first. */
export async function startCall(chatId: string, person: CallPerson, video: boolean): Promise<StartProblem> {
  if (inCall() || state.phase === 'incoming') return 'You’re already on a call.';
  const mic = await ensureMicrophone();
  if (mic !== 'granted') return mic === 'blocked' ? 'Turn on the microphone for Circlo in Settings to make calls.' : null;
  const camera = video ? (await ensureCamera()) === 'granted' : false;
  const res = await api.POST('/v1/calls', { body: { chatId, video } });
  if (!res.data) {
    const code = (res.error as { error?: string } | undefined)?.error;
    if (code === 'busy') return `${person.name} is on another call.`;
    if (code === 'in_call') return 'You’re already on a call.';
    if (code === 'calls_off') return 'Calls aren’t available yet.';
    return `Couldn’t call ${person.name}. Try again.`;
  }
  const started: CallAnswer = res.data;
  mine = true;
  seq = 0;
  claimAudio(FOCUS, () => {});
  const callId = started.call.callId;
  emit({ ...IDLE, phase: 'outgoing', callId, chatId, person, video });
  router.push('/call');
  if (systemCalls.available) {
    await systemCalls.outgoing(callId, { userId: person.userId, name: person.name }, video);
    if (state.callId === callId) emit({ onPhone: systemCalls.has(callId) });
  }
  callAudio.begin(video, true, state.onPhone);
  if (state.onPhone) systemCalls.speaker(video);
  try {
    await setUp(started.iceServers, camera, true);
    if (!peer) return null;
    const o = await peer.createOffer();
    await peer.setLocalDescription(o);
    await send('offer', JSON.stringify(o));
  } catch {
    finish('failed', true);
    return 'Couldn’t start the call. Check the microphone and try again.';
  }
  startPolling();
  return null;
}

/**
 * Answers the call ringing here (with the camera, for a video call, unless `camera` is false). `fromPhone`: answered on
 * the phone's own screen (perhaps locked), where Circlo's permission pages can't show: only what's already allowed.
 */
export async function answerCall(camera = true, fromPhone = false): Promise<StartProblem> {
  const callId = state.callId;
  if (state.phase !== 'incoming' || !callId) return null;
  callAudio.stopRinging();
  if (ringTimer) clearTimeout(ringTimer);
  const mic = fromPhone ? ((await allowedAlready('microphone')) ? 'granted' : 'denied') : await ensureMicrophone();
  if (mic !== 'granted') {
    if (fromPhone) systemCalls.failedToAnswer(callId);
    declineCall(fromPhone);
    return mic === 'blocked' ? 'Turn on the microphone for Circlo in Settings to answer calls.' : null;
  }
  const withCamera = state.video && camera ? (fromPhone ? await allowedAlready('camera') : (await ensureCamera()) === 'granted') : false;
  const res = await api.POST('/v1/calls/{callId}/answer', { params: { path: { callId } } }).catch(() => null);
  if (!res?.data) {
    if (fromPhone) systemCalls.failedToAnswer(callId);
    finish('ended', false, fromPhone);
    return 'The call has ended.';
  }
  mine = true;
  claimAudio(FOCUS, () => {});
  emit({ phase: 'connecting' });
  router.push('/call');
  callAudio.begin(state.video, false, state.onPhone);
  try {
    await setUp(res.data.iceServers, withCamera, false);
    await pull();
    if (offer && !peer?.remoteDescription) await answerOffer(offer);
  } catch {
    finish('failed', true);
    return 'Couldn’t connect the call.';
  }
  startPolling();
  return null;
}

/** Declines the call ringing here (on every device of mine; the caller sees "Declined"). `byPhone`: on the phone's screen. */
export function declineCall(byPhone = false): void {
  const callId = state.callId;
  if (state.phase !== 'incoming' || !callId) return;
  dismissed.add(callId);
  callAudio.stopRinging();
  if (state.onPhone && !byPhone) systemCalls.hangUp(callId);
  void api.POST('/v1/calls/{callId}/signals', { params: { path: { callId } }, body: { type: 'bye', data: 'declined' } }).catch(() => undefined);
  void api.POST('/v1/calls/{callId}/decline', { params: { path: { callId } } }).catch(() => undefined);
  emit(IDLE);
}

/** Hangs up (or cancels while it rings). */
export function endCall(): void {
  if (!inCall()) return;
  finish('ended', true);
}

export function toggleMute(): void {
  if (!audioTrack) return;
  const muted = !state.muted;
  audioTrack.enabled = !muted;
  emit({ muted });
  if (state.callId && state.onPhone) systemCalls.mute(state.callId, muted);
}

/** The phone's own mute button. */
function mutedOnPhone(muted: boolean) {
  if (audioTrack) audioTrack.enabled = !muted;
  emit({ muted });
}

export function toggleSpeaker(): void {
  const speaker = !state.speaker;
  route(speaker);
  emit({ speaker });
}

/** Turns my camera on (asking first) or off; they see it at once. A voice call can become a video call this way. */
export async function toggleCamera(): Promise<StartProblem> {
  if (!inCall() || !videoSender) return null;
  if (state.cameraOn && videoTrack) {
    await videoSender.replaceTrack(null);
    videoTrack.stop();
    videoTrack = null;
    emit({ cameraOn: false, localVideo: null });
    void send('camera', 'off');
    if (state.callId && state.onPhone) systemCalls.video(state.callId, false);
    return null;
  }
  const allowed = await ensureCamera();
  if (allowed !== 'granted') return allowed === 'blocked' ? 'Turn on the camera for Circlo in Settings for video calls.' : null;
  try {
    const track = (await getMedia(false, state.facing)).getVideoTracks()[0];
    if (!track) return null;
    await videoSender.replaceTrack(track);
    videoTrack = track;
    // Video goes to the loudspeaker, as on any video call.
    route(true);
    emit({ cameraOn: true, localVideo: streamOf(track), speaker: true });
    void send('camera', 'on');
    if (state.callId && state.onPhone) systemCalls.video(state.callId, true);
  } catch {
    return 'Couldn’t turn on the camera.';
  }
  return null;
}

/** Front camera ↔ back camera. */
export async function switchCamera(): Promise<void> {
  if (!state.cameraOn || !videoSender || !videoTrack) return;
  const facing: Facing = state.facing === 'user' ? 'environment' : 'user';
  try {
    const track = (await getMedia(false, facing)).getVideoTracks()[0];
    if (!track) return;
    await videoSender.replaceTrack(track);
    videoTrack.stop();
    videoTrack = track;
    emit({ facing, localVideo: streamOf(track) });
  } catch {
    // The other camera isn't available: stay on this one.
  }
}

// ---------- watching for calls ----------

/** Checks the server: a call ringing for me, or what happened to mine. Run on every live change. */
export async function refresh(): Promise<void> {
  const res = await api.GET('/v1/calls/current').catch(() => null);
  if (!res) return;
  const current = res.response.status === 204 ? null : (res.data?.call ?? null);
  if (!current || current.callId !== state.callId) {
    // Mine is gone on the server (declined, not answered, or they hung up without a word).
    if (mine && state.callId && inCall()) {
      await pull();
      if (mine && inCall()) finish(state.phase === 'outgoing' ? 'unanswered' : 'ended', false);
    } else if (state.phase === 'incoming') {
      // Cancelled by the caller, or not answered in time.
      finish('ended', false);
    }
    if (current && current.direction === 'in' && current.state === 'ringing' && !dismissed.has(current.callId) && !inCall() && state.phase !== 'incoming') {
      await ringFor(current);
    }
    return;
  }
  if (state.phase === 'incoming' && current.state === 'connected' && !mine) {
    // Answered on another of my devices.
    callAudio.stopRinging();
    dismissed.add(current.callId);
    if (state.onPhone) systemCalls.ended(current.callId, 'answeredElsewhere');
    emit(IDLE);
    return;
  }
  if (mine) {
    if (state.phase === 'outgoing' && current.state === 'connected') emit({ phase: 'connecting' });
    await pull();
  }
}

async function ringFor(c: ServerCall) {
  const person = personOf(c);
  emit({ ...IDLE, phase: 'incoming', callId: c.callId, chatId: c.chatId, person, video: c.video });
  // The phone's own screen rings when it can (it may already, from the push); otherwise Circlo's, over the app.
  const onPhone = systemCalls.available && (await systemCalls.incoming({ callId: c.callId, chatId: c.chatId, person, video: c.video, since: c.since }));
  if (state.phase !== 'incoming' || state.callId !== c.callId) return;
  if (onPhone) emit({ onPhone: true });
  else callAudio.ring();
  // The server gives up after 45 s; so does the ringing here, in case the line goes quiet.
  ringTimer = setTimeout(() => {
    if (state.phase === 'incoming' && state.callId === c.callId) finish('unanswered', false);
  }, 50_000);
}

/** Answered on the phone's own screen; with Circlo closed, the app learns of the call first. */
async function answeredOnPhone(callId: string) {
  if (state.callId !== callId || state.phase !== 'incoming') await refresh();
  if (state.callId === callId && state.phase === 'incoming') {
    await answerCall(true, true);
    return;
  }
  // Gone already (they gave up, or another device of mine answered).
  if (!(state.callId === callId && inCall())) systemCalls.failedToAnswer(callId);
}

/** Declined or hung up on the phone's own screen. */
function endedOnPhone(callId: string) {
  if (state.callId !== callId) return;
  if (state.phase === 'incoming') declineCall(true);
  else if (inCall()) finish('ended', true, true);
}

/**
 * Watches for calls while signed in (the root layout): on every live change, when the app comes to the front, and every
 * 10 s as a fallback. Returns the stop.
 */
export function watchCalls(): () => void {
  // In the background too while a call goes on or rings on the phone's screen (so it stops when they give up).
  const tick = () => {
    if (AppState.currentState === 'active' || inCall() || state.phase === 'incoming') void refresh();
  };
  tick();
  const off = onLiveChange(tick);
  const timer = setInterval(tick, 10_000);
  const sub = AppState.addEventListener('change', (s) => {
    if (s === 'active') tick();
    // Going to the background mid-call: tell the server at once that this side is still here.
    else if (inCall() && state.callId && mine && state.phase === 'connected') {
      void api.POST('/v1/calls/{callId}/alive', { params: { path: { callId: state.callId } } }).catch(() => undefined);
    }
  });
  const offPhone = systemCalls.listen({
    reported: () => void refresh(),
    answered: (callId) => void answeredOnPhone(callId),
    ended: endedOnPhone,
    muted: (callId, muted) => {
      if (state.callId === callId && inCall()) mutedOnPhone(muted);
    },
  });
  return () => {
    off();
    offPhone();
    clearInterval(timer);
    sub.remove();
  };
}

/** Signing out: any call ends. */
export function stopCalls(): void {
  systemCalls.forgetToken();
  if (inCall()) finish('ended', true);
  else if (state.phase === 'incoming') callAudio.stopRinging();
  emit(IDLE);
  dismissed.clear();
}

// ---------- calls on or off ----------

let enabled: boolean | null = null;
const enabledListeners = new Set<() => void>();

/** Whether this server takes calls (GET /v1/calls/config), asked once. */
export function loadCallsEnabled(): void {
  if (enabled !== null) return;
  let asked: Promise<{ data?: { enabled?: boolean } }>;
  try {
    asked = api.GET('/v1/calls/config');
  } catch {
    return;
  }
  asked.then(
    (r) => {
      enabled = !!r.data?.enabled;
      enabledListeners.forEach((l) => l());
    },
    () => undefined,
  );
}

/** Whether to show call buttons. */
export function useCallsEnabled(): boolean {
  return useSyncExternalStore(
    (l) => {
      enabledListeners.add(l);
      loadCallsEnabled();
      return () => enabledListeners.delete(l);
    },
    () => enabled === true,
    () => enabled === true,
  );
}

/** Tests: forget everything. */
export function resetCallsForTests(): void {
  enabled = null;
  mine = false;
  dismissed.clear();
  emit(IDLE);
}

/** "0:42", "1:02:03". Pure. */
export function callClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** The status line on the call screen. Pure. */
export function callStatus(s: Pick<CallState, 'phase' | 'ended' | 'connectedAt'>, now: number): string {
  switch (s.phase) {
    case 'outgoing':
      return 'Calling…';
    case 'incoming':
      return 'Ringing…';
    case 'connecting':
      return 'Connecting…';
    case 'connected':
      return callClock(now - (s.connectedAt ?? now));
    case 'ended':
      return s.ended === 'declined' ? 'Declined' : s.ended === 'unanswered' ? 'No answer' : s.ended === 'busy' ? 'On another call' : s.ended === 'failed' ? 'Call dropped' : 'Call ended';
    default:
      return '';
  }
}
