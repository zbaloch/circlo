/**
 * Runs an import (PLAN.md "Importers", v1.4): each chosen item, newest first, has its photos and videos prepared on
 * this device like any upload (re-encoded, hidden details such as locations removed), uploaded, and sent as one post
 * with its original date and its chosen audience. The download itself is never uploaded. Items already in (this
 * device remembers them, and the server recognises their key anyway) are skipped, so an import can be stopped and
 * started again. Pure apart from what it's given.
 */
import type { Audience } from './addressbook';
import type { ImportItem, ImportMedia } from './import-download';
import type { NewAttachment, PreparedItem } from './media';

/** The networks this app imports from. */
export type ImportSource = 'instagram' | 'facebook' | 'snapchat';
export const IMPORT_SOURCES: ImportSource[] = ['instagram', 'facebook', 'snapchat'];

export type RunDeps = {
  /** A file from the download. */
  read(path: string): Promise<Blob>;
  /** A photo with its overlay drawn on (Snapchat's caption, stickers and drawings), as a JPEG. */
  overlay?(photo: Blob, overlay: Blob): Promise<Blob>;
  prepare(file: Blob, type: 'image' | 'video', path: string): Promise<PreparedItem>;
  upload(items: PreparedItem[]): Promise<NewAttachment[]>;
  /** Sends one imported post; true when it was new, false when the server already had it. */
  create(body: { text: string; audience: Audience; at: string; key: string; media: NewAttachment[] }): Promise<boolean>;
  /** SHA-256 as 64 hex characters. */
  sha256(text: string): Promise<string>;
  /** Keys already imported from this device, and remembering more. */
  done: Set<string>;
  remember(key: string): Promise<void>;
  /** Waits (rate limits); injectable so tests don't. */
  sleep(ms: number): Promise<void>;
};

export type RunProgress = { finished: number; total: number; imported: number; already: number; failed: number };
export type RunResult = RunProgress & {
  /** Stopped because the free storage is full. */
  full: boolean;
  /** Stopped by the person. */
  stopped: boolean;
  /** Photos or videos left out because they couldn't be prepared (an unreadable file, a video whose details can't be removed). */
  leftOut: number;
};

/** The key the server keeps for an item: a SHA-256 of the source and the item's id in the download. */
export const importKey = (deps: Pick<RunDeps, 'sha256'>, source: ImportSource, item: ImportItem) => deps.sha256(`${source}:${item.id}`);

type Coded = { code?: string; status?: number; retryAfter?: number };

const TRIES = 3;
const MAX_WAITS = 10;

export async function runImport(
  source: ImportSource,
  items: ImportItem[],
  audienceOf: (item: ImportItem) => Audience,
  deps: RunDeps,
  onProgress: (p: RunProgress) => void = () => undefined,
  shouldStop: () => boolean = () => false,
): Promise<RunResult> {
  const r: RunResult = { finished: 0, total: items.length, imported: 0, already: 0, failed: 0, full: false, stopped: false, leftOut: 0 };
  for (const item of items) {
    if (shouldStop()) {
      r.stopped = true;
      break;
    }
    const key = await importKey(deps, source, item);
    if (deps.done.has(key)) {
      r.already++;
    } else {
      const outcome = await one(item, key, audienceOf(item), deps, r);
      if (outcome === 'full') {
        r.full = true;
        break;
      }
      if (outcome === 'failed') r.failed++;
      else {
        if (outcome === 'imported') r.imported++;
        else r.already++;
        deps.done.add(key);
        await deps.remember(key);
      }
    }
    r.finished++;
    onProgress({ finished: r.finished, total: r.total, imported: r.imported, already: r.already, failed: r.failed });
  }
  return r;
}

/** The file to prepare: a photo with its overlay drawn on when there is one, else the photo as it is. */
async function withOverlay(m: ImportMedia, deps: RunDeps): Promise<Blob> {
  const file = await deps.read(m.path);
  if (!m.overlay || m.type !== 'image' || !deps.overlay) return file;
  try {
    return await deps.overlay(file, await deps.read(m.overlay));
  } catch {
    return file; // the photo without its caption is better than no photo
  }
}

async function one(item: ImportItem, key: string, audience: Audience, deps: RunDeps, r: RunResult): Promise<'imported' | 'already' | 'failed' | 'full'> {
  const prepared: PreparedItem[] = [];
  for (const m of item.media) {
    try {
      prepared.push(await deps.prepare(await withOverlay(m, deps), m.type, m.path));
    } catch {
      r.leftOut++;
    }
  }
  if (!prepared.length && !item.text) return 'failed';
  let waits = 0;
  for (let attempt = 1; ; attempt++) {
    try {
      const media = await deps.upload(prepared);
      const created = await deps.create({ text: item.text, audience, at: new Date(item.at).toISOString(), key, media });
      return created ? 'imported' : 'already';
    } catch (e) {
      const err = e as Coded;
      if (err.code === 'storage_full') return 'full';
      if (err.code === 'rate_limited' && waits < MAX_WAITS) {
        // A day's upload allowance or a minute's: wait, and it isn't a failed try.
        waits++;
        await deps.sleep(((err.retryAfter ?? 60) + 1) * 1000);
        attempt--;
        continue;
      }
      // A bad answer about this post itself won't change by trying again.
      if (err.status && err.status >= 400 && err.status < 500) return 'failed';
      if (attempt >= TRIES) return 'failed';
      await deps.sleep(2000 * attempt);
    }
  }
}
