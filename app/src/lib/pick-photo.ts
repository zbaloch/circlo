import * as ImagePicker from 'expo-image-picker';

import type { PickedMedia } from './media';

/**
 * One photo from the phone's library (or a file on the web), for a Shelf item without a cover. It's re-encoded and
 * stripped of its metadata only when it's uploaded (lib/media uploadAvatar), like a profile photo. Null if cancelled.
 */
export async function pickPhoto(): Promise<PickedMedia | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, exif: false, quality: 1 });
  const a = res.canceled ? undefined : res.assets[0];
  return a ? { uri: a.uri, type: 'image', width: a.width, height: a.height, mimeType: a.mimeType ?? undefined } : null;
}
