/**
 * Whether this browser can record a voice message: only as `audio/mp4` (AAC), the one format every Circlo app plays.
 * Chrome and Safari can; a browser that can't (Firefox today) doesn't show the microphone, but still plays them.
 */
export function canRecordVoice(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    typeof MediaRecorder !== 'undefined' &&
    typeof MediaRecorder.isTypeSupported === 'function' &&
    MediaRecorder.isTypeSupported('audio/mp4') &&
    !!navigator.mediaDevices?.getUserMedia
  );
}
