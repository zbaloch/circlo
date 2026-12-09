import { CLIENT_FEATURES } from '@/api/client';

// The server only rings group calls on, and lets them be started from, apps that say they know them; 1.2 apps don't.
// Albums (v1.4): imported posts with more than 4 photos, or photos and videos together, come whole only to apps that say so.
// Bookmarks (owner 2026-12-09): only apps that say so get bookmarks on a Shelf, or may save them.
describe('what the app tells the server it understands', () => {
  it('includes Shelf, dropped items, group calls, albums and bookmarks', () => {
    const features = CLIENT_FEATURES.split(',');
    expect(features).toEqual(expect.arrayContaining(['shelf', 'dropped', 'groupcalls', 'albums', 'bookmarks']));
  });
});
