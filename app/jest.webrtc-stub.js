// react-native-webrtc and react-native-incall-manager are native modules that don't load under Jest. Screens that
// never place a call get these stand-ins; tests of calling mock lib/rtc and lib/call-audio themselves.
const notInTests = () => {
  throw new Error('WebRTC is not available in tests: mock lib/rtc');
};
module.exports = {
  mediaDevices: { getUserMedia: notInTests },
  MediaStream: function MediaStream() {},
  RTCPeerConnection: notInTests,
  RTCIceCandidate: function RTCIceCandidate() {},
  RTCSessionDescription: function RTCSessionDescription() {},
  RTCView: () => null,
};
