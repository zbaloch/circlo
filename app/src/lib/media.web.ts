/**
 * Photos and videos in the web app. Photos are re-drawn on a canvas and saved as JPEG, which keeps none of the
 * original's EXIF/GPS data; an animated GIF keeps its frames and loses its comments and embedded data such as XMP
 * (lib/strip-metadata). A video is read into memory and loses its metadata as on the phones: an MP4/MOV's udta/meta
 * boxes and top-level uuid boxes (location, device, XMP) become zero-filled 'free' boxes, and a WebM's Tags,
 * Attachments and title become Void elements, all in place so sizes and offsets are unchanged; the cleaned copy is what's
 * uploaded, and a video that can't be read through isn't uploaded at all. Its poster frame is taken in the browser.
 * Files go straight to storage with presigned PUTs locked to their size and type.
 */
import { api, ok } from '@/api/client';
import type { components } from '@/api/schema';

import {
  gifHasMetadata,
  isGif,
  memoryBoxIO,
  mp4HasMetadata,
  neutralizeMp4Metadata,
  neutralizeWebmMetadata,
  stripGifMetadata,
  webmHasMetadata,
} from './strip-metadata';

export const MAX_IMAGES = 4;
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

export type Attachment = components['schemas']['Attachment'];
export type NewAttachment = components['schemas']['NewAttachment'];
export type PickedMedia = { uri: string; type: 'image' | 'video'; width: number; height: number; durationMs?: number; mimeType?: string };

type Prepared = { blob: Blob; mime: string; width: number; height: number };
export type PreparedItem = { type: 'image' | 'video'; full: Prepared; preview: Prepared; durationMs: number };

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Couldn’t read that photo.'));
    img.src = src;
  });
}

/** Draws a frame or image onto a canvas at most `edge` px on the long side and encodes it as JPEG. */
function toJpeg(source: CanvasImageSource, width: number, height: number, edge: number, quality: number): Promise<Prepared> {
  const scale = Math.min(1, edge / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(source, 0, 0, w, h);
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve({ blob, mime: 'image/jpeg', width: w, height: h }) : reject(new Error('encode failed'))), 'image/jpeg', quality),
  );
}

function posterFrame(src: string): Promise<{ frame: Prepared; width: number; height: number; durationMs: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadeddata = () => {
      video.currentTime = Math.min(0.1, video.duration || 0);
    };
    video.onseeked = () => {
      toJpeg(video, video.videoWidth, video.videoHeight, POSTER_EDGE, 0.8).then(
        (frame) => resolve({ frame, width: video.videoWidth, height: video.videoHeight, durationMs: Math.round((video.duration || 0) * 1000) }),
        reject,
      );
    };
    video.onerror = () => reject(new Error('Couldn’t read that video.'));
    video.src = src;
  });
}

/**
 * Removes a video's metadata in place (MP4/MOV by `mime`, else WebM), or throws a message for the person if it can't be
 * done or checked, so a video is never uploaded with its location.
 */
export function stripVideoMetadata(bytes: Uint8Array, mime: string): void {
  try {
    if (mime === 'video/webm') {
      neutralizeWebmMetadata(bytes);
      if (webmHasMetadata(bytes)) throw new Error('metadata left');
    } else {
      const io = memoryBoxIO(bytes);
      neutralizeMp4Metadata(io);
      if (mp4HasMetadata(io)) throw new Error('metadata left');
    }
  } catch {
    throw new Error('Couldn’t remove this video’s hidden details, such as where it was filmed, so it wasn’t added. Try saving it again as an MP4.');
  }
}

export async function prepare(media: PickedMedia): Promise<PreparedItem> {
  if (media.type === 'image') {
    if (looksLikeGif(media)) {
      const bytes = new Uint8Array(await (await (await fetch(media.uri)).blob()).arrayBuffer());
      if (isGif(bytes)) {
        if (bytes.length > MAX_GIF_BYTES) throw new Error('GIFs can be up to 25 MB.');
        const clean = stripGifMetadata(bytes);
        if (gifHasMetadata(clean)) throw new Error('metadata removal failed');
        const img = await loadImage(media.uri);
        const preview = await toJpeg(img, img.naturalWidth, img.naturalHeight, THUMB_EDGE, 0.7);
        const full = { blob: new Blob([clean], { type: 'image/gif' }), mime: 'image/gif', width: img.naturalWidth, height: img.naturalHeight };
        return { type: 'image', full, preview, durationMs: 0 };
      }
    }
    const img = await loadImage(media.uri);
    const full = await toJpeg(img, img.naturalWidth, img.naturalHeight, FULL_EDGE, 0.85);
    const preview = await toJpeg(img, img.naturalWidth, img.naturalHeight, THUMB_EDGE, 0.7);
    return { type: 'image', full, preview, durationMs: 0 };
  }
  const picked = await (await fetch(media.uri)).blob();
  const mime = picked.type || media.mimeType || 'video/mp4';
  if (!/^video\/(mp4|quicktime|webm)$/.test(mime)) throw new Error('Only MP4, MOV and WebM videos are supported.');
  const bytes = new Uint8Array(await picked.arrayBuffer()); // a copy: the picked file itself is never changed
  stripVideoMetadata(bytes, mime);
  const blob = new Blob([bytes], { type: mime });
  const { frame, width, height, durationMs } = await posterFrame(media.uri);
  return { type: 'video', full: { blob, mime, width, height }, preview: frame, durationMs };
}

function put(url: string, file: Prepared, onProgress: (sent: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', file.mime);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => (xhr.status === 200 ? resolve() : reject(new Error(`upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('upload failed'));
    xhr.send(file.blob);
  });
}

/** How many items one request for upload slots may cover (the server takes 8 files: 4 items with their previews). */
const SLOTS_PER_REQUEST = 4;

/**
 * Uploads prepared items, asking for slots 4 items at a time (an imported post may have 20). `forImport`: files for an
 * imported post, which the server checks against the free storage (413 `storage_full`).
 */
export async function upload(items: PreparedItem[], onProgress?: (fraction: number) => void, opts: { forImport?: boolean } = {}): Promise<NewAttachment[]> {
  if (items.length === 0) return [];
  const total = items.reduce((a, i) => a + i.full.blob.size + i.preview.blob.size, 0);
  let done = 0;
  const out: NewAttachment[] = [];
  for (let start = 0; start < items.length; start += SLOTS_PER_REQUEST) {
    const batch = items.slice(start, start + SLOTS_PER_REQUEST);
    const files = batch.flatMap((i) => [i.full, i.preview]);
    const body = { files: files.map((f) => ({ size: f.blob.size, mime: f.mime as never })), ...(opts.forImport ? { forImport: true } : {}) };
    const slots = ok(await api.POST('/v1/media/uploads', { body }));
    for (let i = 0; i < files.length; i++) {
      await put(slots[i].putUrl, files[i], (sent) => onProgress?.((done + sent) / total));
      done += files[i].blob.size;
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

export async function uploadAvatar(media: PickedMedia): Promise<string> {
  const img = await loadImage(media.uri);
  const photo = await toJpeg(img, img.naturalWidth, img.naturalHeight, 1024, 0.85);
  const [slot] = ok(await api.POST('/v1/media/uploads', { body: { files: [{ size: photo.blob.size, mime: 'image/jpeg' }] } }));
  await put(slot.putUrl, photo, () => undefined);
  return slot.objectKey;
}

/** Uploads a voice message recorded in the browser (MediaRecorder, `audio/mp4`): one file, no preview. */
export async function uploadVoice(uri: string, durationMs: number): Promise<NewAttachment> {
  try {
    const blob = await (await fetch(uri)).blob();
    const [slot] = ok(await api.POST('/v1/media/uploads', { body: { files: [{ size: blob.size, mime: VOICE_MIME }] } }));
    await put(slot.putUrl, { blob, mime: VOICE_MIME, width: 0, height: 0 }, () => undefined);
    return { type: 'audio', objectKey: slot.objectKey, durationMs: Math.round(durationMs) };
  } finally {
    discardRecording(uri);
  }
}

/** Lets go of a recording that won't be sent, or has been uploaded. */
export function discardRecording(uri: string | null | undefined) {
  if (uri?.startsWith('blob:')) URL.revokeObjectURL(uri);
}

export function discardPrepared(_items: PreparedItem[]) {
  // Blobs are garbage-collected.
}

export function discardPicked(media: PickedMedia[]) {
  for (const m of media) if (m.uri.startsWith('blob:')) URL.revokeObjectURL(m.uri);
}

export function clearMediaCache() {
  // Nothing is written to disk in the browser.
}
