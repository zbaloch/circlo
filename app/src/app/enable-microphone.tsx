import { useCallback } from 'react';

import { PermissionPage } from '@/components/permission-page';
import { answerMicrophone, settleMicrophone } from '@/lib/microphone';

/**
 * Asks about the microphone (voice messages and calls) before the system popup, which iPhone and Android show only
 * once (owner 2026-12-01: as for notifications).
 */
export default function EnableMicrophoneScreen() {
  const leave = useCallback(() => settleMicrophone(false), []);
  return (
    <PermissionPage
      icon="mic"
      title="Voice messages and calls"
      body="Circlo needs your microphone to record a voice message or talk on a call. Next, your phone asks whether that’s OK."
      points={[
        { icon: 'radio-button-on-outline', text: 'Circlo only listens while you’re recording or on a call, never otherwise.' },
        { icon: 'people-outline', text: 'A voice message goes only to the people in the chat; a call only to the person you’re talking to. Nothing is recorded.' },
        { icon: 'lock-closed-outline', text: 'You can turn the microphone off for Circlo at any time in your phone’s settings.' },
      ]}
      allowLabel="Allow microphone"
      onAnswer={answerMicrophone}
      onLeave={leave}
    />
  );
}
