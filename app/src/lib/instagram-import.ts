/**
 * Reads someone's own Instagram download (Accounts Center → Download your information, JSON) into the posts Circlo
 * can import (owner 2026-12-04, v1.4; PLAN.md "Importers"). Pure apart from reading the archive; nothing leaves the
 * device here.
 *
 * Only their own content comes across: photos, videos, captions and dates. Other people's comments, likes and tags,
 * locations and the photos' hidden details are never read. Instagram has changed the download's layout over the years,
 * so files are found by name wherever they are (posts_1.json, reels.json, stories.json, close_friends.json, and the
 * older media.json), and each media file by the end of its path.
 */
import type { Archive } from './zip-reader';

export type ImportKind = 'post' | 'reel' | 'story' | 'archived';
export type ImportMedia = { path: string; type: 'image' | 'video'; bytes: number };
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
export type InstagramDownload = {
  /** Newest first. */
  items: ImportItem[];
  /** Instagram usernames of my Close Friends, to invite (shown on this device only, never sent anywhere). */
  closeFriends: string[];
  skipped: Partial<Record<SkipReason, number>>;
  /** False when nothing in the files looks like an Instagram download in JSON (an HTML download, or another file). */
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

type RawMedia = { uri?: string; path?: string; creation_timestamp?: number; taken_at?: string; title?: string; caption?: string };
type RawPost = { media?: RawMedia[]; title?: string; creation_timestamp?: number };

const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);

export async function readInstagram(archive: Archive): Promise<InstagramDownload> {
  const byName = new Map<string, string[]>();
  for (const p of archive.paths) {
    const list = byName.get(base(p)) ?? [];
    list.push(p);
    byName.set(base(p), list);
  }
  /** The archive's path for a uri written in the JSON (relative to the download's top folder, which may be nested). */
  const resolve = (uri: string): string | undefined => {
    const clean = uri.replace(/^\.?\//, '');
    return (byName.get(base(clean)) ?? []).find((p) => p === clean || p.endsWith(`/${clean}`)) ?? (byName.get(base(clean)) ?? [])[0];
  };
  const json = async (pattern: RegExp): Promise<unknown[]> => {
    const out: unknown[] = [];
    for (const p of archive.paths.filter((x) => pattern.test(x)).sort()) {
      try {
        out.push(JSON.parse(await archive.text(p)));
      } catch {
        // A file that isn't JSON (the HTML download has .html files, but be safe): left out.
      }
    }
    return out;
  };

  const skipped: InstagramDownload['skipped'] = {};
  const skip = (why: SkipReason) => {
    skipped[why] = (skipped[why] ?? 0) + 1;
  };
  const items: ImportItem[] = [];
  let found = false;

  const make = (kind: ImportKind, raws: RawMedia[], text: unknown, at: number | undefined) => {
    const media: ImportMedia[] = [];
    for (const m of raws) {
      const uri = m.uri ?? m.path;
      if (!uri) continue;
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
      media.push({ path, type, bytes });
    }
    const first = raws.find((m) => m.uri ?? m.path);
    const when = at ?? first?.creation_timestamp ?? (first?.taken_at ? Date.parse(first.taken_at) / 1000 : undefined);
    if (!media.length || !first || !when || Number.isNaN(when)) return;
    items.push({ id: `${kind}:${first.uri ?? first.path}`, kind, at: Math.round(when * 1000), text: caption(text), media: media.slice(0, MAX_IMPORT_ITEMS) });
  };

  const posts = (raw: unknown, kind: ImportKind) => {
    const list = Array.isArray(raw) ? raw : ((raw as Record<string, unknown>)?.ig_archived_post_media as unknown[]) ?? [];
    for (const p of list as RawPost[]) {
      if (!p?.media?.length) continue;
      found = true;
      // A carousel has its caption and time on the post; a single photo on its only media.
      make(kind, p.media, p.title ?? p.media[0]?.title, p.creation_timestamp ?? p.media[0]?.creation_timestamp);
    }
  };
  for (const raw of await json(/(^|\/)posts_\d+\.json$/)) posts(raw, 'post');
  for (const raw of await json(/(^|\/)archived_posts\.json$/)) posts(raw, 'archived');
  for (const raw of await json(/(^|\/)reels\.json$/)) {
    for (const r of ((raw as { ig_reels_media?: RawPost[] })?.ig_reels_media ?? [])) {
      if (!r?.media?.length) continue;
      found = true;
      make('reel', r.media, r.title ?? r.media[0]?.title, r.creation_timestamp ?? r.media[0]?.creation_timestamp);
    }
  }
  for (const raw of await json(/(^|\/)stories\.json$/)) {
    for (const s of ((raw as { ig_stories?: RawMedia[] })?.ig_stories ?? [])) {
      found = true;
      make('story', [s], s.title, s.creation_timestamp);
    }
  }
  // Downloads from before 2020: one media.json with photos, videos and stories.
  for (const raw of await json(/(^|\/)media\.json$/)) {
    const old = raw as { photos?: RawMedia[]; videos?: RawMedia[]; stories?: RawMedia[] };
    for (const [list, kind] of [[old.photos, 'post'], [old.videos, 'post'], [old.stories, 'story']] as const) {
      for (const m of list ?? []) {
        found = true;
        make(kind, [m], m.caption, m.taken_at ? Date.parse(m.taken_at) / 1000 : undefined);
      }
    }
  }

  const closeFriends: string[] = [];
  for (const raw of await json(/(^|\/)close_friends\.json$/)) {
    for (const r of ((raw as { relationships_close_friends?: { title?: string; string_list_data?: { value?: string; href?: string }[] }[] })
      ?.relationships_close_friends ?? [])) {
      const d = r.string_list_data?.[0];
      const name = d?.value || r.title || d?.href?.replace(/\/+$/, '').split('/').pop();
      if (name && !closeFriends.includes(name)) closeFriends.push(name);
    }
  }

  // The same item can be listed twice (posts_1 and posts_2 overlap in some downloads): kept once.
  const seen = new Set<string>();
  const unique = items.filter((i) => !seen.has(i.id) && !!seen.add(i.id));
  unique.sort((a, b) => b.at - a.at);
  return { items: unique, closeFriends, skipped, found };
}
