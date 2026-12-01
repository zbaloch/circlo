import type { Facing, IceServer, Peer, Stream } from './rtc-types';

/** WebRTC in the web app: the browser's own. */
export function newPeer(iceServers: IceServer[]): Peer {
  const servers = iceServers.map((s) => ({ urls: s.urls, ...(s.username ? { username: s.username } : {}), ...(s.credential ? { credential: s.credential } : {}) }));
  return new RTCPeerConnection({ iceServers: servers, bundlePolicy: 'max-bundle' }) as unknown as Peer;
}

/** The microphone and/or a camera. Throws if they can't be had (or the page isn't served over HTTPS). */
export async function getMedia(audio: boolean, camera: Facing | null): Promise<Stream> {
  const video = camera ? { facingMode: camera, width: { ideal: 1280 }, height: { ideal: 720 } } : false;
  return (await navigator.mediaDevices.getUserMedia({ audio, video })) as unknown as Stream;
}

export function newStream(): Stream {
  return new MediaStream() as unknown as Stream;
}
