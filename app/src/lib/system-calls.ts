import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';

import { api } from '@/api/client';

import { callServiceFor } from './push-route';

/**
 * The phone's own call screens (owner 2026-12-02: "the next persons phone does not ring… both users have to have the app
 * open"): CallKit on iPhones and Android's Telecom, through expo-callkit-telecom. A call rings with Circlo closed or the
 * phone locked (the server sends a VoIP push to iPhones and a data message to Android phones, with the caller's name),
 * and the phone treats a Circlo call as a call: it keeps going in the background, shows in the status bar, and the
 * lock screen's buttons answer, decline, mute and hang up.
 *
 * Circlo's own call logic stays in lib/calls; this only tells the phone what happens and passes on what the person did
 * on the phone's screens. A build without the native module (older store builds, the web) has `available` false, and
 * calls ring inside the app as before.
 */
type Lib = typeof import('expo-callkit-telecom');

const lib: Lib | null = (() => {
  if (!requireOptionalNativeModule('ExpoCallKitTelecom')) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-callkit-telecom') as Lib;
  } catch {
    return null;
  }
})();

export type CallPersonLite = { userId: string; name: string };

/** What the person did on the phone's own call screens. */
export type SystemCallEvents = {
  /** A call rings on the phone (perhaps from a push, before the app knew of it). */
  reported(callId: string): void;
  answered(callId: string): void;
  /** Declined, or hung up, on the phone's screen. */
  ended(callId: string): void;
  muted(callId: string, muted: boolean): void;
};

/** Why a call stopped, for the phone (its words). */
export type SystemCallEnd = 'failed' | 'remoteEnded' | 'unanswered' | 'answeredElsewhere' | 'declinedElsewhere';

type Session = { sessionId: string; incoming: boolean; requestId?: string };

/** Circlo's call id → the phone's session; and the other way. */
const sessions = new Map<string, Session>();
const bySession = new Map<string, string>();
/** Calls this app ended itself: the phone's "ended" that follows isn't the person's. */
const endingHere = new Set<string>();

function remember(callId: string, s: Session) {
  sessions.set(callId, s);
  bySession.set(s.sessionId, callId);
}

function forget(callId: string) {
  const s = sessions.get(callId);
  if (s) bySession.delete(s.sessionId);
  sessions.delete(callId);
}

/** The Circlo call of a phone session (from a push, the app may not have seen it yet). */
async function callOf(sessionId: string): Promise<string | null> {
  const known = bySession.get(sessionId);
  if (known) return known;
  const active = await lib?.getActiveCallSession().catch(() => null);
  const callId = active?.id === sessionId ? (active.incomingCallEvent?.serverCallId ?? null) : null;
  if (callId) remember(callId, { sessionId, incoming: true });
  return callId;
}

let tokenSent: string | null = null;

async function sendToken(token: { token: string; type: 'APNS_VOIP' | 'FCM' } | null | undefined) {
  if (!token?.token || token.token === tokenSent) return;
  const service = callServiceFor(token.type, Constants.expoConfig?.extra);
  const res = await api.PUT('/v1/devices/current/call-token', { body: { token: token.token, service } }).catch(() => null);
  if (res?.response.ok) tokenSent = token.token;
}

export const systemCalls = {
  available: lib !== null,

  /** Signed in: listens to the phone's call screens and registers this phone's call token. Returns the stop. */
  listen(events: SystemCallEvents): () => void {
    if (!lib) return () => {};
    const subs = [
      lib.addIncomingCallReportedListener(({ id }) => {
        void callOf(id).then((callId) => callId && events.reported(callId));
      }),
      lib.addCallAnsweredListener(({ id, requestId }) => {
        void callOf(id).then((callId) => {
          if (!callId) return;
          remember(callId, { sessionId: id, incoming: true, requestId });
          events.answered(callId);
        });
      }),
      lib.addCallEndedListener(({ id }) => {
        void callOf(id).then((callId) => {
          if (!callId) return;
          forget(callId);
          if (endingHere.delete(callId)) return;
          events.ended(callId);
        });
      }),
      lib.addSetMutedActionListener(({ id, isMuted }) => {
        void callOf(id).then((callId) => callId && events.muted(callId, isMuted));
      }),
      lib.addVoIPPushTokenUpdatedListener((e) => {
        if (e.token) void sendToken({ token: e.token, type: e.type });
      }),
    ];
    try {
      lib.registerVoIPPush();
      void sendToken(lib.getVoIPPushToken());
    } catch {
      // No push on this build (an Android build without Firebase): calls still ring while the app is open.
    }
    return () => subs.forEach((s) => s.remove());
  },

  /** Signed out: the token is sent again on the next sign-in. */
  forgetToken(): void {
    tokenSent = null;
  },

  /** A call for me, seen by the open app: the phone rings for it (once, if a push already rang it). False: it can't. */
  async incoming(c: { callId: string; chatId: string; person: CallPersonLite; video: boolean; since?: string }): Promise<boolean> {
    if (!lib) return false;
    if (sessions.has(c.callId)) return true;
    try {
      await lib.reportIncomingCall({
        eventId: c.callId,
        serverCallId: c.callId,
        hasVideo: c.video,
        startedAt: c.since,
        caller: { id: c.person.userId, displayName: c.person.name },
        metadata: { chatId: c.chatId },
      });
      return true;
    } catch {
      // Already ringing from the push (the same event id), or the phone refused.
      return (await lib.getActiveCallSession().catch(() => null))?.incomingCallEvent?.serverCallId === c.callId;
    }
  },

  /** A call I started: the phone treats it as a call (background, status bar, Recents on iPhones). */
  async outgoing(callId: string, person: CallPersonLite, video: boolean): Promise<void> {
    if (!lib) return;
    try {
      const sessionId = await lib.startOutgoingCall({ id: person.userId, displayName: person.name }, { hasVideo: video });
      remember(callId, { sessionId, incoming: false });
    } catch {
      // The call goes on in the app.
    }
  },

  /** Whether the phone knows this call. */
  has(callId: string | null): boolean {
    return !!callId && sessions.has(callId);
  },

  /** Sound and pictures flow. */
  connected(callId: string): void {
    const s = sessions.get(callId);
    if (!lib || !s) return;
    if (!s.incoming) void lib.reportOutgoingCallConnected(s.sessionId).catch(() => undefined);
    else if (s.requestId) void lib.fulfillIncomingCallConnected(s.requestId).catch(() => undefined);
  },

  /** Answered on the phone's screen but it couldn't connect (no microphone, the call had gone). */
  failedToAnswer(callId: string): void {
    const s = sessions.get(callId);
    if (!lib || !s) return;
    endingHere.add(callId);
    if (s.requestId) void lib.failIncomingCallConnected(s.sessionId, s.requestId).catch(() => undefined);
    else void lib.reportCallEnded(s.sessionId, 'failed').catch(() => undefined);
    forget(callId);
  },

  /** It ended elsewhere (they hung up, it wasn't answered, another device of mine took it). */
  ended(callId: string, why: SystemCallEnd): void {
    const s = sessions.get(callId);
    if (!lib || !s) return;
    endingHere.add(callId);
    void lib.reportCallEnded(s.sessionId, why).catch(() => undefined);
    forget(callId);
  },

  /** I hung up or declined in Circlo. */
  hangUp(callId: string): void {
    const s = sessions.get(callId);
    if (!lib || !s) return;
    endingHere.add(callId);
    void lib.endCall(s.sessionId).catch(() => undefined);
    forget(callId);
  },

  mute(callId: string, muted: boolean): void {
    const s = sessions.get(callId);
    if (lib && s) void lib.setMuted(s.sessionId, muted).catch(() => undefined);
  },

  video(callId: string, on: boolean): void {
    const s = sessions.get(callId);
    if (lib && s) void lib.reportVideo(s.sessionId, on).catch(() => undefined);
  },

  /** Loudspeaker or earpiece (the phone manages a call's sound route). */
  speaker(on: boolean): void {
    try {
      lib?.setAudioSessionPortOverride(on);
    } catch {
      // Keeps the current route.
    }
  },
};
