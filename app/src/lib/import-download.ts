/**
 * What every importer reads a download into (PLAN.md "Importers", v1.4), and the parts the networks' readers share:
 * Meta's escaped text, captions cut to Circlo's limit, and finding the photos and videos a download's JSON names.
 * Pure apart from reading the archive; nothing leaves the device here.
 */
import type { Archive } from './zip-reader';

/**
 * Instagram: posts, reels, stories, archived posts. Facebook: posts, albums (photos in an album that weren't in a
 * post), other (videos and loose photos that weren't in a post), stories. Snapchat: saved Memories.
 */
export type ImportKind = 'post' | 'reel' | 'story' | 'archived' | 'album' | 'other' | 'memory';
/** `overlay`: a picture drawn onto the photo before it's prepared (Snapchat keeps a caption and stickers apart). */
export type ImportMedia = { path: string; type: 'image' | 'video'; bytes: number; overlay?: string };
export type ImportItem = {
  /** Stable within the download (the kind and its first file), so the same item is recognised when imported again. */
  id: string;
  kind: ImportKind;
  /** The original time, in ms. */
  at: number;
  text: string;
  media: ImportMedia[];
};
export type SkipReason = 'unsupported' | 'missing' | 'tooBig';
export type ImportDownload = {
  /** Newest first. */
  items: ImportItem[];
  /** People to invite (Instagram's Close Friends, Facebook and Snapchat friends): shown on this device only, never sent anywhere. */
  friends: string[];
  skipped: Partial<Record<SkipReason, number>>;
  /** False when nothing in the files looks like this network's download in JSON (an HTML download, or another file). */
  found: boolean;
};

/** The server's limits for an imported post. */
export const MAX_IMPORT_ITEMS = 20;
export const MAX_IMPORT_CHARS = 5000;
const MAX_VIDEO_BYTES = 512 * 1024 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

const IMAGE = /\.(jpe?g|png|webp|gif)$/i;
const VIDEO = /\.(mp4|mov)$/i;

/**
 * Meta writes text as UTF-8 bytes each escaped as a character ("Ã©" for "é"). Undoes that when the text is all such
 * characters and decodes as UTF-8; anything else is left as it is.
 */
export function fixMetaText(s: string): string {
  if (!/[\u0080-ÿ]/.test(s) || /[^\u0000-ÿ]/.test(s)) return s;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0)));
  } catch {
    return s;
  }
}

/** A caption as Circlo keeps it: decoded, trimmed, and cut at 5,000 characters with "…". */
export function caption(raw: unknown): string {
  const text = typeof raw === 'string' ? fixMetaText(raw).trim() : '';
  const chars = [...text];
  return chars.length > MAX_IMPORT_CHARS ? `${chars.slice(0, MAX_IMPORT_CHARS - 1).join('').trimEnd()}…` : text;
}

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);

/** A reader's toolkit for one download: its JSON files, its media, and the items collected so far. */
export function collector(archive: Archive) {
  const byName = new Map<string, string[]>();
  for (const p of archive.paths) {
    const list = byName.get(base(p)) ?? [];
    list.push(p);
    byName.set(base(p), list);
  }
  const skipped: ImportDownload['skipped'] = {};
  const skip = (why: SkipReason) => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };
  const items: ImportItem[] = [];
  /** The archive's path for a uri written in the JSON (relative to the download's top folder, which may be nested). */
  const resolve = (uri: string): string | undefined => {
    const clean = uri.replace(/^\.?\//, '');
    const named = byName.get(base(clean)) ?? [];
    return named.find((p) => p === clean || p.endsWith(`/${clean}`)) ?? named[0];
  };

  return {
    resolve,
    /** Counts something left out (a file the JSON lists that isn't in the picked parts, say). */
    skip,

    /** Every JSON file whose path matches, parsed, in path order. Files that aren't JSON are left out. */
    async json(pattern: RegExp): Promise<unknown[]> {
      const out: unknown[] = [];
      for (const p of archive.paths.filter((x) => pattern.test(x)).sort()) {
        try {
          out.push(JSON.parse(await archive.text(p)));
        } catch {
          // The HTML download has .html files, but be safe.
        }
      }
      return out;
    },

    /** The photos and videos Circlo can import among these uris; the rest are counted as skipped. */
    media(uris: string[]): ImportMedia[] {
      const out: ImportMedia[] = [];
      for (const uri of uris) {
        const type = IMAGE.test(uri) ? 'image' : VIDEO.test(uri) ? 'video' : null;
        if (!type) {
          skip('unsupported'); // HEIC, or a file Circlo can't show
          continue;
        }
        const path = resolve(uri);
        if (!path) {
          skip('missing'); // not in the parts that were picked
          continue;
        }
        const bytes = archive.size(path);
        if (bytes > (type === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) {
          skip('tooBig');
          continue;
        }
        out.push({ path, type, bytes });
      }
      return out;
    },

    /**
     * Adds an item, if it has a date and something to show. More than 20 photos and videos become several posts of
     * up to 20 each (the first keeps `id`, the next are `id#2`, `id#3`…), each with the text.
     */
    add(item: { id: string; kind: ImportKind; at: number | undefined; text: unknown; media: ImportMedia[] }) {
      const text = caption(item.text);
      if (!item.at || Number.isNaN(item.at) || (!item.media.length && !text)) return;
      const at = Math.round(item.at * 1000);
      if (item.media.length <= MAX_IMPORT_ITEMS) {
        items.push({ id: item.id, kind: item.kind, at, text, media: item.media });
        return;
      }
      for (let i = 0; i < item.media.length; i += MAX_IMPORT_ITEMS) {
        const n = i / MAX_IMPORT_ITEMS + 1;
        items.push({ id: n === 1 ? item.id : `${item.id}#${n}`, kind: item.kind, at, text, media: item.media.slice(i, i + MAX_IMPORT_ITEMS) });
      }
    },

    /** The download: each item once (some downloads list one twice), newest first. */
    result(friends: string[], found: boolean): ImportDownload {
      const seen = new Set<string>();
      const unique = items.filter((i) => !seen.has(i.id) && !!seen.add(i.id));
      unique.sort((a, b) => b.at - a.at);
      return { items: unique, friends, skipped, found };
    },
  };
}
