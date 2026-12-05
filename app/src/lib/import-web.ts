/**
 * The importer's ties to the browser and the server (v1.4, web app first: people download these archives on a
 * computer). Everything about the download stays on this device; only the chosen posts' prepared photos and videos
 * (hidden details removed, as for any upload) and their text, date and audience are sent.
 */
import * as DocumentPicker from 'expo-document-picker';

import { api, ok } from '@/api/client';
import { IMPORT_SOURCES, type ImportSource, type RunDeps } from './import-run';
import { apiAudience } from './circles';
import type { NewAttachment } from './media';
import { prepare, upload } from './media';
import { getItem, setItem } from './storage';
import { openArchive, type Archive } from './zip-reader';

/** The free storage an import may fill (the server's UploadController.IMPORT_FREE_BYTES, owner 2026-12-04). */
export const IMPORT_FREE_BYTES = 5 * 1024 ** 3;

/** Lets the person pick their download: one zip, or all the parts of a big one. Null when they cancel. */
export async function pickDownload(): Promise<Archive | null> {
  const picked = await DocumentPicker.getDocumentAsync({ type: ['application/zip', 'application/x-zip-compressed', '.zip'], multiple: true });
  const files = picked.canceled ? [] : picked.assets.map((a) => a.file).filter((f): f is File => !!f);
  return files.length ? openArchive(files) : null;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const doneKey = (userId: string, source: ImportSource) => `circlo.import.${userId}.${source}`;

export async function loadDone(userId: string, source: ImportSource): Promise<Set<string>> {
  try {
    return new Set(JSON.parse((await getItem(doneKey(userId, source))) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
}

/** Forgets what this device imported (after "Remove everything"), so it can be imported again. */
export async function forgetDone(userId: string, source: ImportSource): Promise<void> {
  await setItem(doneKey(userId, source), '[]');
}

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4', mov: 'video/quicktime' };

/**
 * Draws Snapchat's overlay (the caption, stickers and drawings, a transparent picture) over the photo, stretched to
 * it, and gives a JPEG; `lib/media` then re-encodes it like any photo. The browser's own decoder, nothing uploaded.
 */
async function drawOverlay(photo: Blob, overlay: Blob): Promise<Blob> {
  const [base, top] = await Promise.all([createImageBitmap(photo), createImageBitmap(overlay)]);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = base.width;
    canvas.height = base.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.drawImage(base, 0, 0);
    ctx.drawImage(top, 0, 0, base.width, base.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('no image'))), 'image/jpeg', 0.95));
  } finally {
    base.close();
    top.close();
  }
}

/** What a run needs, in the browser. */
export function browserDeps(archive: Archive, userId: string, source: ImportSource, done: Set<string>): RunDeps {
  return {
    read: (path) => archive.blob(path),
    overlay: drawOverlay,
    prepare: async (file, type, path) => {
      const mimeType = MIME[path.slice(path.lastIndexOf('.') + 1).toLowerCase()];
      const uri = URL.createObjectURL(new Blob([file], { type: mimeType }));
      try {
        return await prepare({ uri, type, width: 0, height: 0, mimeType });
      } finally {
        URL.revokeObjectURL(uri);
      }
    },
    upload: (items) => upload(items, undefined, { forImport: true }),
    create: async (body) => {
      const { media, audience, ...rest } = body;
      const res = await api.POST('/v1/imports/{source}/posts', {
        params: { path: { source } },
        body: { ...rest, audience: apiAudience(audience), media: media as NewAttachment[] },
      });
      ok(res);
      return res.response.status === 201;
    },
    sha256,
    done,
    remember: async () => {
      await setItem(doneKey(userId, source), JSON.stringify([...done]));
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}

export type ImportSummary = { source: ImportSource; posts: number };

export async function fetchImports(): Promise<ImportSummary[]> {
  return ok(await api.GET('/v1/imports')).filter((s): s is ImportSummary => IMPORT_SOURCES.includes(s.source as ImportSource));
}

/** Deletes every post I imported from this network; returns how many. */
export async function removeImported(userId: string, source: ImportSource): Promise<number> {
  const { removed } = ok(await api.DELETE('/v1/imports/{source}', { params: { path: { source } } }));
  await forgetDone(userId, source);
  return removed;
}
