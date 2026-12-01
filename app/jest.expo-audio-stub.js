// expo-audio's native module doesn't load under Jest. Screens that never play or record anything (and sign-out, which
// stops the podcast player) get this stand-in; tests of playing or recording mock 'expo-audio' themselves.
module.exports = {
  AudioQuality: { MIN: 0, LOW: 32, MEDIUM: 64, HIGH: 96, MAX: 127 },
  IOSOutputFormat: { MPEG4AAC: 'aac ' },
  createAudioPlayer: () => {
    throw new Error('expo-audio is not available in tests: mock it');
  },
  setAudioModeAsync: async () => {},
  getRecordingPermissionsAsync: async () => ({ granted: false, status: 'undetermined', canAskAgain: true }),
  requestRecordingPermissionsAsync: async () => ({ granted: false, status: 'denied', canAskAgain: true }),
  useAudioRecorder: () => {
    throw new Error('expo-audio is not available in tests: mock it');
  },
  useAudioRecorderState: () => ({ isRecording: false, durationMillis: 0 }),
};
