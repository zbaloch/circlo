// See jest.webrtc-stub.js.
const noop = () => undefined;
module.exports = {
  __esModule: true,
  default: {
    start: noop,
    stop: noop,
    startRingtone: noop,
    stopRingtone: noop,
    stopRingback: noop,
    startRingback: noop,
    startProximitySensor: noop,
    stopProximitySensor: noop,
    setKeepScreenOn: noop,
    setForceSpeakerphoneOn: noop,
    setSpeakerphoneOn: noop,
    setMicrophoneMute: noop,
  },
};
