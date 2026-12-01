import { mediaDevices, MediaStream, RTCIceCandidate, RTCPeerConnection, RTCSessionDescription } from 'react-native-webrtc';

import type { CandidateInit, Facing, IceServer, Peer, SessionInit, Stream } from './rtc-types';

/** WebRTC on phones (react-native-webrtc). The web app uses rtc.web.ts. */
export function newPeer(iceServers: IceServer[]): Peer {
  const servers = iceServers.map((s) => ({ urls: s.urls, ...(s.username ? { username: s.username } : {}), ...(s.credential ? { credential: s.credential } : {}) }));
  const pc = new RTCPeerConnection({ iceServers: servers, bundlePolicy: 'max-bundle' });
  // react-native-webrtc wants its own description and candidate objects.
  const setRemote = pc.setRemoteDescription.bind(pc);
  const addCandidate = pc.addIceCandidate.bind(pc);
  const peer = pc as unknown as Peer;
  peer.setRemoteDescription = (d: SessionInit) => setRemote(new RTCSessionDescription(d as never));
  peer.addIceCandidate = (c: CandidateInit) => addCandidate(new RTCIceCandidate(c as never));
  return peer;
}

/** The microphone and/or a camera. Throws if they can't be had. */
export async function getMedia(audio: boolean, camera: Facing | null): Promise<Stream> {
  const video = camera ? { facingMode: camera, width: 1280, height: 720, frameRate: 30 } : false;
  return (await mediaDevices.getUserMedia({ audio, video })) as unknown as Stream;
}

export function newStream(): Stream {
  return new MediaStream() as unknown as Stream;
}
