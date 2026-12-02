import InCallManager from 'react-native-incall-manager';

/**
 * A call's sounds and audio route on phones (react-native-incall-manager): the phone's own ringtone (and vibration)
 * for an incoming call, a ringing tone while calling, earpiece or loudspeaker, the proximity sensor that darkens the
 * screen at the ear, and the screen kept on. The web app uses call-audio.web.ts.
 */
export const callAudio = {
  /** An incoming call: the phone's ringtone and vibration, until stopRinging (or 45 s). */
  ring(): void {
    InCallManager.startRingtone('_DEFAULT_', [0, 800, 1200], 'playback', 45);
  },
  stopRinging(): void {
    InCallManager.stopRingtone();
  },
  /**
   * A call of mine starts or is answered: voice to the earpiece, video to the loudspeaker; `ringback` while calling.
   * `onPhone`: the phone's own call (CallKit / Telecom, lib/system-calls) owns the sound and its route, so only the
   * ringing tone, the proximity sensor (voice calls) and keeping the screen on are done here.
   */
  begin(video: boolean, ringback: boolean, onPhone = false): void {
    if (onPhone) {
      InCallManager.setKeepScreenOn(true);
      if (!video) InCallManager.startProximitySensor();
      if (ringback) InCallManager.startRingback('_DTMF_');
      return;
    }
    InCallManager.start({ media: video ? 'video' : 'audio', auto: !video, ...(ringback ? { ringback: '_DTMF_' } : {}) });
    InCallManager.setKeepScreenOn(true);
    InCallManager.setForceSpeakerphoneOn(video);
  },
  /** The other side answered: no more ringing tone. */
  connected(): void {
    InCallManager.stopRingback();
  },
  speaker(on: boolean): void {
    InCallManager.setForceSpeakerphoneOn(on);
  },
  end(onPhone = false): void {
    InCallManager.stopRingback();
    InCallManager.setKeepScreenOn(false);
    if (onPhone) InCallManager.stopProximitySensor();
    else InCallManager.stop();
  },
  /** Whether this device can switch between earpiece and loudspeaker. */
  hasSpeakerChoice: true,
};
