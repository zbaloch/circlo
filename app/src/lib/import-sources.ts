/**
 * What the import screen says and does for each network (PLAN.md "Importers", v1.4): its name, where its download is
 * asked for, the steps to get it, the kinds of things in it, and how its download is read. Meta makes the download
 * page hard to find (owner 2026-12-05), so the screen links straight to it and spells out every step, in the words of
 * both versions of Meta's page ("Create export" is newer, "Download or transfer information" older).
 */
import { readFacebook } from './facebook-import';
import type { ImportDownload, ImportKind } from './import-download';
import type { ImportSource } from './import-run';
import { readInstagram } from './instagram-import';
import { readSnapchat } from './snapchat-import';
import type { Archive } from './zip-reader';

export type ImportSourceInfo = {
  source: ImportSource;
  /** "Instagram". */
  name: string;
  /** The network's own "Download your information" page; signed out, it asks to sign in first and then opens it. */
  downloadPage: string;
  /** What that page is called there: "Download your information page". */
  pageName: string;
  /** The steps after opening that page, up to choosing the files here. */
  steps: string[];
  /** What comes across, in one sentence, for the start of the screen. */
  intro: string;
  /** On a phone: what to choose when asking for the download now. */
  askNow: string;
  /** When the picked files aren't a download this can read. */
  notFound: string;
  /** Kinds in the order the review lists them, and a line under those that need one. */
  kinds: ImportKind[];
  kindNotes: Partial<Record<ImportKind, string>>;
  read(archive: Archive): Promise<ImportDownload>;
  /** The people to invite at the end, from the download. */
  friends: { title: string; note: string; show(name: string): string };
};

const steps = (name: string, account: string, include: string) => [
  `Tap Create export (on some accounts it’s called Download or transfer information), then choose ${account}.`,
  'Choose Export to device (or Download to device).',
  `When it asks what to include, choose the specific types of information (Customize information on some accounts) and tick ${include}. Including everything works too, it just takes longer.`,
  'Set Date range: All time, Format: JSON (not HTML), Media quality: High. Then tap Start export (or Create files).',
  `${name} emails you when it’s ready, from a few minutes to a couple of days. Open the same page again and download every part (they stay there for 4 days).`,
];

const STORIES_NOTE = 'Off to begin with: stories were meant to disappear.';

const META = (name: string) => ({
  pageName: 'Download your information page',
  askNow: 'choose Format: JSON and Date range: All time',
  notFound: `That doesn’t look like your ${name} download in JSON. On ${name}, ask for your information again with Format: JSON, then choose all the zip files it gives you.`,
});

export const IMPORT_SOURCE_INFO: Record<ImportSource, ImportSourceInfo> = {
  instagram: {
    source: 'instagram',
    name: 'Instagram',
    downloadPage: 'https://accountscenter.instagram.com/info_and_permissions/dyi/',
    ...META('Instagram'),
    steps: steps('Instagram', 'your Instagram account', 'Posts, Stories and Reels (and Followers and following, to see your Close Friends here)'),
    intro: 'Bring your own Instagram posts into Circlo: photos, videos, captions and dates.',
    kinds: ['post', 'reel', 'story', 'archived'],
    kindNotes: { story: STORIES_NOTE, archived: 'Posts you hid from your profile. They come in as Only me unless you choose otherwise.' },
    read: readInstagram,
    friends: {
      title: 'Invite your Close Friends',
      note: 'From your download, shown only here. Send them your invite link on Instagram so you can share with them on Circlo.',
      show: (name) => `@${name}`,
    },
  },
  facebook: {
    source: 'facebook',
    name: 'Facebook',
    downloadPage: 'https://accountscenter.facebook.com/info_and_permissions/dyi/',
    ...META('Facebook'),
    steps: steps('Facebook', 'your Facebook profile', 'Posts (it has your photos, videos and albums) and Friends and followers (to see your friends here)'),
    intro: 'Bring your own Facebook posts into Circlo: what you wrote, your photos, videos and albums, and their dates.',
    kinds: ['post', 'album', 'other', 'story'],
    kindNotes: {
      album: 'Photos in albums you made that weren’t in a post, up to 20 to a post, with the album’s name.',
      other: 'Photos and videos you uploaded that weren’t in a post, such as profile pictures.',
      story: STORIES_NOTE,
    },
    read: readFacebook,
    friends: {
      title: 'Invite your Facebook friends',
      note: 'From your download, shown only here. Send your invite link to the ones you’d like on Circlo, on Facebook or however you keep in touch.',
      show: (name) => name,
    },
  },
  // Snapchat (owner 2026-12-05): saved Memories. Without "Export your Memories" the download only links to them.
  snapchat: {
    source: 'snapchat',
    name: 'Snapchat',
    downloadPage: 'https://accounts.snapchat.com/accounts/downloadmydata',
    pageName: 'My Data page',
    steps: [
      'Tick Export your Memories (that puts the photos and videos themselves in the download), and Export JSON Files if it’s there.',
      'Where it asks what to include, tick Memories (and Friends, to see your friends here). Including everything works too, it just takes longer.',
      'Choose All time for the dates, then tap Submit (or Next).',
      'Snapchat emails you when it’s ready, from a few hours to a few days. Open the same page again (See exports) and download every part.',
    ],
    intro: 'Bring your saved Snapchat Memories into Circlo: photos, with their captions and stickers, and videos.',
    askNow: 'tick Export your Memories and choose All time',
    notFound: 'That doesn’t look like your Snapchat download with your Memories in it. On Snapchat, ask for your data again with Export your Memories ticked, then choose all the zip files it gives you.',
    kinds: ['memory'],
    kindNotes: { memory: 'Photos and videos you saved. A video’s caption and stickers are left out.' },
    read: readSnapchat,
    friends: {
      title: 'Invite your Snapchat friends',
      note: 'From your download, shown only here. Send your invite link to the ones you’d like on Circlo, on Snapchat or however you keep in touch.',
      show: (name) => name,
    },
  },
};
