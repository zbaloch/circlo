/** Whether this device can record a voice message: phones always can (AAC in MP4, through expo-audio). */
export function canRecordVoice(): boolean {
  return true;
}
