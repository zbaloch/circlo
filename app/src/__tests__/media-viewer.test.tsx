import { act, fireEvent, render, screen } from '@testing-library/react-native';

import ViewerScreen from '@/app/viewer';
import { openViewer } from '@/lib/feed-store';

// Owner 2026-12-11: the Media grid's viewer slid through the photos only. Videos are pages of it too: the one on screen
// plays there, with its own controls; the others show their poster until I reach them.

type Listener = (payload?: unknown) => void;
const mockPlayers: { source: string; play: jest.Mock; pause: jest.Mock }[] = [];
jest.mock('expo-video', () => {
  const React = jest.requireActual('react');
  return {
    useVideoPlayer: (source: string, setup?: (p: unknown) => void) => {
      const ref = React.useRef(null);
      if (!ref.current) {
        const listeners: Record<string, Listener[]> = {};
        const p = {
          source,
          currentTime: 0,
          duration: 0,
          playing: false,
          muted: false,
          status: 'loading',
          play: jest.fn(() => {
            p.playing = true;
          }),
          pause: jest.fn(),
          replay: jest.fn(),
          addListener: (event: string, l: Listener) => {
            (listeners[event] ??= []).push(l);
            return { remove: () => listeners[event].splice(listeners[event].indexOf(l), 1) };
          },
        };
        setup?.(p);
        mockPlayers.push(p);
        ref.current = p;
      }
      return ref.current;
    },
    VideoView: () => null,
  };
});
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), back: jest.fn() } }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  useSharedValue: (v: number) => ({ value: v }),
  useAnimatedStyle: () => ({}),
  withTiming: (v: number) => v,
  runOnJS: (fn: unknown) => fn,
}));
jest.mock('react-native-gesture-handler', () => {
  const chain: object = new Proxy({}, { get: () => () => chain });
  return {
    Gesture: new Proxy({}, { get: () => () => chain }),
    GestureDetector: ({ children }: { children: unknown }) => children,
  };
});

const img = (k: string) => ({ type: 'image' as const, mime: 'image/jpeg', width: 1, height: 1, durationMs: 0, objectKey: k, url: `https://m.test/${k}`, previewKey: null as string | null, previewUrl: null as string | null });
const vid = (k: string) => ({ ...img(k), type: 'video' as const, mime: 'video/mp4', durationMs: 65_000, previewKey: `${k}-p`, previewUrl: `https://m.test/${k}-p` });
const WIDTH = 400;

async function open(index: number) {
  openViewer([img('a'), vid('b'), img('c'), vid('d')], index);
  await render(<ViewerScreen />);
  await fireEvent(screen.getByTestId('viewer'), 'layout', { nativeEvent: { layout: { width: WIDTH, height: 800 } } });
}
const list = () => screen.getByTestId('viewer-pages');
const slideTo = (page: number) => fireEvent.scroll(list(), { nativeEvent: { contentOffset: { x: page * WIDTH, y: 0 } } });

beforeEach(() => {
  mockPlayers.length = 0;
});

describe('the media viewer', () => {
  it('plays a video opened from the grid, among the photos, with one Close button', async () => {
    await open(1);
    expect(screen.getByText('2 / 4')).toBeTruthy();
    expect(mockPlayers.map((p) => p.source)).toEqual(['https://m.test/b']);
    expect(mockPlayers[0].play).toHaveBeenCalled();
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    // The other video waits as its poster.
    expect(screen.getByLabelText('Video, 1:05')).toBeTruthy();
  });

  it('stops a video when I slide away, and plays the next one when I reach it', async () => {
    await open(1);
    await slideTo(2);
    expect(screen.getByText('3 / 4')).toBeTruthy();
    expect(screen.queryByTestId('video-area')).toBeNull();

    await slideTo(3);
    expect(screen.getByText('4 / 4')).toBeTruthy();
    expect(mockPlayers.map((p) => p.source)).toEqual(['https://m.test/b', 'https://m.test/d']);
    expect(screen.getByTestId('video-area')).toBeTruthy();
  });

  it('opened on a photo, has no player until a video is reached', async () => {
    await open(0);
    expect(screen.getByText('1 / 4')).toBeTruthy();
    expect(mockPlayers).toHaveLength(0);
    expect(screen.getAllByLabelText('Video, 1:05')).toHaveLength(2);
  });

  it('doesn’t slide to the next page while the progress bar is dragged', async () => {
    await open(1);
    const bar = screen.getByTestId('video-seek');
    await act(() => bar.props.onResponderGrant({ nativeEvent: { locationX: 10, pageX: 10 } }));
    expect(list().props.scrollEnabled).toBe(false);
    await act(() => bar.props.onResponderRelease({ nativeEvent: { locationX: 20, pageX: 20 } }));
    expect(list().props.scrollEnabled).toBe(true);
  });
});
