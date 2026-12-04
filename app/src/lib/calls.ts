import { router } from 'expo-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { api } from '@/api/client';
import type { components } from '@/api/schema';

import { claimAudio, releaseAudio } from './audio-focus';
import { callAudio } from './call-audio';
import { onLiveChange } from './live';
import { showAlert } from './dialog';
import { allowAfterAnsweringOnPhone, ensureCamera, ensureMicrophone } from './microphone';
import { getMedia, newPeer, newStream } from './rtc';
import type { CandidateInit, Facing, IceServer, Peer, PeerEvent, SessionInit, Sender, Stream, Track } from './rtc-types';
import { type SystemCallEnd, systemCalls } from './system-calls';

/**
 * Calls (PLAN.md "Calls", owner 2026-12-01): voice and video, peer-to-peer WebRTC. The Circlo server only introduces
 * the phones (signals over the API, woken by the live long-poll) and hands out short-lived TURN credentials for coturn,
 * which relays only when two can't reach each other directly. One call at a time.
 *
 * A 1:1 chat's call rings the other person; a group chat's call (owner 2026-12-02, up to 6 in it) rings everyone in
 * the group, and anyone in it can join while it's on. In a group call each phone connects straight to each of the
 * others (one link per person); whoever joins later sends the offer, so two never offer to each other at once.
 *
 * Every device of the person being called rings; the call goes on on the device that answers (the others stop ringing).
 * Only the device that started, answered or joined a call takes part in it (`mine`).
 *
 * On phones with the native module, every call is also a call to the phone (lib/system-calls, owner 2026-12-02): it
 * rings on the phone's own screen (with Circlo closed too, from the server's call push), keeps going in the background,
 * and the phone's buttons answer, decline, mute and hang up. `onPhone` says the phone knows this call.
 */
type ServerCall = components['schemas']['Call'];
type ServerPerson = components['schemas']['Person'];

export type CallPerson = { userId: string; name: string; avatarUrl?: string | null };
/** Someone else in a group call: their picture and sound (once connected) and whether their camera is on. */
export type CallMember = CallPerson & { stream: Stream | null; camera: boolean; connected: boolean };
export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected' | 'ended';
/** Why a call ended, for the last line on the call screen. */
export type CallEnd = 'ended' | 'declined' | 'unanswered' | 'failed' | 'busy';

export type CallState = {
  phase: CallPhase;
  callId: string | null;
  chatId: string | null;
  /** The other person (a group call: who started it). */
  person: CallPerson | null;
  /** Started as a video call. */
  video: boolean;
  muted: boolean;
  speaker: boolean;
  /** My camera is on (sending video). */
  cameraOn: boolean;
  facing: Facing;
  /** Their camera is on (1:1). */
  remoteCamera: boolean;
  /** When the call connected (ms), for the timer. */
  connectedAt: number | null;
  ended: CallEnd | null;
  /** My camera's picture (video only), and what they send (1:1). */
  localVideo: Stream | null;
  remote: Stream | null;
  /** The phone's own call screen has this call (it rings there, not over the app). */
  onPhone: boolean;
  /** A group call: its title (the group's name, or "Ana and 2 others") and the others in it now. */
  group: boolean;
  title: string | null;
  people: CallMember[];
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
  group: false,
  title: null,
  people: [],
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

/** Who the call is with, in a few words: the other person, or a group call's title. */
export function callName(s: Pick<CallState, 'group' | 'title' | 'person'>): string {
  return (s.group ? s.title : s.person?.name) ?? '';
}

// ---------- the call on this device ----------

/** The connection with one other person: sound and pictures go straight between the two phones. */
type Link = {
  userId: string;
  peer: Peer;
  /** Their network candidates that came before their description. */
  early: CandidateInit[];
  videoSender: Sender | null;
  dropTimer: ReturnType<typeof setTimeout> | null;
};

/** One per other person: a 1:1 call has one, a group call one for each of the others. */
const links = new Map<string, Link>();
let iceServers: IceServer[] = [];
let audioTrack: Track | null = null;
let videoTrack: Track | null = null;
/** Started, answered or joined here. */
let mine = false;
/** My microphone (and camera) are set up: signals can be read. */
let ready = false;
/** The last signal read. */
let seq = 0;
let poll: ReturnType<typeof setInterval> | null = null;
let heartbeat: ReturnType<typeof setInterval> | null = null;
let ringTimer: ReturnType<typeof setTimeout> | null = null;
/** Incoming calls declined or missed here: they don't ring again. */
const dismissed = new Set<string>();
const FOCUS = 'call';

// An account gone inactive shows as "Someone".
const personOf = (c: ServerCall): CallPerson => ({ userId: c.person?.userId ?? '', name: c.person?.name ?? 'Someone', avatarUrl: c.person?.avatarUrl });

type SignalType = 'offer' | 'answer' | 'candidate' | 'camera' | 'bye';

/** A signal for the other person; in a group call, for `to`. */
async function send(type: SignalType, data: string, to?: string): Promise<void> {
  const callId = state.callId;
  if (!callId) return;
  const body = state.group && to ? { type, data, to } : { type, data };
  await api.POST('/v1/calls/{callId}/signals', { params: { path: { callId } }, body }).catch(() => undefined);
}

/** A signal for everyone I'm connected with. */
function sendAll(type: SignalType, data: string) {
  if (!state.group) {
    void send(type, data);
    return;
  }
  for (const id of links.keys()) void send(type, data, id);
}

/** My microphone (and camera). */
async function setUpMedia(camera: boolean): Promise<void> {
  const media = await getMedia(true, camera ? state.facing : null);
  audioTrack = media.getAudioTracks()[0] ?? null;
  videoTrack = media.getVideoTracks()[0] ?? null;
  emit({ cameraOn: !!videoTrack, localVideo: videoTrack ? streamOf(videoTrack) : null, speaker: !!videoTrack });
}

/** The connection with `userId`: two lines, sound and pictures (empty until a camera is on). `offering`: I offer them. */
function newLink(userId: string, offering: boolean): Link {
  const peer = newPeer(iceServers);
  const link: Link = { userId, peer, early: [], videoSender: null, dropTimer: null };
  links.set(userId, link);
  peer.addEventListener('icecandidate', (e) => {
    if (e.candidate?.candidate && links.get(userId) === link) void send('candidate', JSON.stringify(e.candidate), userId);
  });
  peer.addEventListener('track', (e) => onTrack(link, e));
  peer.addEventListener('connectionstatechange', () => onConnection(link));
  if (offering) {
    peer.addTransceiver(audioTrack ?? 'audio', { direction: 'sendrecv' });
    link.videoSender = peer.addTransceiver(videoTrack ?? 'video', { direction: 'sendrecv' }).sender;
  }
  return link;
}

function closeLink(link: Link) {
  if (link.dropTimer) clearTimeout(link.dropTimer);
  link.dropTimer = null;
  link.peer.close();
  if (links.get(link.userId) === link) links.delete(link.userId);
}

/** The one link of a 1:1 call. */
function onlyLink(): Link | null {
  return links.values().next().value ?? null;
}

function onTrack(link: Link, e: PeerEvent) {
  if (links.get(link.userId) !== link) return;
  if (!state.group) {
    const remote = e.streams?.[0] ?? state.remote ?? newStream();
    if (e.track && !remote.getTracks().some((t) => t.id === e.track!.id)) remote.addTrack(e.track);
    emit({ remote });
    return;
  }
  const member = state.people.find((p) => p.userId === link.userId);
  const stream = e.streams?.[0] ?? member?.stream ?? newStream();
  if (e.track && !stream.getTracks().some((t) => t.id === e.track!.id)) stream.addTrack(e.track);
  updateMember(link.userId, { stream });
}

function updateMember(userId: string, patch: Partial<CallMember>) {
  if (!state.people.some((p) => p.userId === userId)) return;
  emit({ people: state.people.map((p) => (p.userId === userId ? { ...p, ...patch } : p)) });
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

/** Their offer arrived: my lines join theirs and the answer goes back. */
async function answerOffer(link: Link, o: SessionInit): Promise<void> {
  const peer = link.peer;
  await peer.setRemoteDescription(o);
  for (const t of peer.getTransceivers()) {
    const kind = t.receiver.track?.kind;
    t.direction = 'sendrecv';
    if (kind === 'audio') {
      await t.sender.replaceTrack(audioTrack);
    } else if (kind === 'video') {
      link.videoSender = t.sender;
      await t.sender.replaceTrack(videoTrack);
    }
  }
  const answer = await peer.createAnswer();
  await peer.setLocalDescription(answer);
  await send('answer', JSON.stringify(answer), link.userId);
  await flushEarly(link);
  void send('camera', state.cameraOn ? 'on' : 'off', link.userId);
}

/** I offer to `userId` (a group call: I joined after them). */
async function offerTo(userId: string): Promise<void> {
  const link = newLink(userId, true);
  const o = await link.peer.createOffer();
  await link.peer.setLocalDescription(o);
  await send('offer', JSON.stringify(o), userId);
}

async function flushEarly(link: Link) {
  const waiting = link.early;
  link.early = [];
  for (const c of waiting) await link.peer.addIceCandidate(c).catch(() => undefined);
}

/** Reads what the others sent since last time. */
async function pull(): Promise<void> {
  const callId = state.callId;
  if (!callId || !mine || !ready) return;
  const res = await api.GET('/v1/calls/{callId}/signals', { params: { path: { callId }, query: { after: seq } } }).catch(() => null);
  if (!res?.data || state.callId !== callId) return;
  for (const s of res.data.signals) {
    seq = Math.max(seq, s.seq);
    try {
      if (state.group) {
        await groupSignal(s);
        continue;
      }
      const link = onlyLink();
      if (!link) continue;
      if (s.type === 'offer') {
        await answerOffer(link, JSON.parse(s.data) as SessionInit);
      } else if (s.type === 'answer') {
        await link.peer.setRemoteDescription(JSON.parse(s.data) as SessionInit);
        await flushEarly(link);
        void send('camera', state.cameraOn ? 'on' : 'off');
      } else if (s.type === 'candidate') {
        const c = JSON.parse(s.data) as CandidateInit;
        if (link.peer.remoteDescription) await link.peer.addIceCandidate(c).catch(() => undefined);
        else link.early.push(c);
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

/** A signal in a group call, from one of the others. */
async function groupSignal(s: { type: string; data: string; from?: string }): Promise<void> {
  const from = s.from;
  if (!from) return;
  if (s.type === 'offer') {
    // They joined after me (or again): a fresh connection with them.
    const old = links.get(from);
    if (old) closeLink(old);
    // Before the server's list has them: a place now, their name with the next look.
    if (!state.people.some((p) => p.userId === from)) {
      emit({ people: [...state.people, { userId: from, name: 'Someone', stream: null, camera: false, connected: false }] });
    }
    await answerOffer(newLink(from, false), JSON.parse(s.data) as SessionInit);
    return;
  }
  const link = links.get(from);
  if (!link) return;
  if (s.type === 'answer') {
    await link.peer.setRemoteDescription(JSON.parse(s.data) as SessionInit);
    await flushEarly(link);
    void send('camera', state.cameraOn ? 'on' : 'off', from);
  } else if (s.type === 'candidate') {
    const c = JSON.parse(s.data) as CandidateInit;
    if (link.peer.remoteDescription) await link.peer.addIceCandidate(c).catch(() => undefined);
    else link.early.push(c);
  } else if (s.type === 'camera') {
    updateMember(from, { camera: s.data === 'on' });
  } else if (s.type === 'bye') {
    closeLink(link);
    updateMember(from, { stream: null, connected: false, camera: false });
  }
}

/** The people in a group call, as the server says now: newcomers get a place (they'll offer), leavers are let go. */
function syncPeople(people: ServerPerson[]) {
  const ids = new Set(people.map((p) => p.userId));
  for (const link of [...links.values()]) if (!ids.has(link.userId)) closeLink(link);
  const next = people.map((p): CallMember => {
    const was = state.people.find((m) => m.userId === p.userId);
    return { userId: p.userId, name: p.name ?? 'Someone', avatarUrl: p.avatarUrl, stream: was?.stream ?? null, camera: was?.camera ?? false, connected: was?.connected ?? false };
  });
  const same = next.length === state.people.length && next.every((m, i) => state.people[i].userId === m.userId && state.people[i].name === m.name);
  if (!same) emit({ people: next });
}

function onConnection(link: Link) {
  if (!inCall() || links.get(link.userId) !== link) return;
  const c = link.peer.connectionState;
  if (c === 'connected') {
    if (link.dropTimer) clearTimeout(link.dropTimer);
    link.dropTimer = null;
    if (state.group) updateMember(link.userId, { connected: true });
    if (state.phase !== 'connected') {
      callAudio.connected();
      if (state.callId && state.onPhone) systemCalls.connected(state.callId);
      emit({ phase: 'connected', connectedAt: state.connectedAt ?? Date.now() });
      startHeartbeat();
    }
  } else if (c === 'failed') {
    lost(link);
  } else if (c === 'disconnected' && !link.dropTimer) {
    // A moment without a network (a lift, a tunnel) is waited out; 15 s isn't.
    link.dropTimer = setTimeout(() => {
      link.dropTimer = null;
      if (link.peer.connectionState !== 'connected') lost(link);
    }, 15_000);
  }
}

/** The connection with one of them dropped: a 1:1 call is over; in a group call they're gone from here. */
function lost(link: Link) {
  if (!state.group) {
    finish('failed', true);
    return;
  }
  closeLink(link);
  updateMember(link.userId, { stream: null, connected: false });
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
    // A group call's others learn it from the server.
    if (!state.group) void send('bye', reason === 'failed' ? 'failed' : 'ended');
    void api.POST('/v1/calls/{callId}/end', { params: { path: { callId } } }).catch(() => undefined);
  }
  stopPolling();
  if (heartbeat) clearInterval(heartbeat);
  if (ringTimer) clearTimeout(ringTimer);
  heartbeat = ringTimer = null;
  for (const link of [...links.values()]) closeLink(link);
  audioTrack?.stop();
  videoTrack?.stop();
  audioTrack = videoTrack = null;
  ready = false;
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
  emit({ phase: 'ended', ended: reason, localVideo: null, remote: null, cameraOn: false, onPhone: false, people: [] });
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
  mine = true;
  seq = 0;
  iceServers = res.data.iceServers;
  claimAudio(FOCUS, () => {});
  const callId = res.data.call.callId;
  emit({ ...IDLE, phase: 'outgoing', callId, chatId, person, video });
  router.push('/call');
  if (systemCalls.available) {
    await systemCalls.outgoing(callId, { userId: person.userId, name: person.name }, video);
    if (state.callId === callId) emit({ onPhone: systemCalls.has(callId) });
  }
  callAudio.begin(video, true, state.onPhone);
  if (state.onPhone) systemCalls.speaker(video);
  try {
    await setUpMedia(camera);
    if (state.callId !== callId) return null;
    const link = newLink(person.userId, true);
    ready = true;
    const o = await link.peer.createOffer();
    await link.peer.setLocalDescription(o);
    await send('offer', JSON.stringify(o));
  } catch {
    finish('failed', true);
    return 'Couldn’t start the call. Check the microphone and try again.';
  }
  startPolling();
  return null;
}

/**
 * Starts my group chat's call, ringing everyone in it, or joins the one that's on (owner 2026-12-02: "group calls can
 * be made too"). `title`: what to call it until the server says.
 */
export async function startGroupCall(chatId: string, title: string, video: boolean): Promise<StartProblem> {
  if (inCall() || state.phase === 'incoming') return 'You’re already on a call.';
  const mic = await ensureMicrophone();
  if (mic !== 'granted') return mic === 'blocked' ? 'Turn on the microphone for Circlo in Settings to make calls.' : null;
  const camera = video ? (await ensureCamera()) === 'granted' : false;
  const res = await api.POST('/v1/calls', { body: { chatId, video } });
  if (!res.data) {
    const code = (res.error as { error?: string } | undefined)?.error;
    if (code === 'call_full') return 'This call is full: six people are on it.';
    if (code === 'in_call') return 'You’re already on a call.';
    if (code === 'calls_off') return 'Calls aren’t available yet.';
    return 'Couldn’t start the call. Try again.';
  }
  const c = res.data.call;
  const joining = c.people.length > 0;
  mine = true;
  seq = 0;
  iceServers = res.data.iceServers;
  claimAudio(FOCUS, () => {});
  emit({ ...IDLE, phase: joining ? 'connecting' : 'outgoing', callId: c.callId, chatId, person: personOf(c), video: c.video, group: true, title: c.title ?? title });
  syncPeople(c.people);
  router.push('/call');
  if (systemCalls.available) {
    await systemCalls.outgoing(c.callId, { userId: chatId, name: callName(state) }, c.video);
    if (state.callId === c.callId) emit({ onPhone: systemCalls.has(c.callId) });
  }
  // My camera on (a video call, or joining with it): the loudspeaker.
  callAudio.begin(c.video || camera, !joining, state.onPhone);
  if (state.onPhone) systemCalls.speaker(c.video || camera);
  return joinMesh(c.callId, camera);
}

/** In a group call now: my microphone (and camera), then an offer to each person already in it. */
async function joinMesh(callId: string, camera: boolean): Promise<StartProblem> {
  try {
    await setUpMedia(camera);
    if (state.callId !== callId) return null;
    ready = true;
    for (const p of state.people) await offerTo(p.userId);
  } catch {
    finish('failed', true);
    return 'Couldn’t connect the call. Check the microphone and try again.';
  }
  startHeartbeat();
  startPolling();
  await pull();
  return null;
}

/**
 * Answers the call ringing here (with the camera, for a video call, unless `camera` is false). `fromPhone`: answered on
 * the phone's own screen (perhaps locked): Circlo asks for what isn't allowed yet once it's in front, where it can
 * (lib/microphone allowAfterAnsweringOnPhone).
 */
export async function answerCall(camera = true, fromPhone = false): Promise<StartProblem> {
  const callId = state.callId;
  if (state.phase !== 'incoming' || !callId) return null;
  callAudio.stopRinging();
  if (ringTimer) clearTimeout(ringTimer);
  const mic = fromPhone ? await allowAfterAnsweringOnPhone('microphone') : await ensureMicrophone();
  if (mic !== 'granted') {
    if (fromPhone) systemCalls.failedToAnswer(callId);
    declineCall(fromPhone);
    if (mic === 'blocked') return 'Turn on the microphone for Circlo in Settings to answer calls.';
    return fromPhone ? 'Circlo needs your microphone to answer calls. Allow it, and the next call goes through.' : null;
  }
  const withCamera = state.video && camera ? (await (fromPhone ? allowAfterAnsweringOnPhone('camera') : ensureCamera())) === 'granted' : false;
  const res = await api.POST('/v1/calls/{callId}/answer', { params: { path: { callId } } }).catch(() => null);
  if (!res?.data) {
    if (fromPhone) systemCalls.failedToAnswer(callId);
    const full = (res?.error as { error?: string } | undefined)?.error === 'call_full';
    finish('ended', false, fromPhone);
    return full ? 'This call is full: six people are on it.' : 'The call has ended.';
  }
  mine = true;
  iceServers = res.data.iceServers;
  claimAudio(FOCUS, () => {});
  emit({ phase: 'connecting' });
  router.push('/call');
  callAudio.begin(state.video, false, state.onPhone);
  if (state.group) {
    syncPeople(res.data.call.people);
    return joinMesh(callId, withCamera);
  }
  try {
    await setUpMedia(withCamera);
    if (state.callId !== callId) return null;
    newLink(state.person?.userId ?? '', false);
    ready = true;
    await pull();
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
  if (!state.group) {
    void api.POST('/v1/calls/{callId}/signals', { params: { path: { callId } }, body: { type: 'bye', data: 'declined' } }).catch(() => undefined);
  }
  void api.POST('/v1/calls/{callId}/decline', { params: { path: { callId } } }).catch(() => undefined);
  emit(IDLE);
}

/** Hangs up (or cancels while it rings). A group call goes on for the others. */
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

/** My picture on every connection (or none). */
async function sendPicture(track: Track | null): Promise<void> {
  for (const link of links.values()) await link.videoSender?.replaceTrack(track);
}

/** Turns my camera on (asking first) or off; they see it at once. A voice call can become a video call this way. */
export async function toggleCamera(): Promise<StartProblem> {
  if (!inCall()) return null;
  if (!state.group && !onlyLink()?.videoSender) return null;
  if (state.cameraOn && videoTrack) {
    await sendPicture(null);
    videoTrack.stop();
    videoTrack = null;
    emit({ cameraOn: false, localVideo: null });
    sendAll('camera', 'off');
    if (state.callId && state.onPhone) systemCalls.video(state.callId, false);
    return null;
  }
  const allowed = await ensureCamera();
  if (allowed !== 'granted') return allowed === 'blocked' ? 'Turn on the camera for Circlo in Settings for video calls.' : null;
  try {
    const track = (await getMedia(false, state.facing)).getVideoTracks()[0];
    if (!track) return null;
    await sendPicture(track);
    videoTrack = track;
    // Video goes to the loudspeaker, as on any video call.
    route(true);
    emit({ cameraOn: true, localVideo: streamOf(track), speaker: true });
    sendAll('camera', 'on');
    if (state.callId && state.onPhone) systemCalls.video(state.callId, true);
  } catch {
    return 'Couldn’t turn on the camera.';
  }
  return null;
}

/** Front camera ↔ back camera. */
export async function switchCamera(): Promise<void> {
  if (!state.cameraOn || !videoTrack) return;
  const facing: Facing = state.facing === 'user' ? 'environment' : 'user';
  try {
    const track = (await getMedia(false, facing)).getVideoTracks()[0];
    if (!track) return;
    await sendPicture(track);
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
    if (state.group) syncPeople(current.people);
    if (state.phase === 'outgoing' && current.state === 'connected') emit({ phase: 'connecting' });
    await pull();
  }
}

async function ringFor(c: ServerCall) {
  const person = personOf(c);
  const group = !!c.group;
  const title = c.title ?? null;
  emit({ ...IDLE, phase: 'incoming', callId: c.callId, chatId: c.chatId, person, video: c.video, group, title });
  // The phone's own screen rings when it can (it may already, from the push); otherwise Circlo's, over the app.
  const shown = group ? { userId: person.userId, name: title ?? person.name } : person;
  const onPhone = systemCalls.available && (await systemCalls.incoming({ callId: c.callId, chatId: c.chatId, person: shown, video: c.video, since: c.since }));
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
    // Nothing else shows why it didn't connect (the phone's screen just ends the call).
    const problem = await answerCall(true, true);
    if (problem) showAlert('Call', problem);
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
    else if (inCall() && state.callId && mine && (state.phase === 'connected' || state.group)) {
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

// ---------- a group chat's call ----------

export type ChatCall = components['schemas']['ChatCall'];

/**
 * The call that's on in a group chat (to join it), kept current: on every live change and when my own call changes.
 * Null when there's none, or when I'm in it here.
 */
export function useChatCall(chatId: string | undefined, enabled: boolean): ChatCall | null {
  const [found, setFound] = useState<{ chatId: string; call: ChatCall | null } | null>(null);
  const call = useCall();
  const myCallId = call.callId;
  const myPhase = call.phase;
  useEffect(() => {
    if (!chatId || !enabled) return;
    let alive = true;
    const look = () => {
      let asked: Promise<{ data?: ChatCall; response: { status: number } }>;
      try {
        asked = api.GET('/v1/chats/{chatId}/call', { params: { path: { chatId } } });
      } catch {
        return;
      }
      asked.then(
        (r) => {
          if (alive) setFound({ chatId, call: r.response.status === 200 && r.data ? r.data : null });
        },
        () => undefined,
      );
    };
    look();
    const off = onLiveChange(look);
    return () => {
      alive = false;
      off();
    };
  }, [chatId, enabled, myCallId, myPhase]);
  if (!found || found.chatId !== chatId || !found.call) return null;
  if (found.call.callId === myCallId && inCall(call)) return null;
  return found.call;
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
  ready = false;
  for (const link of [...links.values()]) closeLink(link);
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
