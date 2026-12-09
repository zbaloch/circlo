/**
 * Photos and videos (PLAN.md Phase 7). Before anything leaves the phone:
 * - photos are re-encoded (2048 px full + 480 px thumbnail) and their EXIF/GPS/IPTC segments removed;
 * - animated GIFs keep their frames (re-encoding would keep only the first) but lose comments and embedded data
 *   such as XMP, and get a re-encoded first-frame thumbnail;
 * - videos keep their frames but lose location/device metadata boxes, and get a re-encoded poster frame;
 * - each file goes straight to storage with a presigned PUT locked to its size and type.
 * The web app uses media.web.ts.
 */
import { Directory, File, FileMode, Paths, UploadType } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { getThumbnailAsync } from 'expo-video-thumbnails';

import { api, ok } from '@/api/client';
import type { components } from '@/api/schema';

import { gifHasMetadata, isGif, jpegHasMetadata, neutralizeMp4Metadata, stripGifMetadata, stripJpegMetadata, type BoxIO } from './strip-metadata';

export const MAX_IMAGES = 4;
/** Voice messages: AAC in MP4, the one format every Circlo app records and plays. */
export const VOICE_MIME = 'audio/mp4';
export const MAX_VIDEOS = 1;
const FULL_EDGE = 2048;
const THUMB_EDGE = 480;
const POSTER_EDGE = 1280;
/** The server's limit for one photo. */
export const MAX_GIF_BYTES = 25 * 1024 * 1024;

/** Whether a picked photo looks like a GIF (by its type or name; the bytes are checked before it's kept as one). */
export function looksLikeGif(media: { mimeType?: string; uri: string }): boolean {
  return media.mimeType === 'image/gif' || /\.gif($|\?)/i.test(media.uri);
}

/** A photo or video as readers get it: download URLs from the server. */
export type Attachment = components['schemas']['Attachment'];
/** A photo or video to attach to a new post or message (both files already uploaded). */
export type NewAttachment = components['schemas']['NewAttachment'];

/** What the picker gave us. */
export type PickedMedia = { uri: string; type: 'image' | 'video'; width: number; height: number; durationMs?: number; mimeType?: string };

type Prepared = { file: File; mime: string; width: number; height: number };

/** One picked item, ready to upload: the photo and its thumbnail, or the video and its poster frame. */
export type PreparedItem = { type: 'image' | 'video'; full: Prepared; preview: Prepared; durationMs: number };

function workDir(name: string): Directory {
  const dir = new Directory(Paths.cache, name);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

const tmpName = (ext: string) => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}.${ext}`;

/** Re-encodes to JPEG at most `edge` px on the long side, then removes any metadata segment left by the encoder. */
async function reencodeJpeg(uri: string, width: number, height: number, edge: number, compress: number): Promise<Prepared> {
  const ctx = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > edge) ctx.resize(width >= height ? { width: edge, height: null } : { width: null, height: edge });
  const image = await ctx.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress });
  const encoded = new File(saved.uri);
  const clean = stripJpegMetadata(await encoded.bytes());
  if (jpegHasMetadata(clean)) throw new Error('metadata removal failed');
  const out = new File(workDir('outbox'), tmpName('jpg'));
  await out.write(clean);
  encoded.delete();
  return { file: out, mime: 'image/jpeg', width: saved.width, height: saved.height };
}

function fileIO(file: File): { io: BoxIO; close: () => void } {
  const handle = file.open(FileMode.ReadWrite);
  return {
    io: {
      size: () => file.size,
      read: (offset, length) => {
        handle.offset = offset;
        return handle.readBytesSync(Math.min(length, file.size - offset));
      },
      write: (offset, bytes) => {
        handle.offset = offset;
        handle.writeBytesSync(bytes);
      },
    },
    close: () => handle.close(),
  };
}

/** Turns one picked item into the files to upload, with their metadata removed. */
export async function prepare(media: PickedMedia): Promise<PreparedItem> {
  if (media.type === 'image') {
    if (looksLikeGif(media)) {
      const gif = await prepareGif(media);
      if (gif) return gif;
    }
    const full = await reencodeJpeg(media.uri, media.width, media.height, FULL_EDGE, 0.85);
    const preview = await reencodeJpeg(media.uri, media.width, media.height, THUMB_EDGE, 0.7);
    return { type: 'image', full, preview, durationMs: 0 };
  }
  const mime = media.mimeType === 'video/quicktime' ? 'video/quicktime' : 'video/mp4';
  if (media.mimeType && !/^video\/(mp4|quicktime)$/.test(media.mimeType)) throw new Error('Only MP4 and MOV videos are supported.');
  const copy = new File(workDir('outbox'), tmpName(mime === 'video/mp4' ? 'mp4' : 'mov'));
  await new File(media.uri).copy(copy);
  const { io, close } = fileIO(copy);
  try {
    neutralizeMp4Metadata(io);
  } finally {
    close();
  }
  const frame = await getThumbnailAsync(media.uri, { time: 0, quality: 0.9 });
  const poster = await reencodeJpeg(frame.uri, frame.width, frame.height, POSTER_EDGE, 0.8);
  new File(frame.uri).delete();
  const size = playedSize(media, frame);
  return { type: 'video', full: { file: copy, mime, ...size }, preview: poster, durationMs: Math.round(media.durationMs ?? 0) };
}

/**
 * A video's size as it plays: the picker can give a phone video's size before its rotation (a tall video as wide), but
 * its first frame is the way up it plays, so that decides which side is the height (posts show it in its shape). Pure.
 */
export function playedSize(video: { width: number; height: number }, frame: { width: number; height: number }): { width: number; height: number } {
  const turned = frame.width > 0 && frame.height > 0 && frame.width !== frame.height && video.width !== video.height && frame.width > frame.height !== video.width > video.height;
  return turned ? { width: video.height, height: video.width } : { width: video.width, height: video.height };
}

/** An animated GIF as it is, minus its metadata, with a first-frame JPEG thumbnail. Null if it isn't really a GIF. */
async function prepareGif(media: PickedMedia): Promise<PreparedItem | null> {
  const bytes = await new File(media.uri).bytes();
  if (!isGif(bytes)) return null;
  if (bytes.length > MAX_GIF_BYTES) throw new Error('GIFs can be up to 25 MB.');
  const clean = stripGifMetadata(bytes);
  if (gifHasMetadata(clean)) throw new Error('metadata removal failed');
  const out = new File(workDir('outbox'), tmpName('gif'));
  await out.write(clean);
  const width = clean[6] | (clean[7] << 8);
  const height = clean[8] | (clean[9] << 8);
  const preview = await reencodeJpeg(media.uri, width, height, THUMB_EDGE, 0.7);
  return { type: 'image', full: { file: out, mime: 'image/gif', width, height }, preview, durationMs: 0 };
}

/** How many items one request for upload slots may cover (the server takes 8 files: 4 items with their previews). */
const SLOTS_PER_REQUEST = 4;

/**
 * Uploads prepared items, asking for slots 4 items at a time. `onProgress` gets 0..1 over the total size. `forImport`:
 * files for an imported post (checked against the free storage; imports run in the web app for now).
 */
export async function upload(items: PreparedItem[], onProgress?: (fraction: number) => void, opts: { forImport?: boolean } = {}): Promise<NewAttachment[]> {
  if (items.length === 0) return [];
  const total = items.reduce((a, i) => a + i.full.file.size + i.preview.file.size, 0);
  let done = 0;
  const out: NewAttachment[] = [];
  for (let start = 0; start < items.length; start += SLOTS_PER_REQUEST) {
    const batch = items.slice(start, start + SLOTS_PER_REQUEST);
    const files = batch.flatMap((i) => [i.full, i.preview]);
    const body = { files: files.map((f) => ({ size: f.file.size, mime: f.mime as never })), ...(opts.forImport ? { forImport: true } : {}) };
    const slots = ok(await api.POST('/v1/media/uploads', { body }));
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const slot = slots[i];
      if (!slot || slot.size !== f.file.size) throw new Error('bad upload slot');
      const res = await f.file.upload(slot.putUrl, {
        httpMethod: 'PUT',
        uploadType: UploadType.BINARY_CONTENT,
        headers: { 'Content-Type': f.mime },
        onProgress: ({ bytesSent }) => onProgress?.((done + bytesSent) / total),
      });
      if (res.status !== 200) throw new Error(`upload failed (${res.status})`);
      done += f.file.size;
      onProgress?.(done / total);
    }
    batch.forEach((item, i) =>
      out.push({
        type: item.type,
        objectKey: slots[2 * i].objectKey,
        previewKey: slots[2 * i + 1].objectKey,
        width: item.full.width,
        height: item.full.height,
        durationMs: item.durationMs,
      }),
    );
  }
  return out;
}

/** Uploads one photo for my profile (a square-ish 1024 px JPEG without metadata); returns its object key. */
export async function uploadAvatar(media: PickedMedia): Promise<string> {
  const photo = await reencodeJpeg(media.uri, media.width, media.height, 1024, 0.85);
  try {
    const [slot] = ok(await api.POST('/v1/media/uploads', { body: { files: [{ size: photo.file.size, mime: 'image/jpeg' }] } }));
    const res = await photo.file.upload(slot.putUrl, { httpMethod: 'PUT', uploadType: UploadType.BINARY_CONTENT, headers: { 'Content-Type': 'image/jpeg' } });
    if (res.status !== 200) throw new Error(`upload failed (${res.status})`);
    return slot.objectKey;
  } finally {
    if (photo.file.exists) photo.file.delete();
  }
}

/**
 * Uploads a recorded voice message (AAC in MP4, PLAN.md "Voice messages") as its attachment: a copy of the recording
 * with any metadata boxes wiped (as for videos), one file, no preview. The recording itself is deleted either way.
 */
export async function uploadVoice(uri: string, durationMs: number): Promise<NewAttachment> {
  const copy = new File(workDir('outbox'), tmpName('m4a'));
  try {
    await new File(uri).copy(copy);
    const { io, close } = fileIO(copy);
    try {
      neutralizeMp4Metadata(io);
    } finally {
      close();
    }
    const [slot] = ok(await api.POST('/v1/media/uploads', { body: { files: [{ size: copy.size, mime: VOICE_MIME }] } }));
    const res = await copy.upload(slot.putUrl, { httpMethod: 'PUT', uploadType: UploadType.BINARY_CONTENT, headers: { 'Content-Type': VOICE_MIME } });
    if (res.status !== 200) throw new Error(`upload failed (${res.status})`);
    return { type: 'audio', objectKey: slot.objectKey, durationMs: Math.round(durationMs) };
  } finally {
    if (copy.exists) copy.delete();
    discardRecording(uri);
  }
}

/** Deletes a recording that won't be sent (binned, too short) or has been copied for upload. */
export function discardRecording(uri: string | null | undefined) {
  if (!uri) return;
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // already gone
  }
}

export function discardPrepared(items: PreparedItem[]) {
  for (const i of items) for (const f of [i.full.file, i.preview.file]) if (f.exists) f.delete();
}

/**
 * Deletes the picker's private copies of the originals (they still carry EXIF/GPS). Only files inside the app cache
 * are touched; the user's gallery is never modified.
 */
export function discardPicked(media: PickedMedia[]) {
  for (const m of media) {
    try {
      if (!m.uri.startsWith(Paths.cache.uri)) continue;
      const f = new File(m.uri);
      if (f.exists) f.delete();
    } catch {
      // already gone
    }
  }
}

/** Removes picked, prepared and cached media files, including the media libraries' own caches (sign-out). */
export function clearMediaCache() {
  for (const name of ['outbox', 'ImagePicker', 'ImageManipulator', 'VideoThumbnails', 'ExpoVideoCache']) {
    const dir = new Directory(Paths.cache, name);
    if (dir.exists) dir.delete();
  }
}
