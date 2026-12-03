/**
 * Browsers have no phone call screens: calls ring inside the web app while it's open (see system-calls.ts). Same
 * exports, doing nothing.
 */
export type CallPersonLite = { userId: string; name: string };
export type SystemCallEvents = {
  reported(callId: string): void;
  answered(callId: string): void;
  ended(callId: string): void;
  muted(callId: string, muted: boolean): void;
};
export type SystemCallEnd = 'failed' | 'remoteEnded' | 'unanswered' | 'answeredElsewhere' | 'declinedElsewhere';

export const systemCalls = {
  available: false,
  listen: (_events: SystemCallEvents): (() => void) => () => {},
  forgetToken: (): void => {},
  incoming: async (_c: { callId: string; chatId: string; person: CallPersonLite; video: boolean; since?: string }): Promise<boolean> => false,
  outgoing: async (_callId: string, _person: CallPersonLite, _video: boolean): Promise<void> => {},
  has: (_callId: string | null): boolean => false,
  connected: (_callId: string): void => {},
  failedToAnswer: (_callId: string): void => {},
  ended: (_callId: string, _why: SystemCallEnd): void => {},
  hangUp: (_callId: string): void => {},
  mute: (_callId: string, _muted: boolean): void => {},
  video: (_callId: string, _on: boolean): void => {},
  speaker: (_on: boolean): void => {},
};
