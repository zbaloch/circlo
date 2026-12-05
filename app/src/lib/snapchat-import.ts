/**
 * Reads someone's own Snapchat download (accounts.snapchat.com → My Data, with "Export your Memories") into the posts
 * Circlo can import (owner 2026-12-05, v1.4; PLAN.md "Importers"). Pure apart from reading the archive; nothing leaves
 * the device.
 *
 * What comes across, all of it the person's own:
 * - **Memories**: the photos and videos in the download's memories folder, one to a post, at the time
 *   json/memories_history.json gives for them (matched by the media id in its links), else at noon on the date in
 *   the file's name. A photo's caption, stickers and drawings come as a separate `-overlay.png`: it's drawn onto the
 *   photo before upload. A video's overlay is left out (re-encoding video in the browser is too slow).
 * - Friends' names (json/friends.json, "Friends" only), to invite, on this device only.
 *
 * Left out (rule 1): snaps and media in chats, stories other people posted, and locations (the JSON's "Location" is
 * never read). A download asked for without "Export your Memories" lists them only as links to Snapchat, which a
 * browser can't fetch: it isn't `found`, so the screen asks for the download again with the Memories in it.
 */
import { collector, type ImportDownload } from './import-download';
import type { Archive } from './zip-reader';

type SavedMedia = Record<string, unknown>;

/** A file in a memories folder: "2024-05-01_<id>-main.jpg", "…-overlay.png", or older "2019-06-01_<id>.jpg". */
const MEMORY = /(?:^|\/)memories\/((\d{4}-\d{2}-\d{2})_([^/]+?))(?:-(main|overlay))?\.([a-z0-9]+)$/i;

/** "2024-05-01 18:22:10 UTC" as ms, or undefined. */
function snapTime(raw: unknown): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const ms = Date.parse(raw.trim().replace(' UTC', 'Z').replace(' ', 'T'));
  return Number.isNaN(ms) ? undefined : ms;
}

/** The media id ("mid") in any of a Saved Media entry's links, lower-cased. */
function midOf(entry: SavedMedia): string | undefined {
  for (const v of Object.values(entry)) {
    if (typeof v !== 'string') continue;
    const m = /[?&]mid=([^&]+)/.exec(v);
    if (m) return decodeURIComponent(m[1]).toLowerCase();
  }
  return undefined;
}

export async function readSnapchat(archive: Archive): Promise<ImportDownload> {
  const c = collector(archive);

  // When each Memory was saved, by its media id.
  const times = new Map<string, number>();
  let listed = 0;
  for (const raw of await c.json(/(^|\/)memories_history\.json$/i)) {
    const saved = (raw as { 'Saved Media'?: unknown })?.['Saved Media'];
    if (!Array.isArray(saved)) continue;
    for (const entry of saved as SavedMedia[]) {
      listed++;
      const mid = entry && typeof entry === 'object' ? midOf(entry) : undefined;
      const at = snapTime(entry?.Date);
      if (mid && at) times.set(mid, at);
    }
  }

  // The Memories themselves, each with its overlay if it has one.
  const memories = new Map<string, { date: string; id: string; main?: string; overlay?: string }>();
  for (const path of archive.paths) {
    const m = MEMORY.exec(path);
    if (!m) continue;
    const [, , date, id, part] = m;
    const key = `${date}_${id}`.toLowerCase();
    const memory = memories.get(key) ?? { date, id };
    if (part?.toLowerCase() === 'overlay') memory.overlay = path;
    else memory.main = path;
    memories.set(key, memory);
  }

  let matched = 0;
  for (const [key, memory] of memories) {
    if (!memory.main) continue;
    const listedAt = times.get(memory.id.toLowerCase());
    if (listedAt) matched++;
    const at = listedAt ?? Date.parse(`${memory.date}T12:00:00Z`);
    const media = c.media([memory.main]).map((x) => (x.type === 'image' && memory.overlay ? { ...x, overlay: memory.overlay } : x));
    c.add({ id: `memory:${key}`, kind: 'memory', at: at / 1000, text: '', media });
  }
  // Listed in the JSON but not in the zips that were picked.
  for (let i = matched; i < listed && memories.size; i++) c.skip('missing');

  const friends: string[] = [];
  for (const raw of await c.json(/(^|\/)friends\.json$/i)) {
    const list = (raw as { Friends?: unknown })?.Friends;
    if (!Array.isArray(list)) continue;
    for (const f of list as Record<string, unknown>[]) {
      const name = [f?.['Display Name'], f?.Username].find((x): x is string => typeof x === 'string' && !!x.trim());
      if (name) friends.push(name.trim());
    }
  }

  return c.result(friends, [...memories.values()].some((m) => m.main));
}
