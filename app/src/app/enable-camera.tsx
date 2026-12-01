import { useCallback } from 'react';

import { PermissionPage } from '@/components/permission-page';
import { answerCamera, settleCamera } from '@/lib/microphone';

/** Asks about the camera for video calls before the system popup (owner 2026-12-01: as for the microphone). */
export default function EnableCameraScreen() {
  const leave = useCallback(() => settleCamera(false), []);
  return (
    <PermissionPage
      icon="videocam"
      title="Video calls"
      body="Circlo needs your camera to show you on a video call. Next, your phone asks whether that’s OK."
      points={[
        { icon: 'radio-button-on-outline', text: 'The camera is on only while you’re on a video call with it switched on. You can turn it off during the call.' },
        { icon: 'people-outline', text: 'Only the person you’re calling sees it, straight from your phone to theirs. Nothing is recorded.' },
        { icon: 'lock-closed-outline', text: 'You can turn the camera off for Circlo at any time in your phone’s settings.' },
      ]}
      allowLabel="Allow camera"
      onAnswer={answerCamera}
      onLeave={leave}
    />
  );
}
