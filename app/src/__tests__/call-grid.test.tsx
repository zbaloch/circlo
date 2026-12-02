import { render, screen } from '@testing-library/react-native';

import { CallGrid, tileClass } from '@/components/call-grid';
import type { CallMember } from '@/lib/calls';

// A group call's screen (owner 2026-12-02, up to six on a call): the others as tiles.
jest.mock('@/components/call-video', () => {
  const { Text } = jest.requireActual('react-native');
  return { CallVideo: () => <Text>picture</Text>, CallSound: () => null };
});

const stream = (video: boolean) => ({ getTracks: () => [], getAudioTracks: () => [], getVideoTracks: () => (video ? [{ kind: 'video' }] : []), addTrack: jest.fn(), removeTrack: jest.fn() });
const member = (userId: string, extra: Partial<CallMember> = {}): CallMember => ({ userId, name: userId.toUpperCase(), stream: null, camera: false, connected: true, ...extra });

describe('a group call’s tiles', () => {
  it('fill the screen, share it, then make a grid', () => {
    expect(tileClass(1)).toBe('h-full w-full');
    expect(tileClass(2)).toBe('h-1/2 w-full');
    expect(tileClass(3)).toBe('h-1/2 w-1/2');
    expect(tileClass(4)).toBe('h-1/2 w-1/2');
    expect(tileClass(5)).toBe('h-1/3 w-1/2');
  });

  it('show each one’s picture when their camera is on, otherwise their name; “Connecting…” until they’re through', async () => {
    await render(
      <CallGrid
        people={[
          member('ana', { camera: true, stream: stream(true) as never }),
          member('ben', { camera: true, stream: stream(false) as never }),
          member('cy', { connected: false }),
        ]}
      />,
    );
    expect(screen.getAllByTestId('call-tile')).toHaveLength(3);
    expect(screen.getAllByText('picture')).toHaveLength(1);
    expect(screen.getByText('ANA')).toBeTruthy();
    expect(screen.getByText('BEN')).toBeTruthy();
    expect(screen.getAllByText('Connecting…')).toHaveLength(1);
  });
});
