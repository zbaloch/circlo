/**
 * The small part of WebRTC that calls use, the same on phones (react-native-webrtc) and in browsers (lib/rtc.ts and
 * lib/rtc.web.ts), so lib/calls is written once.
 */
export type Track = { readonly kind: string; readonly id: string; enabled: boolean; stop(): void };

export type Stream = {
  getTracks(): Track[];
  getAudioTracks(): Track[];
  getVideoTracks(): Track[];
  addTrack(track: Track): void;
  removeTrack(track: Track): void;
};

export type Sender = { readonly track: Track | null; replaceTrack(track: Track | null): Promise<void> };
export type Transceiver = { readonly sender: Sender; readonly receiver: { readonly track: Track | null }; direction: string };

export type SessionInit = { type: string; sdp?: string };
export type CandidateInit = { candidate?: string; sdpMid?: string | null; sdpMLineIndex?: number | null };

/** What WebRTC hands the listeners calls use. */
export type PeerEvent = { candidate?: CandidateInit | null; track?: Track; streams?: Stream[] };

export type Peer = {
  readonly connectionState: string;
  readonly remoteDescription: unknown;
  addTransceiver(trackOrKind: Track | 'audio' | 'video', init?: { direction?: string; streams?: Stream[] }): Transceiver;
  getTransceivers(): Transceiver[];
  createOffer(): Promise<SessionInit>;
  createAnswer(): Promise<SessionInit>;
  setLocalDescription(d: SessionInit): Promise<void>;
  setRemoteDescription(d: SessionInit): Promise<void>;
  addIceCandidate(c: CandidateInit): Promise<void>;
  addEventListener(type: 'icecandidate' | 'track' | 'connectionstatechange', listener: (e: PeerEvent) => void): void;
  close(): void;
};

/** A STUN/TURN server for a call, with short-lived TURN credentials from the Circlo server. */
export type IceServer = { urls: string[]; username?: string | null; credential?: string | null };

/** Which camera: the front one (selfie) or the back one. */
export type Facing = 'user' | 'environment';
