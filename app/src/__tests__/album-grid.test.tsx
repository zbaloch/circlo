import { fireEvent, render, screen } from '@testing-library/react-native';

import { MediaGrid } from '@/components/post-media';
import type { Attachment } from '@/lib/media';
import { openedVideo } from '@/lib/video';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (p: unknown) => mockPush(p) } }));
jest.mock('expo-image', () => {
  const { Text } = jest.requireActual('react-native');
  return { Image: ({ source }: { source: { uri: string } }) => <Text testID="photo">{source.uri}</Text> };
});

const att = (type: 'image' | 'video', n: number): Attachment => ({
  type,
  mime: type === 'image' ? 'image/jpeg' : 'video/mp4',
  width: 1080,
  height: 1350,
  durationMs: type === 'video' ? 15_000 : 0,
  objectKey: `${type}${n}`,
  url: `https://media.test/${type}${n}`,
  previewKey: `${type}${n}-small`,
  previewUrl: `https://media.test/${type}${n}-small`,
});

// v1.4: imported posts hold up to 20 photos and videos together (an Instagram carousel).
describe('an imported album in a post', () => {
  it('shows its first 4 as tiles, a video with a play mark, and "+N" for the rest', async () => {
    const onPress = jest.fn();
    const media = [att('video', 1), att('image', 1), att('image', 2), att('image', 3), att('image', 4), att('image', 5)];
    await render(<MediaGrid media={media} onPress={onPress} />);
    // Drawn column by column (1 and 3 on the left), as the 2×2 grid always was.
    expect(screen.getAllByTestId('photo').map((p) => p.props.children).sort()).toEqual([
      'https://media.test/image1-small',
      'https://media.test/image2-small',
      'https://media.test/image3-small',
      'https://media.test/video1-small',
    ]);
    expect(screen.getByText('+2')).toBeTruthy();
    expect(screen.getByRole('imagebutton', { name: 'Photo 4 of 6, and 2 more' })).toBeTruthy();

    // A photo opens the viewer on that photo (counted among the photos only); the video opens full screen.
    await fireEvent.press(screen.getByRole('imagebutton', { name: 'Photo 2 of 6' }));
    expect(onPress).toHaveBeenCalledWith(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Play video, 1 of 6' }));
    expect(openedVideo()?.objectKey).toBe('video1');
    expect(mockPush).toHaveBeenCalledWith('/video');
  });

  it('a photo and a video together, without "+N"', async () => {
    await render(<MediaGrid media={[att('image', 1), att('video', 1)]} />);
    expect(screen.getAllByTestId('photo')).toHaveLength(2);
    expect(screen.queryByText(/^\+/)).toBeNull();
  });

  it('posts made by hand look as before', async () => {
    await render(<MediaGrid media={[att('image', 1), att('image', 2), att('image', 3), att('image', 4)]} />);
    expect(screen.getAllByRole('imagebutton').map((b) => b.props.accessibilityLabel).sort()).toEqual(['Photo 1 of 4', 'Photo 2 of 4', 'Photo 3 of 4', 'Photo 4 of 4']);
  });
});
