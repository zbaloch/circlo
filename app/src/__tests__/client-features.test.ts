import { CLIENT_FEATURES } from '@/api/client';

// The server only rings group calls on, and lets them be started from, apps that say they know them; 1.2 apps don't.
describe('what the app tells the server it understands', () => {
  it('includes Shelf, dropped items and group calls', () => {
    const features = CLIENT_FEATURES.split(',');
    expect(features).toEqual(expect.arrayContaining(['shelf', 'dropped', 'groupcalls']));
  });
});
